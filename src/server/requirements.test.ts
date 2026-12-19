import { beforeEach, describe, expect, test } from "bun:test";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  allocation,
  decision,
  job,
  notification,
  plusOne,
  requirement,
  requirementEvent,
  user,
} from "@/db/schema";
import { requirementInput, resetData, seedWorld, type World } from "../../test/fixtures";
import { actorFor } from "./actor";
import { getRequirementByCode } from "./queries";
import {
  createRequirement,
  togglePlusOne,
  transitionRequirement,
  updateRequirement,
} from "./requirements";

let w: World;

beforeEach(async () => {
  await resetData();
  w = await seedWorld();
});

async function load(id: string) {
  const [row] = await db.select().from(requirement).where(eq(requirement.id, id));
  return row;
}

async function acceptedRequirement() {
  const { id } = await createRequirement(w.submitter, requirementInput(w.pay), { submit: true });
  await transitionRequirement(actorFor(w.liaison), id, { type: "confirm" });
  await transitionRequirement(actorFor(w.rat), id, {
    type: "decide",
    outcome: "accepted",
    reason: "合规硬性要求",
    confirmedPriority: "P0",
  });
  return id;
}

describe("createRequirement", () => {
  test("submitting lands with the liaison, scored and coded", async () => {
    const r = await createRequirement(w.submitter, requirementInput(w.pay), { submit: true });
    expect(r.code).toBe("CUR-0001");
    expect(r.status).toBe("submitted");
    const row = await load(r.id);
    expect(row.suggestedScore).toBe(4.4);
    expect(row.suggestedPriority).toBe("P0");
    expect(row.submittedAt).not.toBeNull();

    const events = await db
      .select({ action: requirementEvent.action, to: requirementEvent.toStatus })
      .from(requirementEvent)
      .where(eq(requirementEvent.requirementId, r.id))
      .orderBy(asc(requirementEvent.createdAt));
    expect(events).toEqual([
      { action: "create", to: "draft" },
      { action: "submit", to: "submitted" },
    ]);

    const notes = await db.select().from(notification).where(eq(notification.userId, "lia"));
    expect(notes).toHaveLength(1);
    expect(notes[0].title).toContain("新需求待你确认");
  });

  test("a draft stays a draft", async () => {
    const r = await createRequirement(w.submitter, requirementInput(w.pay), { submit: false });
    expect(r.status).toBe("draft");
  });

  test("expected date may be omitted", async () => {
    const r = await createRequirement(
      w.submitter,
      requirementInput(w.pay, { expectedDate: undefined }),
      { submit: true },
    );
    expect((await load(r.id)).expectedDate).toBeNull();
  });

  test("a requirement's product line is its community's", async () => {
    // Requirements no longer carry a product line of their own.
    const r = await createRequirement(w.submitter, requirementInput(w.pay), { submit: true });
    const row = await load(r.id);
    expect("productLineId" in row).toBe(false);
    expect((await getRequirementByCode(r.code, w.outsider))?.productLineName).toBe("底座");
  });

  test("users can only file for their own communities", async () => {
    await expect(
      createRequirement(w.outsider, requirementInput(w.pay), { submit: true }),
    ).rejects.toThrow("只能为自己所在的社区提交需求");
  });

  test("a liaison filing for their team skips confirmation", async () => {
    const r = await createRequirement(w.liaison, requirementInput(w.pay), { submit: true });
    expect(r.status).toBe("pending_review");
  });

  test("RAT members and admins file for any team, straight into review", async () => {
    const r = await createRequirement(w.rat, requirementInput(w.pay), {
      submit: true,
      onBehalfOf: "王磊",
    });
    expect(r.status).toBe("pending_review");
    const row = await load(r.id);
    expect(row).toMatchObject({ communityId: w.pay, submitterId: "rat", onBehalfOf: "王磊" });

    const [submitted] = await db
      .select()
      .from(requirementEvent)
      .where(and(eq(requirementEvent.requirementId, r.id), eq(requirementEvent.action, "submit")));
    expect(submitted.data).toEqual({ privilegedSubmit: true });

    const notes = await db.select().from(notification).where(eq(notification.userId, "lia"));
    expect(notes.map((n) => n.kind)).toEqual(["filed_for_team"]);

    const byAdmin = await createRequirement(w.admin, requirementInput(w.fe), { submit: true });
    expect(byAdmin.status).toBe("pending_review");
  });
});

