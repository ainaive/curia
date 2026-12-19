import { beforeEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import {
  attachment,
  comment,
  notification,
  plusOne,
  productLine,
  relatedRequirement,
  requirement,
  watcher,
} from "@/db/schema";
import { requirementInput, resetData, seedWorld, type World } from "../../test/fixtures";
import { actorFor } from "./actor";
import { setCommunityProductLine } from "./admin";
import {
  findRequirementIdByCode,
  getAttachment,
  getRequirementByCode,
  listRequirements,
  parseListFilters,
} from "./queries";
import {
  addAttachment,
  addComment,
  createRequirement,
  togglePlusOne,
  toggleWatch,
  transitionRequirement,
  updateRequirement,
} from "./requirements";

let w: World;

beforeEach(async () => {
  await resetData();
  w = await seedWorld();
});

async function attach(requirementId: string): Promise<string> {
  await addAttachment(w.submitter, {
    requirementId,
    url: "https://store.private.blob.vercel-storage.com/spec.png",
    pathname: "spec.png",
    name: "spec.png",
    size: 1,
    contentType: "image/png",
  });
  const [row] = await db
    .select({ id: attachment.id })
    .from(attachment)
    .where(eq(attachment.requirementId, requirementId));
  return row.id;
}

describe("getAttachment", () => {
  test("serves a submitted requirement's file to any signed-in user", async () => {
    const r = await createRequirement(w.submitter, requirementInput(w.pay), { submit: true });
    const id = await attach(r.id);
    expect((await getAttachment(id, w.outsider.id))?.id).toBe(id);
  });

  test("keeps a draft's files to its author, like the draft itself", async () => {
    const r = await createRequirement(w.submitter, requirementInput(w.pay), { submit: false });
    const id = await attach(r.id);
    expect((await getAttachment(id, w.submitter.id))?.id).toBe(id);
    expect(await getAttachment(id, w.admin.id)).toBeNull();
    expect(await getAttachment(id, w.outsider.id)).toBeNull();
  });

  test("returns null for an unknown id", async () => {
    expect(await getAttachment(crypto.randomUUID(), w.admin.id)).toBeNull();
  });
});

describe("product lines", () => {
  test("a requirement's product line is its community's, through list, filter, search and detail", async () => {
    // Two communities on different lines: 支付中台 stays on the fixture line,
    // 前端研发部 moves to a new one. Each requirement follows its community.
    const [calc] = await db.insert(productLine).values({ name: "计算产品线" }).returning();
    await setCommunityProductLine(w.admin, w.fe, calc.id);
    const onPay = await createRequirement(w.submitter, requirementInput(w.pay), { submit: true });
    // The admin files for the other community; the submitter belongs to one only.
    const onFe = await createRequirement(
      w.admin,
      requirementInput(w.fe, { title: "前端社区的需求" }),
      { submit: true },
    );

    const filtered = await listRequirements(
      w.outsider,
      parseListFilters({ tab: "all", product: calc.id }),
    );
    expect(filtered.rows.map((r) => r.code)).toEqual([onFe.code]);
    expect(filtered.rows[0].productLineName).toBe("计算产品线");
    const searched = await listRequirements(
      w.outsider,
      parseListFilters({ tab: "all", q: "计算产品线" }),
    );
    expect(searched.rows.map((r) => r.code)).toEqual([onFe.code]);
    expect((await getRequirementByCode(onFe.code, w.outsider))?.productLineName).toBe("计算产品线");
    expect((await getRequirementByCode(onPay.code, w.outsider))?.productLineName).toBe("底座");

    // Moving the community moves every requirement it raised.
    await setCommunityProductLine(w.admin, w.fe, w.line);
    expect((await getRequirementByCode(onFe.code, w.outsider))?.productLineName).toBe("底座");
  });
});

describe("never-submitted requirements", () => {
  async function listed(viewer: World["submitter"]) {
    const { rows } = await listRequirements(viewer, parseListFilters({ tab: "all" }));
    return rows.map((r) => r.code);
  }

  test("a withdrawn draft stays private to its author, with its files", async () => {
    const r = await createRequirement(w.submitter, requirementInput(w.pay), { submit: false });
    const file = await attach(r.id);
    await transitionRequirement(actorFor(w.submitter), r.id, { type: "withdraw" });

    expect(await listed(w.submitter)).toEqual([r.code]);
    expect((await getRequirementByCode(r.code, w.submitter))?.status).toBe("withdrawn");
    expect((await getAttachment(file, w.submitter.id))?.id).toBe(file);

    for (const other of [w.admin, w.rat, w.outsider]) {
      expect(await listed(other)).toEqual([]);
      expect(await getRequirementByCode(r.code, other)).toBeNull();
      expect(await getAttachment(file, other.id)).toBeNull();
    }
  });

  test("a requirement withdrawn after submission stays visible", async () => {
    const r = await createRequirement(w.submitter, requirementInput(w.pay), { submit: true });
    await transitionRequirement(actorFor(w.submitter), r.id, { type: "withdraw" });
    expect(await listed(w.outsider)).toEqual([r.code]);
    expect((await getRequirementByCode(r.code, w.outsider))?.status).toBe("withdrawn");
  });

  test("comments on a draft notify nobody, even its watchers", async () => {
    const input = requirementInput(w.pay, { watcherIds: [w.liaison.id] });
    const draft = await createRequirement(w.submitter, input, { submit: false });
    await addComment(w.submitter, draft.id, "内部备注：预算未定");
    expect(await db.select().from(notification)).toEqual([]);

    const submitted = await createRequirement(w.submitter, input, { submit: true });
    await db.delete(notification);
    await addComment(w.submitter, submitted.id, "补充说明");
    const notes = await db.select().from(notification).where(eq(notification.userId, "lia"));
    expect(notes.map((n) => n.kind)).toEqual(["comment"]);
  });
});

describe("someone else's never-submitted requirement", () => {
  async function draftOf(owner: World["submitter"]) {
    return createRequirement(owner, requirementInput(owner.teams[0].id), { submit: false });
  }

  test("can't be commented on, +1'd, watched, edited or attached to", async () => {
    const d = await draftOf(w.submitter);
    for (const other of [w.admin, w.rat, w.outsider]) {
      await expect(addComment(other, d.id, "看到了")).rejects.toThrow("需求不存在");
      await expect(togglePlusOne(other, d.id)).rejects.toThrow("需求不存在");
      await expect(toggleWatch(other, d.id)).rejects.toThrow("需求不存在");
      await expect(
        updateRequirement(other, d.id, requirementInput(w.pay, { title: "改掉别人的草稿" })),
      ).rejects.toThrow("需求不存在");
      await expect(
        addAttachment(other, {
          requirementId: d.id,
          url: "https://store.private.blob.vercel-storage.com/x.png",
          pathname: "x.png",
          name: "x.png",
          size: 1,
          contentType: "image/png",
        }),
      ).rejects.toThrow("需求不存在");
    }
    expect(await db.select().from(comment)).toEqual([]);
    expect(await db.select().from(plusOne)).toEqual([]);
    expect(await db.select().from(attachment)).toEqual([]);
    const watchers = await db.select().from(watcher).where(eq(watcher.requirementId, d.id));
    expect(watchers.map((x) => x.userId)).toEqual([w.submitter.id]);
    const [row] = await db.select().from(requirement).where(eq(requirement.id, d.id));
    expect(row.title).not.toBe("改掉别人的草稿");

    await addComment(w.submitter, d.id, "自己的备注");
    expect(await db.select().from(comment)).toHaveLength(1);
  });

  test("isn't found by its code, just like a code that doesn't exist", async () => {
    const d = await draftOf(w.outsider);
    const r = await createRequirement(w.submitter, requirementInput(w.pay), { submit: true });
    expect(await findRequirementIdByCode(d.code)).toBeNull();
    expect(await findRequirementIdByCode("CUR-9999")).toBeNull();
    expect(await findRequirementIdByCode(r.code)).toBe(r.id);
  });

  test("can't be chosen as the original of a duplicate", async () => {
    const d = await draftOf(w.outsider);
    const r = await createRequirement(w.liaison, requirementInput(w.pay), { submit: true });
    await expect(
      transitionRequirement(actorFor(w.rat), r.id, {
        type: "decide",
        outcome: "duplicate",
        reason: "重复",
        duplicateOfId: d.id,
      }),
    ).rejects.toThrow("所选的重复需求不存在");
  });

  test("isn't shown as a related requirement or duplicate original", async () => {
    const d = await draftOf(w.outsider);
    const r = await createRequirement(w.submitter, requirementInput(w.pay), { submit: true });
    await db.insert(relatedRequirement).values({ requirementId: r.id, relatedId: d.id });
    await db.update(requirement).set({ duplicateOfId: d.id }).where(eq(requirement.id, r.id));

    const seen = await getRequirementByCode(r.code, w.submitter);
    expect(seen?.related).toEqual([]);
    expect(seen?.duplicateOf).toBeNull();
    const own = await getRequirementByCode(r.code, w.outsider);
    expect(own?.related.map((x) => x.code)).toEqual([d.code]);
    expect(own?.duplicateOf?.code).toBe(d.code);
  });
});
