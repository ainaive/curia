/**
 * Outbox for retryable side effects (AtomGit calls, emails). Jobs are written
 * in the same transaction as the change that caused them, drained right after
 * the response via `after()`, and retried by the cron tick with exponential
 * backoff. Handlers must be idempotent: a job can run more than once.
 */
import { and, eq, inArray, lte, notInArray, or, sql, type SQL } from "drizzle-orm";
import { db, type Executor } from "@/db";
import { job } from "@/db/schema";

export type JobHandler = (payload: Record<string, unknown>) => Promise<void>;

const handlers = new Map<string, JobHandler>();

export function registerJobHandler(kind: string, handler: JobHandler) {
  handlers.set(kind, handler);
}

const MAX_ATTEMPTS = 8;
/** A "running" job whose worker died is retried after this long. */
const STALE_LOCK_MS = 5 * 60_000;

export async function enqueueJob(
  tx: Executor,
  kind: string,
  payload: Record<string, unknown>,
  dedupeKey?: string,
) {
  await tx
    .insert(job)
    .values({ kind, payload, dedupeKey: dedupeKey ?? null })
    .onConflictDoUpdate({
      // Re-arm a finished job with the same key (e.g. re-sync after a change).
      // A pending one just runs with the new payload. A running one may have
      // read its data before this change, so it is marked to run once more
      // when the current run ends.
      target: job.dedupeKey,
      set: {
        payload,
        status: sql`case when ${job.status} in ('done','failed') then 'pending' else ${job.status} end`,
        attempts: sql`case when ${job.status} in ('done','failed') then 0 else ${job.attempts} end`,
        rerun: sql`${job.rerun} or ${job.status} = 'running'`,
        runAfter: sql`now()`,
      },
    });
}

function backoffMs(attempts: number): number {
  return Math.min(60 * 60_000, 30_000 * 2 ** Math.max(0, attempts - 1));
}

/** `now()` plus `ms`, on the database's clock. */
const dbNowPlus = (ms: number) => sql`now() + make_interval(secs => ${ms / 1000}::float8)`;

type JobRow = typeof job.$inferSelect;

/**
 * Pending and past `run_after`, or running with a lock older than
 * STALE_LOCK_MS (its worker died). Every time here is the database's:
 * `run_after` is written with its `now()`, and comparing it with the app's
 * clock misses jobs that are already due.
 */
const isDue = () =>
  or(
    and(eq(job.status, "pending"), lte(job.runAfter, sql`now()`)),
    and(eq(job.status, "running"), lte(job.lockedAt, dbNowPlus(-STALE_LOCK_MS))),
  );

/**
 * Claims the oldest due job matching `where`. The claim is atomic, so
 * concurrent drains (after() + cron) never get the same job. One job at a
 * time, so its lock starts when it runs, not when a batch was claimed.
 */
async function claimOne(where?: SQL): Promise<JobRow | null> {
  const [claimed] = await db
    .update(job)
    .set({
      status: "running",
      lockedAt: sql`now()`,
      claimToken: sql`gen_random_uuid()::text`,
      // A rerun queued for a dead run is this claim's own request: it reads
      // the latest data, so it consumes the rerun and starts at attempt 1.
      attempts: sql`case when ${job.rerun} then 1 else ${job.attempts} + 1 end`,
      rerun: false,
    })
    .where(
      inArray(
        job.id,
        db
          .select({ id: job.id })
          .from(job)
          .where(and(isDue(), where))
          .orderBy(job.runAfter)
          .limit(1)
          .for("update", { skipLocked: true }),
      ),
    )
    .returning();
  return claimed ?? null;
}

/**
 * Runs a claimed job and records the outcome. The claim token fences the
 * write: if the lock went stale and another drain took the job over, this
 * run's late result is dropped ("lost") and counts as neither outcome.
 * `again` means it was enqueued again while it ran and is pending once more.
 */
