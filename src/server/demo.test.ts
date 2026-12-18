import { beforeEach, describe, expect, test } from "bun:test";
import { asc, count, eq, inArray, like } from "drizzle-orm";
import { db } from "@/db";
import {
  decision,
  job,
  plusOne,
  productLine,
  release,
  community,
  requirement,
  requirementEvent,
  user,
} from "@/db/schema";
import { requirementInput, resetData, seedWorld, type World } from "../../test/fixtures";
import { clearDemoData, DEMO_TEAM_IDS, demoDataStatus, seedDemoData } from "./demo";
import { addCommunityAlias, setCommunityProductLine } from "./admin";
import { actorFor } from "./actor";
import { addAttachment, createRequirement, transitionRequirement } from "./requirements";

let w: World;

beforeEach(async () => {
  await resetData();
  w = await seedWorld();
});

async function statusCounts() {
  const rows = await db
    .select({ status: requirement.status, n: count() })
    .from(requirement)
    .where(inArray(requirement.communityId, DEMO_TEAM_IDS))
    .groupBy(requirement.status);
  return Object.fromEntries(rows.map((r) => [r.status, r.n]));
}

describe("seedDemoData", () => {
  test("reports a real line with the demo name and leaves it intact", async () => {
    const [line] = await db.insert(productLine).values({ name: "演示产品线" }).returning();
    await expect(seedDemoData(w.admin)).rejects.toThrow("产品线「演示产品线」已存在");
    expect((await demoDataStatus()).present).toBe(false);
    await clearDemoData(w.admin);
    expect(await db.select().from(productLine).where(eq(productLine.id, line.id))).toEqual([line]);
  });

  test("refuses a demo team name an alias already claims", async () => {
    await addCommunityAlias(w.admin, w.pay, "支付中台（演示）");
    await expect(seedDemoData(w.admin)).rejects.toThrow("演示社区名称已被社区或别名占用");
    // Nothing was written: the whole transaction rolled back.
    expect((await demoDataStatus()).present).toBe(false);
  });

  test("plays every status up to 已接受 through the real services", async () => {
    const { requirements } = await seedDemoData(w.admin);
    expect(requirements).toBe(17);
    expect(await statusCounts()).toEqual({
      submitted: 3,
      returned: 1,
      pending_review: 5,
      needs_info: 1,
      deferred: 1,
      accepted: 3,
      rejected: 1,
      duplicate: 1,
      withdrawn: 1,
    });
    expect(await demoDataStatus()).toEqual({ present: true, teams: 4, requirements: 17 });

    // Decisions and +1s come from the services, not hand-written rows.
    const decisions = await db.select().from(decision);
    expect(decisions.length).toBe(7);
    const [codeowners] = await db
      .select()
      .from(requirement)
      .where(eq(requirement.title, "代码仓支持 CODEOWNERS 自动指派评审人"));
    // 3 supporters + the duplicate's submitter, moved over by the duplicate decision.
    expect(codeowners.plusOneCount).toBe(4);
    const [plusOnes] = await db
      .select({ n: count() })
      .from(plusOne)
      .where(eq(plusOne.requirementId, codeowners.id));
    expect(plusOnes.n).toBe(4);

    // The RAT-filed one skipped the liaison and kept who it was for.
    const [filed] = await db
      .select()
      .from(requirement)
      .where(eq(requirement.title, "MR 页面展示流水线耗时趋势"));
    expect(filed).toMatchObject({ status: "pending_review", onBehalfOf: "数据平台组 黄蕾" });
  });

  test("never writes to AtomGit and never involves the real admin", async () => {
    await seedDemoData(w.admin);
    const jobs = await db.select({ kind: job.kind }).from(job);
    expect(jobs.filter((j) => j.kind.startsWith("atomgit."))).toEqual([]);
    const statuses = await statusCounts();
    expect(statuses.scheduled ?? 0).toBe(0);
    const touched = await db
      .select({ n: count() })
      .from(requirementEvent)
      .where(eq(requirementEvent.actorId, w.admin.id));
    expect(touched[0].n).toBe(0);
  });

  test("spreads each history over the past weeks, in order", async () => {
    await seedDemoData(w.admin);
    const [oldest] = await db
      .select()
      .from(requirement)
      .where(eq(requirement.title, "MR 支持多人会签审批"));
    const ageDays = (Date.now() - oldest.createdAt.getTime()) / 86_400_000;
    expect(ageDays).toBeGreaterThan(25.5);
    expect(ageDays).toBeLessThan(26.5);

    const events = await db
      .select({ action: requirementEvent.action, at: requirementEvent.createdAt })
      .from(requirementEvent)
      .where(eq(requirementEvent.requirementId, oldest.id))
      .orderBy(asc(requirementEvent.createdAt));
    expect(events.map((e) => e.action)).toEqual(["create", "submit", "confirm", "decide"]);
    const spanDays = (events.at(-1)!.at.getTime() - events[0].at.getTime()) / 86_400_000;
    expect(spanDays).toBeGreaterThan(5);
    expect(events.at(-1)!.at.getTime()).toBeLessThan(Date.now());
  });

  test("keeps every submission time inside its history", async () => {
    await seedDemoData(w.admin);
    const rows = await db
      .select()
      .from(requirement)
      .where(inArray(requirement.communityId, DEMO_TEAM_IDS));
    for (const r of rows) {
      // Stepless scripts squeeze into ~1ms before stretching, so an app-clock
      // submittedAt a few ms off would land weeks in the future.
      expect(r.submittedAt!.getTime()).toBeGreaterThanOrEqual(r.createdAt.getTime());
      expect(r.submittedAt!.getTime()).toBeLessThanOrEqual(r.updatedAt.getTime());
      expect(r.updatedAt.getTime()).toBeLessThan(Date.now());
    }
  });

  test("is admin-only and refuses to run twice", async () => {
    await expect(seedDemoData(w.rat)).rejects.toThrow("仅管理员可执行此操作");
    await seedDemoData(w.admin);
    await expect(seedDemoData(w.admin)).rejects.toThrow("演示数据已存在");
  });
});

