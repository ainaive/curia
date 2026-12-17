# Requirement workflow

A requirement moves through twelve statuses. The rules are in one pure module,
`src/domain/workflow.ts`. `transitionRequirement()` in `src/server/requirements.ts` is the only
code that applies them. This note describes those rules, the scoring that feeds the RAT's
decision, duplicate detection, and who is notified at each step.

## States

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> submitted: submit
  draft --> pending_review: submit (liaison / RAT / admin)
  submitted --> pending_review: confirm
  submitted --> returned: return
  returned --> submitted: resubmit
  returned --> pending_review: resubmit (liaison / RAT / admin)
  pending_review --> accepted: decide
  pending_review --> needs_info: decide
  pending_review --> deferred: decide
  pending_review --> rejected: decide
  pending_review --> duplicate: decide
  needs_info --> pending_review: supplement
  deferred --> pending_review: resume (cron or RAT)
  rejected --> pending_review: appeal (once)
  accepted --> scheduled: schedule
  scheduled --> scheduled: reschedule
  scheduled --> accepted: unschedule
  scheduled --> delivered: deliver (system)
  delivered --> scheduled: reopen
  draft --> withdrawn: withdraw
  submitted --> withdrawn: withdraw
  returned --> withdrawn: withdraw
  pending_review --> withdrawn: withdraw
  needs_info --> withdrawn: withdraw
  deferred --> withdrawn: withdraw
  delivered --> [*]
  rejected --> [*]
  withdrawn --> [*]
  duplicate --> [*]