describe("transitions", () => {
  test("a RAT decision is recorded with its reason and notifies the submitter", async () => {
    const id = await acceptedRequirement();
    const row = await load(id);
    expect(row.status).toBe("accepted");
    expect(row.confirmedPriority).toBe("P0");

    const [d] = await db.select().from(decision).where(eq(decision.requirementId, id));
    expect(d).toMatchObject({ outcome: "accepted", reason: "合规硬性要求", decidedById: "rat" });

    const notes = await db.select().from(notification).where(eq(notification.userId, "sub"));
    expect(notes.map((n) => n.title).some((t) => t.startsWith("RAT 已接受"))).toBe(true);
  });

  test("rule violations surface as errors and change nothing", async () => {
    const { id } = await createRequirement(w.submitter, requirementInput(w.pay), { submit: true });
    await expect(transitionRequirement(actorFor(w.rat), id, { type: "confirm" })).rejects.toThrow(
      "你没有执行此操作的权限",
    );
    expect((await load(id)).status).toBe("submitted");
  });

  test("scheduling creates allocations and enqueues an AtomGit sync", async () => {
    const id = await acceptedRequirement();
    await transitionRequirement(actorFor(w.rat), id, {
      type: "schedule",
      releaseId: w.v38,
      allocations: [
        { devTeamId: w.repoTeam, isPrimary: true, effort: 1.5 },
        { devTeamId: w.secTeam, isPrimary: false, effort: 1 },
      ],
    });
    const row = await load(id);
    expect(row.status).toBe("scheduled");
    expect(row.releaseId).toBe(w.v38);
    const allocs = await db.select().from(allocation).where(eq(allocation.requirementId, id));
    expect(allocs).toHaveLength(2);
    const jobs = await db
      .select()
      .from(job)
      .where(eq(job.dedupeKey, `atomgit.sync:${id}`));
    expect(jobs).toHaveLength(1);

    // Late against the expected date (12-05 → 01-22): the notification says so.
    const [note] = await db
      .select()
      .from(notification)
      .where(and(eq(notification.userId, "sub"), eq(notification.kind, "scheduled")));
    expect(note.body).toContain("晚于期望日期 48 天");
  });

  test("rescheduling deactivates teams dropped from the plan", async () => {
    const id = await acceptedRequirement();
    await transitionRequirement(actorFor(w.rat), id, {
      type: "schedule",
      releaseId: w.v38,
      allocations: [
        { devTeamId: w.repoTeam, isPrimary: true, effort: 1.5 },
        { devTeamId: w.secTeam, isPrimary: false, effort: 1 },
      ],
    });
    await transitionRequirement(actorFor(w.rat), id, {
      type: "reschedule",
      releaseId: w.v39,
      reason: "安全组容量不足",
      allocations: [{ devTeamId: w.repoTeam, isPrimary: true, effort: 2 }],
    });
    const allocs = await db.select().from(allocation).where(eq(allocation.requirementId, id));
    const byTeam = Object.fromEntries(allocs.map((a) => [a.devTeamId, a]));
    expect(byTeam[w.repoTeam]).toMatchObject({ active: true, effort: 2 });
    expect(byTeam[w.secTeam]).toMatchObject({ active: false });
    expect((await load(id)).releaseId).toBe(w.v39);
  });

  test("a released version cannot take new work", async () => {
    const id = await acceptedRequirement();
    await db.execute(`update release set status = 'released' where id = '${w.v38}'`);
    await expect(
      transitionRequirement(actorFor(w.rat), id, {
        type: "schedule",
        releaseId: w.v38,
        allocations: [{ devTeamId: w.repoTeam, isPrimary: true, effort: 1 }],
      }),
    ).rejects.toThrow("该版本已发布");
  });

  test("marking a duplicate moves its +1s and submitter to the original", async () => {
    const original = await createRequirement(w.liaison, requirementInput(w.pay), { submit: true });
    const dup = await createRequirement(
      w.submitter,
      requirementInput(w.pay, { title: "合并请求多人会签" }),
      { submit: true },
    );
    await togglePlusOne(w.outsider, dup.id);
    await transitionRequirement(actorFor(w.liaison), dup.id, { type: "confirm" });
    await transitionRequirement(actorFor(w.rat), dup.id, {
      type: "decide",
      outcome: "duplicate",
      reason: "与 CUR-0001 相同",
      duplicateOfId: original.id,
    });
    const supporters = await db
      .select({ userId: plusOne.userId })
      .from(plusOne)
      .where(eq(plusOne.requirementId, original.id));
    expect(supporters.map((s) => s.userId).sort()).toEqual(["out", "sub"]);
    expect((await load(original.id)).plusOneCount).toBe(2);
  });
});

