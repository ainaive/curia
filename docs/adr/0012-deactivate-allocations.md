# 0012. Allocations are deactivated, never deleted

- Status: Accepted
- Date: 2026-12-12
- Source: f9e5311

## Context

A reschedule can drop a dev team from the plan, and an unschedule drops all of them. The dropped
team may already have an open AtomGit issue, which somebody has to close, and the history should
still show that the team was once involved.

## Decision

- `allocation` has an `active` flag. `replaceAllocations()` upserts the new plan: listed teams
  become active with their new effort and lead flag, and teams left out become inactive.
  Unscheduling deactivates every allocation.
- `syncRequirement()` closes the open issue of every inactive allocation, with a comment
  explaining why.
- A unique `(requirement_id, dev_team_id)` means a team that comes back reuses its row and its
  issue.

## Consequences

- Load, delivery checks and the issue panel must filter on `active`; the existing queries do.
- A team that is re-added keeps its closed issue: sync updates the issue but never reopens it.
  This is a tracked follow-up.