describe("clearDemoData", () => {
  test("keeps a demo line in use by a real community and reuses it", async () => {
    await seedDemoData(w.admin);
    await setCommunityProductLine(w.admin, w.pay, "demo-product-line");
    await clearDemoData(w.admin);
    expect(
      await db.select().from(productLine).where(eq(productLine.id, "demo-product-line")),
    ).toHaveLength(1);
    await seedDemoData(w.admin);
    expect((await demoDataStatus()).present).toBe(true);
  });

  test("removes every demo row and leaves real data alone", async () => {
    const real = await createRequirement(w.submitter, requirementInput(w.pay), { submit: true });
    await seedDemoData(w.admin);
    // Something a real user filed under a demo team while trying it out goes too.
    await createRequirement(w.admin, requirementInput("demo-team-fe"), { submit: true });

    const { requirements } = await clearDemoData(w.admin);
    expect(requirements).toBe(18);
    expect(await demoDataStatus()).toEqual({ present: false, teams: 0, requirements: 0 });
    expect(await db.select().from(user).where(like(user.id, "demo-%"))).toEqual([]);
    expect(await db.select().from(release).where(like(release.id, "demo-%"))).toEqual([]);

    expect(
      await db.select().from(productLine).where(eq(productLine.id, "demo-product-line")),
    ).toHaveLength(0);
    const left = await db.select({ id: requirement.id }).from(requirement);
    expect(left).toEqual([{ id: real.id }]);
    expect(await db.select().from(community).where(eq(community.id, w.pay))).toHaveLength(1);
    // Real data exists, so numbering carries on.
    const next = await createRequirement(w.submitter, requirementInput(w.pay), { submit: true });
    expect(next.code).not.toBe("CUR-0001");
  });

  test("also clears a demo requirement moved to a real team, so it can seed again", async () => {
    await seedDemoData(w.admin);
    await db
      .update(requirement)
      .set({ communityId: w.pay })
      .where(eq(requirement.title, "MR 支持多人会签审批"));

    expect((await clearDemoData(w.admin)).requirements).toBe(17);
    expect(await db.select().from(requirement)).toEqual([]);
    expect((await seedDemoData(w.admin)).requirements).toBe(17);
  });

  test("recounts real requirements that took over demo supporters", async () => {
    const real = await createRequirement(w.submitter, requirementInput(w.pay), { submit: true });
    await seedDemoData(w.admin);
    const [codeowners] = await db
      .select()
      .from(requirement)
      .where(eq(requirement.title, "代码仓支持 CODEOWNERS 自动指派评审人"));
    await transitionRequirement(actorFor(w.rat), codeowners.id, {
      type: "decide",
      outcome: "duplicate",
      reason: "与已有需求重复",
      duplicateOfId: real.id,
    });
    const [merged] = await db.select().from(requirement).where(eq(requirement.id, real.id));
    expect(merged.plusOneCount).toBe(5);

    await clearDemoData(w.admin);
    const [after] = await db.select().from(requirement).where(eq(requirement.id, real.id));
    expect(after.plusOneCount).toBe(0);
  });

  test("deletes demo files, except one a real attachment still uses", async () => {
    const real = await createRequirement(w.submitter, requirementInput(w.pay), { submit: true });
    await seedDemoData(w.admin);
    const [demo] = await db
      .select()
      .from(requirement)
      .where(eq(requirement.title, "代码仓支持 CODEOWNERS 自动指派评审人"));
    const file = (name: string, requirementId: string) => ({
      requirementId,
      url: `https://store.private.blob.vercel-storage.com/${name}`,
      pathname: name,
      name,
      size: 1,
      contentType: "image/png",
    });
    await addAttachment(w.admin, file("demo.png", demo.id));
    await addAttachment(w.admin, file("shared.png", demo.id));
    await addAttachment(w.submitter, file("shared.png", real.id));

    const deleted: string[] = [];
    await clearDemoData(w.admin, async (urls) => void deleted.push(...urls));
    expect(deleted).toEqual(["https://store.private.blob.vercel-storage.com/demo.png"]);
  });

  test("restarts numbering at CUR-0001 when nothing real is left", async () => {
    await seedDemoData(w.admin);
    await clearDemoData(w.admin);
    const first = await createRequirement(w.submitter, requirementInput(w.pay), { submit: true });
    expect(first.code).toBe("CUR-0001");
  });

  test("is admin-only", async () => {
    await expect(clearDemoData(w.rat)).rejects.toThrow("仅管理员可执行此操作");
  });
});
