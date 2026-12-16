# AtomGit sync

When the RAT schedules a requirement, every dev team in the plan gets an issue in its own repo,
on the release's milestone. Curia then follows those issues until all of them are closed and the
release ships, at which point the requirement becomes 已交付.

The code is in `src/integrations/atomgit/`:

| File         | Role                                                                                                                          |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `client.ts`  | GitCode v5 client. Sends form-encoded bodies and normalises the API's loose types (string issue numbers, `active` milestones) |
| `sync.ts`    | Every sync entry point, all written as idempotent reconciliation                                                              |
| `webhook.ts` | Secret check and a deliberately liberal payload parser                                                                        |

What the API offers, and what the spike verified, is recorded in
[atomgit-api-notes.md](../atomgit-api-notes.md). The key limits are: no sub-issues, milestones
scoped to one repo, and undocumented webhook payloads.

## Mapping

| Curia                                            | AtomGit                                                                                                                 |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| Release `v3.8`                                   | A milestone titled `v3.8` in **each** repo it touches; an existing one with that title is adopted (`release_milestone`) |
| Allocation (one dev team's share)                | A child issue in that team's repo: title `[CUR-0042] 标题`, labels `curia` and `CUR-0042`, on the milestone             |
| The requirement, if `ATOMGIT_PARENT_REPO` is set | A parent issue `[Curia CUR-0042] 标题` in that repo, whose body lists the child issues as a checklist                   |
| Release marked 已发布                            | Each repo's milestone is closed                                                                                         |

Every Curia issue body ends with a hidden marker: `<!-- curia:allocation:<allocation id> -->` for
a child issue, `<!-- curia:parent:<requirement id> -->` for a parent. To find an issue again,
Curia lists the repo's issues labelled with the requirement's code and matches the marker, never
the title. So a job that crashed after creating an issue, but before saving its number, adopts
that issue on retry instead of creating a second one
([ADR 0009](../adr/0009-atomgit-sync-as-reconciliation.md)).

## Flows

### Schedule → issues

```mermaid
sequenceDiagram
  participant S as transitionRequirement
  participant J as job outbox
  participant Y as syncRequirement
  participant G as AtomGit API
  S->>J: enqueue atomgit.sync:<id> (same transaction)
  J->>Y: run (after() or cron)
  loop each allocation
    alt scheduled and active
      Y->>G: ensure milestone (cached, adopted by title, or created)
      Y->>G: get issue by stored number, or find by label + marker
      alt not found
        Y->>G: create issue (labels curia + CUR-xxxx, milestone)
      else drifted
        Y->>G: update title / body / milestone
      end
      Y->>Y: store issue repo, number, url, state, assignee
    else dropped from the plan, issue still open
      Y->>G: comment, then close
      Y->>Y: issue_state = closed
    end
  end
  opt ATOMGIT_PARENT_REPO set
    Y->>G: create or update the parent issue
  end
  Y->>Y: checkDelivery
```

`syncRequirement` makes AtomGit match Curia's current plan, so running it twice changes nothing.
It is enqueued by:

- schedule, reschedule and unschedule;
- an edit to a scheduled requirement;
- the 立即同步 button on the detail page (RAT and admin), which runs that requirement's sync job
  inline, ahead of the queue;
- the cron tick, for scheduled requirements whose issues are still `pending`.

Labels are set only when an issue is created. The comment posted when a team's issue is closed
is the only comment Curia ever writes to AtomGit. Discussion is not mirrored in either
direction.

### Issue closed → Curia

```mermaid
sequenceDiagram
  participant G as AtomGit
  participant W as /api/webhooks/atomgit
  participant J as job outbox
  participant R as refreshIssue
  G->>W: issue event (any payload shape)
  W->>W: check shared secret
  W->>J: INSERT webhook_delivery (secret stripped)<br/>enqueue atomgit.refresh_issue:<repo>#<n>
  W->>J: kickJobs()
  J->>R: run
  R->>G: GET the issue (the source of truth)
  R->>R: update issue_state, log atomgit.issue_closed / issue_reopened
  R->>R: checkDelivery
```

The payload and its signature are undocumented, so the webhook is treated as a hint
([ADR 0010](../adr/0010-webhooks-are-hints.md)):

- **The secret** is accepted from `?secret=`, an `X-GitCode-Token`, `X-Gitee-Token` or
  `X-GitLab-Token` header, or the body's `password` field. It is compared in constant time, and
  an empty server secret rejects everything.
- **The parser** only extracts the repo and the issue number, and accepts GitCode, Gitee and
  GitLab payload shapes.
- **The state** always comes from a fresh API read.

### Reconcile (cron)

`reconcile()` covers missed webhooks. For each repo holding issues of `scheduled` requirements,
it:

1. lists issues labelled `curia` and updated since that repo's `sync_state.last_reconciled_at`;
2. applies any state changes;
3. moves the watermark to the time the run started.

The client reads every page of the list (100 issues a page), so the watermark moves only after
every changed issue has been read. Every list read in `src/integrations/atomgit/client.ts` pages
the same way: issues, milestones and hooks. A list longer than 50 pages (5,000 items) is an
error.

Repos are reconciled one at a time, the one attempted longest ago first
(`sync_state.last_attempted_at`, which is set before the read, so a slow or failing repo moves to
the back). A run always starts at least one repo, so consecutive runs reach every repo even when
each has time for only one. A repo whose read fails, for example over that limit, keeps its
watermark; the failure is logged and returned in `errors`, and the other repos carry on.

In the cron tick, reconcile starts no new repo 120 s after the tick began. A repo still listing,
or still applying changes, 60 s after that is stopped as a failure, so the job drain keeps its
time. Stopping while applying keeps the watermark, and the next run skips the changes already
applied, since those states now match. The result reports `reconciled` and `deferred` (not
reached this run). A repo whose changed issues can't be listed within that window fails every
time it comes round, until its listing gets shorter.

Just before reconcile, the tick re-queues `atomgit.sync` for requirements that still have
`pending` allocations. Both steps need `ATOMGIT_BOT_TOKEN`; without it, they are skipped.

### Release → delivered

On the 版本排期 page, marking a release 已发布 goes through `updateRelease()` in
`src/server/admin.ts`. It enqueues:

- `delivery.check` for every requirement scheduled into the release;
- `atomgit.release`, when the release date is part of the update, which the release form always
  sends.

`syncRelease` updates each repo milestone's title and due date and closes it once the release is
released. `checkDelivery` delivers the requirement as soon as every active issue is closed.
Requirements whose issues are still open are delivered later, when their last issue closes.
GitCode has no milestone webhooks, so "released" is a Curia fact, set by a person
([ADR 0011](../adr/0011-release-state-lives-in-curia.md)).

## Webhook registration

On 管理 → 系统设置, 为开发团队仓库注册 Webhook calls `registerWebhooks()`. It registers
`<site>/api/webhooks/atomgit` with the shared secret as the hook password. It covers every
non-archived dev team's repo, plus the parent repo, and skips repos that already have a hook
pointing at that URL. The hook subscribes to issue events only.

## Failure behaviour

- Every AtomGit call runs inside a job. A failure (including a 429 from the documented limit of
  400 requests a minute) marks the job for a retry with backoff; see
  [background-jobs.md](background-jobs.md).
- `AtomgitClient` throws straight away when `ATOMGIT_BOT_TOKEN` is empty, so AtomGit jobs fail
  and retry, and after 8 attempts they stay `failed`. Once the token is set, press 重试失败任务并立即执行
  on 系统设置. The cron re-queues `atomgit.sync` for requirements still missing issues, but
  nothing re-queues a failed `atomgit.release` or `delivery.check`.
- Tests run the real sync against the fake server in-process (`src/integrations/atomgit/sync.test.ts`).
  They cover idempotency even when a created issue's number was never saved.

## Known limits

These are tracked as follow-ups:

- Reopening a delivered requirement changes nothing on AtomGit and enqueues nothing. While its
  issues stay closed, the next `syncRequirement` (立即同步, or any change that re-syncs it)
  delivers it again.
- The parent issue is never closed or reconciled.
- A team that is dropped and then re-added keeps its closed issue; sync never reopens it.
