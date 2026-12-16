import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { job } from "@/db/schema";
import { resetData } from "../../test/fixtures";
import { drainJobs, enqueueJob, registerJobHandler } from "./jobs";

beforeEach(resetData);
afterEach(() => setSystemTime());

const row = async (key: string) => (await db.select().from(job).where(eq(job.dedupeKey, key)))[0];

describe("drainJobs", () => {
  test("goes by the database clock, so a just-enqueued job is due", async () => {
    let runs = 0;
    registerJobHandler("test.clock", async () => {
      runs++;
    });
    await enqueueJob(db, "test.clock", {}, "clock");
    // The app's clock runs behind the database's.
    setSystemTime(new Date(Date.now() - 60_000));
    await drainJobs(5);
    expect(runs).toBe(1);
    expect((await row("clock")).status).toBe("done");
  });

  test("reclaims a running job only when its lock is stale by the database clock", async () => {
    let runs = 0;
    registerJobHandler("test.stale", async () => {
      runs++;
    });
    await enqueueJob(db, "test.stale", {}, "stale");
    await db
      .update(job)
      .set({ status: "running", lockedAt: new Date(Date.now() - 60_000) })
      .where(eq(job.dedupeKey, "stale"));
    // Six minutes ahead, the app would think the one-minute-old lock is stale.
    setSystemTime(new Date(Date.now() + 6 * 60_000));
    await drainJobs(5);
    expect(runs).toBe(0);
  });
});
