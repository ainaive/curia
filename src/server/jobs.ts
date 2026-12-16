/**
 * Outbox for retryable side effects (AtomGit calls, emails). Jobs are written
 * in the same transaction as the change that caused them, drained right after
 * the response via `after()`, and retried by the cron tick with exponential
 * backoff. Handlers must be idempotent: a job can run more than once.
 */
import { and, eq, inArray, lte, or, sql } from "drizzle-orm";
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

/**
 * Claims and runs up to `limit` ready jobs. Returns how many succeeded/failed.
 * Every time here is the database's: `run_after` is written with its `now()`,
 * and comparing it with the app's clock misses jobs that are already due.
 */
export async function drainJobs(limit = 20): Promise<{ done: number; failed: number }> {
  // Claim atomically: concurrent drains (after() + cron) never run the same job.
  const claimed = await db
    .update(job)
    .set({ status: "running", lockedAt: sql`now()`, attempts: sql`${job.attempts} + 1` })
    .where(
      inArray(
        job.id,
        db
          .select({ id: job.id })
          .from(job)
          .where(
            or(
              and(eq(job.status, "pending"), lte(job.runAfter, sql`now()`)),
              and(eq(job.status, "running"), lte(job.lockedAt, dbNowPlus(-STALE_LOCK_MS))),
            ),
          )
          .orderBy(job.runAfter)
          .limit(limit)
          .for("update", { skipLocked: true }),
      ),
    )
    .returning();

  let done = 0;
  let failed = 0;
  for (const j of claimed) {
    const handler = handlers.get(j.kind);
    try {
      if (!handler) throw new Error(`No handler registered for job kind "${j.kind}"`);
      await handler(j.payload);
      await db
        .update(job)
        .set({
          status: sql`case when ${job.rerun} then 'pending' else 'done' end`,
          attempts: sql`case when ${job.rerun} then 0 else ${job.attempts} end`,
          rerun: false,
          lockedAt: null,
          lastError: null,
        })
        .where(eq(job.id, j.id));
      done++;
    } catch (error) {
      failed++;
      const message = error instanceof Error ? error.message : String(error);
      const giveUp = j.attempts >= MAX_ATTEMPTS;
      await db
        .update(job)
        .set({
          // A request that arrived during the run gets fresh attempts.
          status: giveUp ? sql`case when ${job.rerun} then 'pending' else 'failed' end` : "pending",
          attempts: sql`case when ${job.rerun} then 0 else ${job.attempts} end`,
          rerun: false,
          lockedAt: null,
          lastError: message.slice(0, 2000),
          runAfter: dbNowPlus(backoffMs(j.attempts)),
        })
        .where(eq(job.id, j.id));
      console.error(`[jobs] ${j.kind} ${j.id} attempt ${j.attempts} failed: ${message}`);
    }
  }
  return { done, failed };
}