```

| Status           | Label        | Closed | Notes                                                         |
| ---------------- | ------------ | ------ | ------------------------------------------------------------- |
| `draft`          | 草稿         |        | Only the author can see it, and comments notify no one        |
| `submitted`      | 待接口人确认 |        | Waiting for the requesting team's liaison                     |
| `returned`       | 已退回       |        | The liaison sent it back with a reason                        |
| `pending_review` | 待评审       |        | In the RAT pool                                               |
| `needs_info`     | 待澄清       |        | The RAT asked the submitter for more information              |
| `deferred`       | 暂缓         |        | Has a review date (`deferred_until`); the cron resumes it     |
| `accepted`       | 已接受       |        | Has a confirmed priority; shown as 待排期 until scheduled     |
| `rejected`       | 已拒绝       | yes    | The submitter may appeal once                                 |
| `scheduled`      | 已排期       |        | In a release, with one allocation per dev team                |
| `delivered`      | 已交付       | yes    | Set by the system, never by a person                          |
| `withdrawn`      | 已撤回       | yes    | By the submitter; if never submitted, the `draft` rules apply |
| `duplicate`      | 重复         | yes    | Points at the original via `duplicate_of_id`                  |

"Closed" is `CLOSED_STATUSES` in `src/domain/model.ts`. Closed requirements never count as
overdue.

## Transitions

`transition(req, action, actor)` checks, in order:

1. The source status. A wrong one fails with "当前状态不允许此操作".
2. `can()`, which decides who may act. A failure gives "你没有执行此操作的权限", or
   "每个需求只能申诉一次" for a second appeal.
3. The payload.

It returns the target status, the fields to persist and the reason for the history entry. It
never touches the database.

| Action       | From → to                                                                         | Who                                         | Payload rules                                                                  |
| ------------ | --------------------------------------------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------ |
| `submit`     | draft → submitted, or → pending_review when bypassed                              | submitter                                   | –                                                                              |
| `resubmit`   | returned → as `submit`                                                            | submitter                                   | –                                                                              |
| `confirm`    | submitted → pending_review                                                        | liaison of the requirement's team, or admin | –                                                                              |
| `return`     | submitted → returned                                                              | liaison of the team, or admin               | reason required                                                                |
| `supplement` | needs_info → pending_review                                                       | submitter, or liaison of the team           | note required                                                                  |
| `decide`     | pending_review → accepted · needs_info · deferred · rejected · duplicate          | `rat` or `rat_chair` (not admin)            | reason always required; see below                                              |
| `resume`     | deferred → pending_review                                                         | system (cron) or RAT                        | clears `deferred_until`                                                        |
| `appeal`     | rejected → pending_review                                                         | submitter, if `appeal_used` is false        | reason required; sets `appeal_used`                                            |
| `schedule`   | accepted → scheduled                                                              | RAT or admin                                | release required; allocations validated                                        |
| `reschedule` | scheduled → scheduled                                                             | RAT or admin                                | reason required; a different release, or the same release with new allocations |
| `unschedule` | scheduled → accepted                                                              | RAT or admin                                | reason required; clears `release_id`; deactivates allocations                  |
| `deliver`    | scheduled → delivered                                                             | system only                                 | –                                                                              |
| `reopen`     | delivered → scheduled                                                             | admin                                       | reason required                                                                |
| `withdraw`   | draft · submitted · returned · pending_review · needs_info · deferred → withdrawn | submitter                                   | reason optional                                                                |

Text inputs are trimmed, required where noted, and capped at 2000 characters.

**Decisions.** `decide` always needs a reason, which the submitter sees. Each outcome also needs:

- `accepted`: a confirmed priority (P0–P3). It is stored on the requirement and overrides the
  suggested one from then on.
- `needs_info`: what the submitter should add (`info_request` on the decision row).
- `deferred`: an ISO review date.
- `duplicate`: the original's id, which must not be the requirement itself. The service also
  checks that the original exists and is not itself a duplicate. The duplicate's +1s, plus its
  submitter as a +1 and a watcher, move to the original, and its `plus_one_count` is recounted.

Every decision also writes a `decision` row, with optional conditions (附带条件与行动项) and a
meeting label.

**Allocations.** `schedule` and `reschedule` validate the allocations:

- at least one dev team, each team at most once;
- exactly one lead team (主责);
- effort greater than 0 and at most 100 person-weeks per team.

The service also refuses releases that are already 已发布. Allocations are upserted: teams left
out of a new plan are deactivated, not deleted, so the sync can close their issues (see
[ADR 0012](../adr/0012-deactivate-allocations.md)). Every schedule, reschedule and unschedule
enqueues `atomgit.sync`.

**Delivery** is never a button. `checkDelivery()` in `src/integrations/atomgit/sync.ts` runs
`deliver` as the system actor when all of these hold:

- the requirement is `scheduled`;
- its release is `released`;
- it has at least one active allocation;
- every active allocation's issue is closed.

It runs after a release is marked 已发布 and after each issue state change.

### Skipping the liaison's confirmation

`confirmationBypass(teamId, actor)` decides where a submission lands:

| Actor                            | Result           | History flag       | Who is told                                |
| -------------------------------- | ---------------- | ------------------ | ------------------------------------------ |
| A liaison of the chosen team     | `pending_review` | `selfConfirmed`    | nobody                                     |
| A RAT member, RAT chair or admin | `pending_review` | `privilegedSubmit` | the team's liaisons (`filed_for_team`)     |
| Anyone else                      | `submitted`      | –                  | the team's liaisons (`needs_confirmation`) |

RAT members, the RAT chair and admins may also file for any team, not just their own. The form
then offers an optional 代谁提交 field, stored in `on_behalf_of`. Ordinary Excel imports never
bypass confirmation: imported rows land in `submitted`, even when a liaison imports them
([ADR 0018](../adr/0018-confirmation-bypass.md)). An admin importing a historical tracker can
explicitly map the source status and initialize a row in another state
([ADR 0022](../adr/0022-historical-excel-import.md)).

### Who may edit content

`canEditContent()` decides who may edit content and upload attachments:

- Nobody can edit a `withdrawn` or `duplicate` requirement.
- Only the submitter can edit a `draft`, which nobody else can see.
- RAT members and admins can edit in any other status.
- The submitter can edit in `draft`, `submitted`, `returned` and `needs_info`.

A liaison who is not the submitter cannot edit. Editing a `scheduled` requirement re-syncs its
issues. Moving a `submitted` requirement to another team notifies the new team's liaisons,
because confirmation belongs to whichever team owns the requirement now.

## Suggested priority

`src/domain/priority.ts` gives each requirement a score on a 1–5 scale. The weights come from the
design spec:

```
score = round1( value × 0.40 + impact × 0.35 + urgency × 0.25 )
```

| Input              | Values                                     |
| ------------------ | ------------------------------------------ |
| value (业务价值)   | 1 很低 · 2 较低 · 3 中等 · 4 较高 · 5 关键 |
| impact (影响范围)  | 本团队 = 2 · 多个团队 = 4 · 全平台 = 5     |
| urgency (紧急程度) | 低 = 2 · 中 = 3 · 高 = 4 · 紧急 = 5        |

The score maps to a priority: P0 from 4.2, P1 from 3.4, P2 from 2.5, otherwise P3. The maths
runs in integer hundredths so that 3.75 rounds to 3.8. The score and priority are stored as
`suggested_score` and `suggested_priority` on create, on every edit and on import. Lists show
`coalesce(confirmed_priority, suggested_priority)`, with a dashed badge while the priority is
only suggested.

The RAT review queue sorts by suggested score, then by +1 count, then oldest submission first.

## Duplicate detection

`src/domain/similarity.ts` compares titles, and the first 200 characters of descriptions when
both sides have one:

- Text is NFKC-normalised and lower-cased. A small synonym table folds aliases together (合并请求 /
  MR / PR, 仓库 / repo, …).
- Han runs become character bigrams; Latin and digit runs stay whole tokens.
- Two texts are compared with the Sørensen–Dice coefficient. The final score is
  `max(title, 0.7 × title + 0.3 × description)`, so a description can raise the score but never
  lower it below the title score.

| Use                                         | Threshold       |
| ------------------------------------------- | --------------- |
| "可能重复的需求" on the submit form (top 3) | 0.3             |
| Import row vs existing requirements         | 0.5             |
| Import row vs an earlier row in the file    | 0.8, title only |

Matching runs in memory over every requirement that is not a draft, withdrawn or a duplicate.
That is cheap at Curia's scale; the module comment names pgvector embeddings as the next step.

## Notifications

`notify(tx, userIds, …)` in `src/server/notify.ts` writes in-app notifications inside the
caller's transaction and never notifies the person who acted. When `RESEND_API_KEY` is set, it
also enqueues one `email.notification` job per recipient. "Audience" below means the submitter,
the watchers and the team's liaisons.

| Event                                         | Recipients                             | `kind`               |
| --------------------------------------------- | -------------------------------------- | -------------------- |
| submit / resubmit landing in `submitted`      | team liaisons                          | `needs_confirmation` |
| privileged submit (RAT / admin)               | team liaisons                          | `filed_for_team`     |
| `submitted` requirement moved to another team | new team's liaisons                    | `needs_confirmation` |
| Excel import committed into `submitted`       | liaisons of each team                  | `needs_confirmation` |
| confirm                                       | submitter                              | `confirmed`          |
| return                                        | submitter (reason as body)             | `returned`           |
| decide                                        | audience                               | `decision.<outcome>` |
| appeal                                        | every `rat_chair`                      | `appeal`             |
| schedule / reschedule                         | audience; body says how many days late | `scheduled`          |
| unschedule, deliver, reopen, resume           | audience                               | the action type      |
| comment (not while never submitted)           | submitter and watchers                 | `comment`            |

The other events notify nobody: a liaison's own submission, supplement, withdraw, +1 and watch.
RAT members are not notified when something enters 待评审; they work from the review queue.

## Tests

- `src/domain/workflow.test.ts` covers the state machine without a database.
- `src/server/requirements.test.ts` covers the service against real Postgres: routing,
  decisions, scheduling, duplicate transfer, edit rights and concurrent +1s.
- `e2e/full-loop.spec.ts` walks the whole loop in a browser.
