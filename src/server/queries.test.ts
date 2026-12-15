import { beforeEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { attachment } from "@/db/schema";
import { requirementInput, resetData, seedWorld, type World } from "../../test/fixtures";
import { getAttachment } from "./queries";
import { addAttachment, createRequirement } from "./requirements";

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