async function execute(
  j: JobRow,
): Promise<{ outcome: "done" | "failed" | "lost"; again: boolean }> {
  const mine = and(eq(job.id, j.id), eq(job.claimToken, j.claimToken!));
  const handler = handlers.get(j.kind);
  try {
    if (!handler) throw new Error(`No handler registered for job kind "${j.kind}"`);
    await handler(j.payload);
    const [after] = await db
      .update(job)
      .set({
        status: sql`case when ${job.rerun} then 'pending' else 'done' end`,
        attempts: sql`case when ${job.rerun} then 0 else ${job.attempts} end`,
        rerun: false,
        lockedAt: null,
        claimToken: null,
        lastError: null,
      })
      .where(mine)
      .returning({ status: job.status });
    if (!after) return { outcome: "lost", again: false };
    return { outcome: "done", again: after.status === "pending" };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const giveUp = j.attempts >= MAX_ATTEMPTS;
    const [after] = await db
      .update(job)
      .set({
        // A request that arrived during the run gets fresh attempts and is
        // due at once; the backoff is for retrying the same request.
        status: giveUp ? sql`case when ${job.rerun} then 'pending' else 'failed' end` : "pending",
        attempts: sql`case when ${job.rerun} then 0 else ${job.attempts} end`,
        runAfter: sql`case when ${job.rerun} then now() else ${dbNowPlus(backoffMs(j.attempts))} end`,
        rerun: false,
        lockedAt: null,
        claimToken: null,
        lastError: message.slice(0, 2000),
      })
      .where(mine)
      .returning({ due: sql<boolean>`${job.runAfter} <= now()` });
    console.error(`[jobs] ${j.kind} ${j.id} attempt ${j.attempts} failed: ${message}`);
    if (!after) return { outcome: "lost", again: false };
    return { outcome: "failed", again: after.due };
  }
}

/** How many times one drain reruns a job that keeps being re-enqueued while it runs. */
const MAX_RERUNS = 3;

/**
 * Runs a claimed job, then again while it was re-enqueued during the run,
 * as long as the drain's deadline hasn't passed. A job left pending here
 * waits for the next drain.
 */
async function runClaimed(
  first: JobRow,
  tally: { done: number; failed: number },
  deadline: number,
) {
  let j: JobRow | null = first;
  for (let n = 0; j; n++) {
    const { outcome, again } = await execute(j);
    if (outcome !== "lost") tally[outcome]++;
    j = again && n < MAX_RERUNS && Date.now() < deadline ? await claimOne(eq(job.id, j.id)) : null;
  }
}

/**
 * Claims and runs up to `limit` ready jobs, oldest first, one at a time.
 * It stops claiming after `budgetMs`, so a drain ends before the platform
 * cuts the function off mid-job. Returns how many runs succeeded/failed.
 */
export async function drainJobs(
  limit = 20,
  { budgetMs = 60_000 }: { budgetMs?: number } = {},
): Promise<{ done: number; failed: number }> {
  // Only measures elapsed time, so the app's clock is fine here.
  const deadline = Date.now() + budgetMs;
  const tally = { done: 0, failed: 0 };
  // Each job runs (with its reruns) once per drain, so the rerun cap holds.
  const seen: string[] = [];
  for (let n = 0; n < limit && Date.now() < deadline; n++) {
    const j = await claimOne(seen.length ? notInArray(job.id, seen) : undefined);
    if (!j) break;
    seen.push(j.id);
    await runClaimed(j, tally, deadline);
  }
  return tally;
}

/**
 * Where a job stands after runJobNow: finished, failed with a retry
 * scheduled, failed for good, running in another drain, or pending for the
 * next drain. "busy" doesn't mean a second run is coming: that run either
 * started after the caller's enqueue, or the enqueue set `rerun`.
 */
export type RunNowResult = "done" | "retrying" | "failed" | "busy" | "queued";

/**
 * Runs the job with this dedupe key now, ahead of the queue (立即同步). The
 * caller enqueues it first, which makes it due. The result is read from the
 * row afterwards, so it reports where the job stands, not what this call
 * attempted: another drain may be running it, or may have just finished it.
 */
export async function runJobNow(dedupeKey: string): Promise<RunNowResult> {
  const claimed = await claimOne(eq(job.dedupeKey, dedupeKey));
  if (claimed) await runClaimed(claimed, { done: 0, failed: 0 }, Date.now() + 60_000);
  const [current] = await db
    .select({ status: job.status, lastError: job.lastError })
    .from(job)
    .where(eq(job.dedupeKey, dedupeKey));
  switch (current?.status) {
    case "done":
      return "done";
    case "failed":
      return "failed";
    case "running":
      return "busy";
    default:
      return current?.lastError ? "retrying" : "queued";
  }
}
