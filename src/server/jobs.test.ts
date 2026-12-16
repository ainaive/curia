import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { job } from "@/db/schema";
import { resetData } from "../../test/fixtures";
import { drainJobs, enqueueJob, registerJobHandler, runJobNow } from "./jobs";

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

/** A handler whose first run waits until `release()` is called. */
function heldHandler(kind: string, fail = false) {
  const runs: Record<string, unknown>[] = [];
  let started!: () => void;
  let release!: () => void;
  const firstStarted = new Promise<void>((r) => (started = r));
  const gate = new Promise<void>((r) => (release = r));
  registerJobHandler(kind, async (payload) => {
    runs.push(payload);
    if (runs.length === 1) {
      started();
      await gate;
      if (fail) throw new Error("AtomGit 503");
    }
  });
  return { runs, firstStarted, release };
}

/** A handler whose nth run (from 0) starts, then waits for `release(n)`. */
function gatedHandler(kind: string, failRun?: number) {
  const started: (() => void)[] = [];
  const opened: (() => void)[] = [];
  const starts: Promise<void>[] = [];
  const gates: Promise<void>[] = [];
  for (let i = 0; i < 6; i++) {
    starts.push(new Promise((r) => started.push(r)));
    gates.push(new Promise((r) => opened.push(r)));
  }
  let n = 0;
  registerJobHandler(kind, async () => {
    const i = n++;
    started[i]();
    await gates[i];
    if (i === failRun) throw new Error(`run ${i} failed`);
  });
  return { started: (i: number) => starts[i], release: (i: number) => opened[i]() };
}

describe("enqueueJob while the job is running", () => {
  test("runs it again in the same drain, with the newer payload", async () => {
    const h = heldHandler("test.rerun");
    await enqueueJob(db, "test.rerun", { v: 1 }, "k1");
    const drain = drainJobs(1);
    await h.firstStarted;
    await enqueueJob(db, "test.rerun", { v: 2 }, "k1");
    h.release();
    expect(await drain).toEqual({ done: 2, failed: 0 });

    expect(h.runs).toEqual([{ v: 1 }, { v: 2 }]);
    const after = await row("k1");
    expect(after.status).toBe("done");
    expect(after.rerun).toBe(false);
  });

  test("a failed run still runs the newer request at once, without the old backoff", async () => {
    const h = heldHandler("test.rerun-fail", true);
    await enqueueJob(db, "test.rerun-fail", {}, "k2");
    await db.update(job).set({ attempts: 7 }).where(eq(job.dedupeKey, "k2"));
    const drain = drainJobs(1);
    await h.firstStarted;
    await enqueueJob(db, "test.rerun-fail", {}, "k2");
    h.release();
    expect(await drain).toEqual({ done: 1, failed: 1 });

    expect(h.runs).toHaveLength(2);
    const after = await row("k2");
    expect(after.status).toBe("done");
    expect(after.attempts).toBe(1);
  });

  test("a rerun doesn't start once the drain's budget is spent", async () => {
    const t0 = new Date();
    setSystemTime(t0);
    const h = heldHandler("test.rerun-late");
    await enqueueJob(db, "test.rerun-late", {}, "late");
    const drain = drainJobs(5, { budgetMs: 1_000 });
    await h.firstStarted;
    await enqueueJob(db, "test.rerun-late", {}, "late");
    setSystemTime(new Date(t0.getTime() + 5_000));
    h.release();
    await drain;

    expect(h.runs).toHaveLength(1);
    expect((await row("late")).status).toBe("pending");
  });

  test("a job re-enqueued during every run runs at most 1 + 3 times in one drain", async () => {
    let runs = 0;
    registerJobHandler("test.hot", async () => {
      runs++;
      await enqueueJob(db, "test.hot", {}, "hot");
    });
    await enqueueJob(db, "test.hot", {}, "hot");
    await drainJobs(10);
    expect(runs).toBe(4);
    expect((await row("hot")).status).toBe("pending");
  });

  test("a job that wasn't re-enqueued finishes as before", async () => {
    registerJobHandler("test.once", async () => {});
    await enqueueJob(db, "test.once", {}, "k3");
    await drainJobs(5);
    expect((await row("k3")).status).toBe("done");
  });
});

describe("claiming", () => {
  test("claims one job at a time, so a lock starts when its job does", async () => {
    const h = heldHandler("test.first");
    registerJobHandler("test.second", async () => {});
    await enqueueJob(db, "test.first", {}, "first");
    await db.update(job).set({ runAfter: sql`now() - interval '1 minute'` });
    await enqueueJob(db, "test.second", {}, "second");
    const drain = drainJobs(5);
    await h.firstStarted;
    expect((await row("second")).status).toBe("pending");
    h.release();
    await drain;
    expect((await row("second")).status).toBe("done");
  });

  test("stops claiming once its time budget is spent", async () => {
    const t0 = new Date();
    setSystemTime(t0);
    let runs = 0;
    registerJobHandler("test.slow", async () => {
      runs++;
      setSystemTime(new Date(t0.getTime() + 1_000));
    });
    for (const k of ["s1", "s2", "s3"]) await enqueueJob(db, "test.slow", {}, k);
    await drainJobs(10, { budgetMs: 10 });
    expect(runs).toBe(1);
    expect((await db.select().from(job).where(eq(job.status, "pending"))).length).toBe(2);
  });

  test("a run whose lock went stale can't overwrite the run that reclaimed it", async () => {
    const h = heldHandler("test.overlap", true);
    await enqueueJob(db, "test.overlap", {}, "overlap");
    const slow = drainJobs(1);
    await h.firstStarted;
    // The first run outlives its lock, and a second drain takes the job over.
    await db.update(job).set({ lockedAt: sql`now() - interval '6 minutes'` });
    expect(await drainJobs(1)).toEqual({ done: 1, failed: 0 });
    h.release();
    await slow;

    const after = await row("overlap");
    expect(after.status).toBe("done");
    expect(after.lastError).toBeNull();
  });
});

