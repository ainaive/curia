# 0009. AtomGit sync is idempotent reconciliation, not event replay

- Status: Accepted
- Date: 2026-12-12
- Source: 5280ad5, 1f1b1f6

## Context

GitCode v5 has no sub-issues, milestones that belong to one repo, and webhooks with an
undocumented payload. A requirement can span several dev teams, each with its own repo. Jobs can
run twice, or crash halfway.

## Decision

- **Desired state.** `syncRequirement()` makes AtomGit match Curia's current plan instead of
  replaying what happened. For a scheduled requirement, every active allocation has an issue in
  its team's repo on the release's milestone. Issues of dropped allocations are closed with a
  comment.
- **One issue per dev team**, titled `[CUR-xxxx] …` and labelled `curia` + `CUR-xxxx`. An
  optional parent issue in `ATOMGIT_PARENT_REPO` lists the children, standing in for the missing
  sub-issues.
- **Finding issues again.** Issues are re-found through a hidden body marker
  (`<!-- curia:allocation:<id> -->`, `<!-- curia:parent:<id> -->`) within the requirement's
  label, **never by title**. So a crash between creating an issue and saving its number can't
  produce a duplicate.
- **Milestones.** A release maps to one milestone per repo (`release_milestone`). An existing
  milestone with the release's title is adopted rather than duplicated.

## Consequences

- Any sync can be retried or run again safely, which the outbox ([0008](0008-postgres-outbox.md))
  relies on.
- People may edit titles and bodies in AtomGit, but the next sync puts Curia's version back. The
  marker must survive, so editing it out orphans the issue.
- Labels are only set at creation, and Curia never mirrors comments.
