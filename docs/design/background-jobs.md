# Background jobs

Curia has no always-on worker. Side effects that call other systems go through a Postgres
outbox (`src/server/jobs.ts`), written in the same transaction as their cause, and are drained
by whatever request or cron call happens next
([ADR 0008](../adr/0008-postgres-outbox.md)).

## Job kinds

Handlers are registered in `src/server/job-handlers.ts`. Any module that drains jobs must import
that file for its side effects (the cron route and `run-jobs.ts` already do). Otherwise a job
whose kind has no handler fails and is retried until it gives up.

| Kind                    | Handler                          | Dedupe key                         | Enqueued by                                                                                 |
| ----------------------- | -------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------- |
| `atomgit.sync`          | `syncRequirement(requirementId)` | `atomgit.sync:<id>`                | schedule, reschedule, unschedule; edits to a scheduled requirement; 立即同步; the cron tick |
| `atomgit.refresh_issue` | `refreshIssue(repo, number)`     | `atomgit.refresh_issue:<repo>#<n>` | the webhook route                                                                           |
| `atomgit.release`       | `syncRelease(releaseId)`         | `atomgit.release:<id>`             | `updateRelease()` when the date is part of the update                                       |
| `delivery.check`        | `checkDelivery(requirementId)`   | `delivery.check:<id>`              | `updateRelease()` when a release becomes `released`                                         |
| `email.notification`    | `sendNotificationEmail()`        | none                               | `notify()`, once per recipient, when `RESEND_API_KEY` is set                                |

## Lifecycle

```mermaid
stateDiagram-v2
  [*] --> pending: enqueueJob (in the caller's transaction)
  pending --> running: claimed (run_after <= now)
  running --> done: handler succeeded
  running --> pending: handler threw, attempts < 8<br/>run_after = now + backoff
  running --> failed: handler threw, attempts = 8
  running --> running: lock older than 5 min, claimed again
  done --> pending: same dedupe key enqueued again
  failed --> pending: same dedupe key enqueued again,<br/>or 重试失败任务 on 系统设置
```

**Enqueueing.** `enqueueJob(tx, kind, payload, dedupeKey?)` takes the caller's transaction, so a
rolled-back change never leaves a job behind. On a dedupe-key conflict, the existing row gets the
new payload and `run_after = now()`:

- a `done` or `failed` job is re-armed (status back to `pending`, attempts reset to 0);
- a `pending` or `running` job keeps its status.

**Claiming.** `drainJobs(limit)` claims jobs with a single `UPDATE … WHERE id IN (SELECT … FOR
UPDATE SKIP LOCKED)`. It picks due `pending` jobs, plus `running` jobs whose lock is more than
5 minutes old (a worker that died). Concurrent drains, say `after()` and the cron at the same
moment, therefore never claim the same job at once. Claimed jobs run one at a time, outside any
transaction.

Every job time (`run_after`, `locked_at`, backoff) is read and written with the database's
`now()`, never the app server's clock. Postgres keeps microseconds and JavaScript milliseconds,
so comparing the two missed a job enqueued a moment earlier, and any clock skew between the
function and Neon would do the same.

`SKIP LOCKED` only protects the claim. `locked_at` is set once, when the batch is claimed, and
nothing refreshes it. If a handler runs past 5 minutes, or a job waits that long behind the
others in its batch, a second drain can claim it while the first is still working, and both run
it. Handlers are written to survive a rerun after a crash, not two runs at the same moment: both
could create the same AtomGit issue, or send the same email twice. On Vercel the tick's
`maxDuration` is 300 s, so a drain is usually stopped around the time its locks go stale. A
long-running server, such as the standalone build, has no such limit.

**Retries.** A handler that throws sends its job back to `pending` with
`run_after = now + min(1 h, 30 s × 2^(attempts − 1))`: 30 s, 1 min, 2 min, … up to 1 hour.
After the 8th attempt the job becomes `failed`. `last_error` keeps the first 2000 characters of
the error.

**Handlers must be idempotent.** A job can run more than once. The AtomGit handlers reconcile
toward a desired state, and delivery goes through the guarded state machine, so a repeat run
changes nothing.

## Who drains the queue

| Caller                                  | Limit | When                                                                                                                              |
| --------------------------------------- | ----- | --------------------------------------------------------------------------------------------------------------------------------- |
| `kickJobs()` (`src/server/run-jobs.ts`) | 10    | After the response, via `after()`. Called by the requirement, comment, bulk-confirm and release actions, and by the webhook route |
| 立即同步 (`syncNowAction`)              | 5     | Inline, so the button can report success                                                                                          |
| 重试失败任务并立即执行 on 系统设置      | 50    | Resets every failed job to pending, then drains                                                                                   |
| `/api/cron/tick`                        | 50    | Daily by default                                                                                                                  |

The Excel import commit and the demo-data generator don't call `kickJobs()`. Their email jobs
wait for the next drain.

## The cron tick

`GET /api/cron/tick` requires `Authorization: Bearer $CRON_SECRET`, and an unset secret rejects
every call. It has `maxDuration = 300` and runs three steps in order:

1. **Resume deferrals.** Every `deferred` requirement whose `deferred_until` is on or before
   today (Asia/Shanghai) goes back to 待评审 through a system `resume` transition. One failure
   is logged and doesn't stop the others.
2. **Reconcile AtomGit**, only if a bot token is set. It runs `reconcile()`, then re-queues
   `atomgit.sync` for scheduled requirements whose issues are still `pending`. An error here is
   returned in the response rather than aborting the tick.
3. **Drain** up to 50 jobs.

It responds with `{ resumed, reconciled, jobs }`. `vercel.json` schedules it at `0 1 * * *`
(09:00 Beijing), which works on every Vercel plan. On Pro, run it every 10–15 minutes for faster
retries, or point any external scheduler at it with the same header.

## Operating it

- 管理 → 系统设置 shows job counts by status and the 20 most recent pending or failed jobs,
  with their attempts and last error.
- `job` and `webhook_delivery` rows are never pruned. At Curia's volume that is fine for a long
  time; a periodic `delete … where status = 'done' and updated_at < now() - interval '30 days'`
  is the obvious fix when it isn't.

## Known limit

Suppose a job is re-enqueued while it is `running`, for example when someone edits a requirement
while its sync is in flight. The row keeps `running`, and the worker then marks it `done`. If the
handler read the data before the change committed, the change is not synced until the next
trigger: another enqueue, or reconcile for issues that are still `pending`. This is tracked as a
follow-up.
