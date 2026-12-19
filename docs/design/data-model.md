# Data model

The schema is defined in Drizzle in `src/db/schema.ts`, and better-auth's tables are in
`src/db/auth-schema.ts`. Migrations are generated into `drizzle/` with `bun run db:generate`.
Never write them by hand.

Community names in this diagram are logical names. During rollout, Drizzle maps
`community`, `communityAlias`, `communityMember` and `communityId` to the existing
`requesting_team`, `requesting_team_alias`, `team_member` and `team_id` identifiers.
See [ADR 0025](../adr/0025-community-rollout.md).

## Overview

```mermaid
erDiagram
  user ||--o{ community_member : "belongs to"
  community ||--o{ community_member : has
  community ||--o{ requirement : owns
  community ||--o{ community_alias : "import aliases"
  product_line ||--o{ community : "groups"
  user ||--o{ requirement : submits
  release |o--o{ requirement : "scheduled into"
  requirement ||--o{ requirement_event : history
  requirement ||--o{ decision : "RAT decisions"
  requirement ||--o{ comment : discussion
  requirement ||--o{ plus_one : "+1"
  requirement ||--o{ watcher : watched
  requirement ||--o{ attachment : files
  requirement ||--o{ related_requirement : links
  requirement ||--o{ allocation : "per dev team"
  dev_team ||--o{ allocation : builds
  release ||--o{ release_milestone : "one per repo"
  community ||--o{ import_job : "imports into"
  community ||--o| mapping_template : "saved mapping"
  user ||--o{ notification : receives
```

## Tables

### People and teams

| Table                                | Purpose                                                                                                                                                                                                  |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `user`                               | better-auth user plus `login` and `atomgit_id` (both unique, filled from AtomGit) and `roles text[]` (`admin`, `rat`, `rat_chair`)                                                                       |
| `session`, `account`, `verification` | better-auth. Sessions live in Postgres for 14 days and are refreshed daily                                                                                                                               |
| `community`                          | A community that raises requirements (提出社区). Unique `name` and a required `product_line_id`; has an `archived` flag, but no UI sets it yet                                                           |
| `community_alias`                    | Alternative spellings of a community used by Excel import: `community_id`, `alias`, and a case/width-normalised `alias_key` (unique). Names and aliases share one uniqueness namespace                   |
| `product_line`                       | Admins maintain unique product line names. Each community belongs to one line. Requirements inherit that line and ignore the legacy `requirement.product_line_id`.                                       |
| `community_member`                   | Membership, keyed by `(community_id, user_id)`. The per-community `is_liaison` flag is what makes someone a 接口人; there is no separate role for it                                                     |
| `dev_team`                           | A team that builds AtomGit (开发团队): `repo_owner/repo_name` for its issues and `capacity_per_release` in person-weeks (default 10). `archived` hides it from scheduling, load and webhook registration |

Requesting teams and dev teams are separate tables, because only dev teams have a repo and a
capacity.

### Requirements

| Table                 | Purpose                                                                                                                                                                                 |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `requirement`         | The core row; columns are described below                                                                                                                                               |
| `requirement_event`   | **Append-only** history: every transition, edit, import and sync milestone, with `action`, `from_status`, `to_status`, `reason` and `data jsonb`. `actor_id` is null for system actions |
| `decision`            | One row per RAT decision: `outcome`, required `reason`, `confirmed_priority`, `conditions`, `info_request`, `meeting_label`, `decided_by_id`                                            |
| `comment`             | Markdown discussion (`body_md`). It is rendered through `rehype-sanitize`, so raw HTML is dropped                                                                                       |
| `plus_one`            | Support, keyed by `(requirement_id, user_id)`, with an optional note. `requirement.plus_one_count` is a denormalised count that lists sort by                                           |
| `watcher`             | Who is told about changes. The creator is added automatically                                                                                                                           |
| `related_requirement` | Directed links between requirements. The detail page shows them, but nothing creates them yet                                                                                           |
| `attachment`          | Metadata for a private Blob object: `url`, `pathname`, `name`, `size`, `content_type`. Files are served by `/api/attachments/[id]`                                                      |

The `requirement` row holds:

- **Identity:** `seq`, an identity column behind the public code (`requirementCode()` →
  `CUR-0042`).
- **Content:** `title`, `description_md`, `type`, `modules[]`, `expected_date`,
  and `external_refs` (imported references such as 驺吾编号, RR单 or a source issue link, each
  with its label, raw value and optional Excel hyperlink).
- **Scoring inputs:** `value` (1–5), `impact`, `urgency` and `urgency_reason`, plus the
  computed `suggested_score` and `suggested_priority`.
