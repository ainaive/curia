# 0008. A Postgres outbox instead of a job-queue service

- Status: Accepted
- Date: 2026-12-12
- Source: f9e5311, 5280ad5

## Context

Scheduling a requirement must create AtomGit issues, and many changes send email. Doing that
inside the request would make users wait on AtomGit and lose work when it fails. A queue like
pg-boss needs an always-on worker, which Vercel doesn't offer, and a hosted queue would add a
service and a vendor.

## Decision

- Use a `job` table as an outbox (`src/server/jobs.ts`). `enqueueJob(tx, …)` writes jobs in the
  **same transaction** as the change that causes them, so a rollback leaves no job behind and a
  commit never loses one.
- Drain it opportunistically:
  - `kickJobs()` runs up to 10 jobs in `after()`, once the response has been sent;
  - the webhook route and the 立即同步 / 重试 buttons drain too;
  - `/api/cron/tick` drains 50 and is the safety net.
- Claim jobs with `FOR UPDATE SKIP LOCKED`, so concurrent drains never claim the same job at
  once. A lock older than 5 minutes counts as a dead worker. There is no heartbeat, so a drain
  that is still working after 5 minutes (a slow handler, or the tail of a large batch) can have
  its jobs claimed and run a second time by another drain. Idempotent handlers survive a rerun
  after a crash, but not always two runs at once: both could create the same issue. On Vercel,
  functions stop at 300 s, around when the locks go stale.
- Retry with exponential backoff, from 30 seconds up to 1 hour, for 8 attempts, then mark the
  job `failed`. Optional dedupe keys collapse repeat requests, for example one pending
  `atomgit.sync` per requirement.
- Handlers must be idempotent.

## Consequences

- No extra infrastructure, and the same design runs on any host that can call an HTTP cron.
- With the daily cron (Vercel Hobby), a job that fails after the response may wait up to a day
  for its retry. A faster schedule or an external scheduler fixes that.
- Every module that drains jobs must import `src/server/job-handlers.ts` to register the
  handlers.
- Update (2026-12-16): 立即同步 drained the 5 oldest due jobs, which with a backlog didn't
  include its own. It now runs only that requirement's job (`runJobNow()`).
- Update (2026-12-16): drains claimed a whole batch at once, so a job's lock could go stale while
  it waited behind the others. They now claim one job at a time, AtomGit requests time out after
  30 s, and a run that lost its lock can't overwrite the result of the run that took over. Two
  runs can still overlap if one handler runs past 5 minutes.
- Update (2026-12-16): a dedupe-key enqueue that arrived while the job was `running` used to be
  lost when the run ended. It now sets `rerun`, and the job runs once more
  ([background-jobs.md](../design/background-jobs.md)).