describe("runJobNow", () => {
  test("runs the job with that key, ahead of older due jobs", async () => {
    const ran: string[] = [];
    registerJobHandler("test.now", async (payload) => {
      ran.push(String(payload.k));
    });
    for (let i = 0; i < 6; i++) await enqueueJob(db, "test.now", { k: `old${i}` }, `old${i}`);
    await db.update(job).set({ runAfter: sql`now() - interval '1 minute'` });
    await enqueueJob(db, "test.now", { k: "mine" }, "mine");

    expect(await runJobNow("mine")).toBe("done");
    expect(ran).toEqual(["mine"]);
    expect((await db.select().from(job).where(eq(job.status, "pending"))).length).toBe(6);
  });

  test("reports a failure, leaving the job to retry", async () => {
    registerJobHandler("test.now-fail", async () => {
      throw new Error("AtomGit 502");
    });
    await enqueueJob(db, "test.now-fail", {}, "nf");
    expect(await runJobNow("nf")).toBe("retrying");
    expect((await row("nf")).status).toBe("pending");
  });

  test("reports a failed last attempt as failed, not as a retry", async () => {
    registerJobHandler("test.now-last", async () => {
      throw new Error("AtomGit 502");
    });
    await enqueueJob(db, "test.now-last", {}, "nl");
    await db.update(job).set({ attempts: 7 }).where(eq(job.dedupeKey, "nl"));
    expect(await runJobNow("nl")).toBe("failed");
    expect((await row("nl")).status).toBe("failed");
  });

  test("reports a retry waiting on its backoff as retrying, not busy", async () => {
    registerJobHandler("test.now-backoff", async () => {});
    await enqueueJob(db, "test.now-backoff", {}, "nw");
    await db
      .update(job)
      .set({ runAfter: sql`now() + interval '1 hour'`, lastError: "AtomGit 502" })
      .where(eq(job.dedupeKey, "nw"));
    expect(await runJobNow("nw")).toBe("retrying");
  });

  test("reports busy while another drain runs it, and the queued rerun still runs", async () => {
    const h = heldHandler("test.now-busy");
    await enqueueJob(db, "test.now-busy", { v: 1 }, "nb");
    const drain = drainJobs(1);
    await h.firstStarted;
    await enqueueJob(db, "test.now-busy", { v: 2 }, "nb");
    expect(await runJobNow("nb")).toBe("busy");
    h.release();
    await drain;
    expect(h.runs).toEqual([{ v: 1 }, { v: 2 }]);
  });
});

describe("fencing", () => {
  test("a takeover consumes the rerun queued for the run it replaces", async () => {
    const h = heldHandler("test.takeover");
    await enqueueJob(db, "test.takeover", { v: 1 }, "to");
    const dead = drainJobs(1);
    await h.firstStarted;
    await enqueueJob(db, "test.takeover", { v: 2 }, "to");
    // The first run's worker is presumed dead; the takeover already has v2.
    await db.update(job).set({ lockedAt: sql`now() - interval '6 minutes'` });
    expect(await drainJobs(5)).toEqual({ done: 1, failed: 0 });
    expect(h.runs).toEqual([{ v: 1 }, { v: 2 }]);
    const after = await row("to");
    expect(after).toMatchObject({ status: "done", rerun: false, attempts: 1 });
    h.release();
    await dead;
  });

  test("a run that lost its lock can't touch a later claim, even after attempts reset", async () => {
    const h = gatedHandler("test.fence", 0);
    await enqueueJob(db, "test.fence", {}, "fence");
    const a = drainJobs(1);
    await h.started(0);
    // Run 0 outlives its lock; run 1 takes the job over.
    await db.update(job).set({ lockedAt: sql`now() - interval '6 minutes'` });
    const b = drainJobs(1);
    await h.started(1);
    // A new request during run 1 resets attempts when it ends, and run 2 starts.
    await enqueueJob(db, "test.fence", {}, "fence");
    h.release(1);
    await h.started(2);
    expect((await row("fence")).attempts).toBe(1);

    h.release(0);
    expect(await a).toEqual({ done: 0, failed: 0 });
    const during = await row("fence");
    expect(during.status).toBe("running");
    expect(during.lockedAt).not.toBeNull();
    expect(during.lastError).toBeNull();

    h.release(2);
    await b;
    expect((await row("fence")).status).toBe("done");
  });
});