- **RAT outcome:** `confirmed_priority`, `deferred_until`, `duplicate_of_id`, `appeal_used`.
- **Plan:** `release_id`, `parent_issue_repo`, `parent_issue_number`.
- **People:** `submitter_id`, `team_id`, and `on_behalf_of` (free text: who actually asked).
- **Timestamps:** `submitted_at`, the first time the requirement left draft.

### Planning and AtomGit

| Table               | Purpose                                                                                                                                                                                                                                                                                      |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `release`           | A version. `name` (e.g. `v3.8`) is also the AtomGit milestone title; it has a `release_date` and a `status` of `planning`, `frozen` or `released`. Only `released` blocks scheduling                                                                                                         |
| `release_milestone` | AtomGit milestones are per repo, so one release maps to one milestone per repo, keyed by `(release_id, repo)`                                                                                                                                                                                |
| `allocation`        | One dev team's share of a scheduled requirement: `effort` (person-weeks), `is_primary`, `active`, and its child issue (`issue_repo`, `issue_number`, `issue_url`, `issue_state` of `pending`, `open` or `closed`, `issue_assignee`, `synced_at`). Unique per `(requirement_id, dev_team_id)` |
| `sync_state`        | Per repo: the `last_reconciled_at` watermark for the reconcile cron, and `last_attempted_at`, which orders the repos                                                                                                                                                                         |
| `webhook_delivery`  | A log of received AtomGit webhooks, with the shared secret stripped from the payload                                                                                                                                                                                                         |

### Import, jobs and notifications

| Table              | Purpose                                                                                                                                                                                  |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `import_job`       | Excel wizard state: `header`, `mapping` and `rows` as jsonb; `status` is `mapping`, `review` or `done`; `result` holds the counts and per-status import summary. A refresh loses nothing |
| `mapping_template` | One saved column and value mapping per community, keyed by header text so it survives reordered columns                                                                                  |
| `job`              | The outbox: `kind`, `payload`, unique `dedupe_key`, `status` (`pending`, `running`, `done` or `failed`), `attempts`, `rerun`, `run_after`, `locked_at`, `claim_token`, `last_error`      |
| `notification`     | In-app notifications: `kind`, `title`, `body`, `read_at`. Indexed on `(user_id, read_at)` for the unread badge                                                                           |

## Conventions

- **Text enums.** Enum-like columns are plain `text`, typed in TypeScript with the unions from
  `src/domain/model.ts`. Adding a status is a code change, not an `ALTER TYPE` migration
  ([ADR 0004](../adr/0004-postgres-drizzle-text-enums.md)).
- **Keys.** Primary keys are text UUIDs from `crypto.randomUUID()`. Demo teams, people and
  releases use `demo-…` ids. Demo requirements have ordinary ids, because they are created by the
  real services; clearing finds them by demo team or submitter.
- **Time.** Every timestamp is `timestamptz`, so values written by better-auth (JS `Date`) and
  by Postgres defaults agree. Business dates (`expected_date`, `release_date`,
  `deferred_until`) are `date` columns read as ISO strings.
- **Deleting.** Nothing in the app deletes a user except the demo-data clear. If you delete one
  by hand:
  - `requirement.submitter_id` has no `ON DELETE` rule, so a user who submitted requirements
    can't be deleted until those requirements are;
  - authorship columns (`actor_id`, `decided_by_id`, `author_id`, `uploaded_by_id`,
    `created_by_id`, `updated_by_id`) are `SET NULL`, so history and comments survive;
  - their sessions, accounts, team memberships, +1s, watches and notifications cascade.

  A requirement's children cascade when the requirement is deleted. Only the demo-data clear
  deletes requirements.

- **No soft delete.** Nothing has `deleted_at`. Instead:
  - requirements end in a closed status (`withdrawn`, `duplicate`, …);
  - dev teams are archived;
  - allocations are deactivated (`active = false`), so the sync can still close their issues
    ([ADR 0012](../adr/0012-deactivate-allocations.md)).
- **Counters.** `plus_one_count` is recomputed with `recountPlusOnes()`, which takes the row lock
  in its own statement first ([ADR 0013](../adr/0013-concurrency-control.md)).
- **Missing foreign key.** `requirement.duplicate_of_id` has none. The service checks that the
  target exists when the decision is recorded.
- **Database connections.** The pool in `src/db/index.ts` is created lazily, so neither `next
build` nor test collection opens a connection. It is cached on `globalThis` so that dev hot
  reloads don't leak pools, and attached to Vercel Fluid Compute's instance lifecycle with
  `attachDatabasePool`.
- **Passing the transaction.** Helpers take an `Executor` (the root `db` or a transaction
  handle) so they can join the caller's transaction.
