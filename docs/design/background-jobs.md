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
  running --> pending: ended, but enqueued again while running
  done --> pending: same dedupe key enqueued again
  failed --> pending: same dedupe key enqueued again,<br/>or 重试失败任务 on 系统设置
```

**Enqueueing.** `enqueueJob(tx, kind, payload, dedupeKey?)` takes the caller's transaction, so a
rolled-back change never leaves a job behind. On a dedupe-key conflict, the existing row gets the
new payload and `run_after = now()`:

- a `done` or `failed` job is re-armed (status back to `pending`, attempts reset to 0);
- a `pending` job keeps its status and runs with the new payload;
- a `running` job may have read its data before the change, so it gets `rerun = true`. When that
  run ends, whether it succeeded or failed, the job goes back to `pending` with attempts reset
  to 0 and runs once more.

**Claiming.** `drainJobs(limit, { budgetMs })` claims one job at a time with
`UPDATE … WHERE id IN (SELECT … LIMIT 1 FOR UPDATE SKIP LOCKED)`, runs it outside any
transaction, then claims the next. It picks the oldest due `pending` job, or a `running` job
whose lock is more than 5 minutes old (a worker that died). Concurrent drains, say `after()` and
the cron at the same moment, therefore never claim the same job at once. A drain stops claiming
after `limit` jobs or once `budgetMs` has passed (60 s by default; the cron passes what is left
of its first 240 s). This is a start cutoff, not a completion guarantee: it leaves the last job
time to finish, but a job that starts just before it and makes several slow AtomGit calls can
still run into the platform's limit.

A job that was enqueued again while it ran (`rerun`) is claimed again by the same drain straight
away, up to 3 times and only before the drain's deadline. Those reruns don't count towards
`limit`, and a drain claims each job only once, so the cap holds. This applies even when the run
failed: the newer request starts with fresh attempts and no backoff, which is for retrying the
same request.

A claim that takes over a dead run reads the latest data anyway, so if a rerun was queued for that
run, the claim clears it and counts as attempt 1 of the newer request.

Every job time (`run_after`, `locked_at`, backoff) is read and written with the database's
`now()`, never the app server's clock. Postgres keeps microseconds and JavaScript milliseconds,
so comparing the two missed a job enqueued a moment earlier, and any clock skew between the
function and Neon would do the same.

`SKIP LOCKED` only protects the claim, and nothing refreshes `locked_at` while a handler runs.
Because a lock starts when its job starts, a second drain can take a job over only if that one
handler runs for more than 5 minutes. AtomGit requests time out after 30 s, so that takes many
slow calls in a row. If it does happen, both runs work at once, and handlers are written to
survive a rerun after a crash, not two simultaneous runs: both could create the same AtomGit
issue. Every claim gets a fresh `claim_token`, and a run records its outcome only while the row still
holds its token. The run that lost its lock therefore can't overwrite the outcome of the run that
took over, and its late result counts as neither done nor failed.

**Retries.** A handler that throws sends its job back to `pending` with
`run_after = now + min(1 h, 30 s × 2^(attempts − 1))`: 30 s, 1 min, 2 min, … up to 1 hour.
After the 8th attempt the job becomes `failed`. `last_error` keeps the first 2000 characters of
the error.

**Handlers must be idempotent.** A job can run more than once. The AtomGit handlers reconcile
toward a desired state, and delivery goes through the guarded state machine, so a repeat run
changes nothing.

## Who drains the queue

| Caller                                  | Limit | When                                                                                                                                                                                                                                                                                                                                           |
| --------------------------------------- | ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kickJobs()` (`src/server/run-jobs.ts`) | 10    | After the response, via `after()`. Called by the requirement, comment, bulk-confirm and release actions, and by the webhook route                                                                                                                                                                                                              |
| 立即同步 (`syncNowAction`)              | 1     | `runJobNow()` runs that requirement's `atomgit.sync` inline, ahead of the queue, and reports the result. If another drain is running it, the button only says a sync is in progress: that run either started after the request, or the request set `rerun`, which runs when it ends (or at the next drain, past the deadline or the rerun cap) |
| 重试失败任务并立即执行 on 系统设置      | 50    | Resets every failed job to pending, then drains                                                                                                                                                                                                                                                                                                |
| `/api/cron/tick`                        | 50    | Daily by default                                                                                                                                                                                                                                                                                                                               |

The Excel import commit and the demo-data generator don't call `kickJobs()`. Their email jobs
wait for the next drain.

## The cron tick

`GET /api/cron/tick` requires `Authorization: Bearer $CRON_SECRET`, and an unset secret rejects
every call. It has `maxDuration = 300` and runs three steps in order:

1. **Resume deferrals.** Every `deferred` requirement whose `deferred_until` is on or before
   today (Asia/Shanghai) goes back to 待评审 through a system `resume` transition. One failure
   is logged and doesn't stop the others.
2. **Reconcile AtomGit**, only if a bot token is set. It first re-queues `atomgit.sync` for
   scheduled requirements whose issues are still `pending`, then runs `reconcile()`, which starts
   no new repo 120 s into the tick and stops a repo still listing or applying changes 60 s after
   that. Nothing runs between reconcile and the drain. A failed re-queue comes back in
   `requeueError` and per-repo failures in `reconciled.errors`; neither, nor a failed reconcile,
   stops the steps after it.
3. **Drain** up to 50 jobs, starting none after 240 s.

It responds with `{ resumed, reconciled, requeueError, jobs }`. `vercel.json` schedules it at `0 1 * * *`
(09:00 Beijing), which works on every Vercel plan. On Pro, run it every 10–15 minutes for faster
retries, or point any external scheduler at it with the same header.

## Operating it

- 管理 → 系统设置 shows job counts by status and the 20 most recent pending or failed jobs,
  with their attempts and last error.
- `job` and `webhook_delivery` rows are never pruned. At Curia's volume that is fine for a long
  time; a periodic `delete … where status = 'done' and updated_at < now() - interval '30 days'`
  is the obvious fix when it isn't.
