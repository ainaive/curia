import { beforeEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { attachment, notification } from "@/db/schema";
import { requirementInput, resetData, seedWorld, type World } from "../../test/fixtures";
import { actorFor } from "./actor";
import { getAttachment, getRequirementByCode, listRequirements, parseListFilters } from "./queries";
import {
  addAttachment,
  addComment,
  createRequirement,
  transitionRequirement,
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