describe("editing", () => {
  test("the submitter edits until review starts", async () => {
    const { id } = await createRequirement(w.submitter, requirementInput(w.pay), { submit: true });
    await updateRequirement(w.submitter, id, requirementInput(w.pay, { title: "MR 多人会签审批" }));
    expect((await load(id)).title).toBe("MR 多人会签审批");

    await transitionRequirement(actorFor(w.liaison), id, { type: "confirm" });
    await expect(
      updateRequirement(w.submitter, id, requirementInput(w.pay, { title: "改不了" })),
    ).rejects.toThrow("当前状态下你不能编辑此需求");
  });

  test("changing only the community is recorded in the edit history", async () => {
    // Moving a requirement changes its product line and its liaisons, so the
    // edit must not look empty.
    const { id } = await createRequirement(w.outsider, requirementInput(w.fe), { submit: true });
    await updateRequirement(w.rat, id, requirementInput(w.pay));
    const edits = await db
      .select({ data: requirementEvent.data })
      .from(requirementEvent)
      .where(eq(requirementEvent.requirementId, id));
    const edit = edits.find((e) => (e.data as { fields?: string[] })?.fields);
    expect((edit?.data as { fields?: string[] })?.fields).toContain("communityId");
  });

  test("moving a requirement awaiting confirmation asks the new team's liaisons", async () => {
    const { id } = await createRequirement(w.outsider, requirementInput(w.fe), { submit: true });
    await updateRequirement(w.rat, id, requirementInput(w.pay));
    const notes = await db
      .select()
      .from(notification)
      .where(and(eq(notification.requirementId, id), eq(notification.userId, w.liaison.id)));
    expect(notes.map((n) => n.kind)).toEqual(["needs_confirmation"]);
    expect(notes[0].title).toContain("转到你的社区");
  });
});

describe("+1", () => {
  test("toggles and keeps the counter in sync", async () => {
    const { id } = await createRequirement(w.submitter, requirementInput(w.pay), { submit: true });
    expect(await togglePlusOne(w.outsider, id)).toBe(true);
    expect((await load(id)).plusOneCount).toBe(1);
    expect(await togglePlusOne(w.outsider, id)).toBe(false);
    expect((await load(id)).plusOneCount).toBe(0);
  });

  test("simultaneous +1s are all counted", async () => {
    const { id } = await createRequirement(w.submitter, requirementInput(w.pay), { submit: true });
    const fans = Array.from({ length: 8 }, (_, i) => `fan${i}`);
    await db
      .insert(user)
      .values(fans.map((f) => ({ id: f, name: f, email: `${f}@example.com`, login: f })));
    await Promise.all(fans.map((f) => togglePlusOne({ id: f, name: f, roles: [], teams: [] }, id)));
    expect((await load(id)).plusOneCount).toBe(8);
  });
});
