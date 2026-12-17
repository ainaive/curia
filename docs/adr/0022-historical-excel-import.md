# 0022. Historical Excel imports may set the initial status

- Status: Accepted
- Date: 2026-12-17
- Source: the commits that add historical Excel import

## Context

Ordinary Excel imports are intake: every row waits for the team liaison, so ADR 0018 says an
imported requirement always lands in 待接口人确认. The AtomGit/CodeArts tracker is a different
shape. It is a running record of requirements already in progress, including 255 rows marked
已完成, and its statuses (待排期, 开发中, 待验收, 拒绝, …) are not created by Curia's workflow.

Routing every one of those rows through the normal transitions would require inventing the
release, allocation, AtomGit issue and RAT decision that produced the status. The source has none
of that evidence. Forcing all rows into 待接口人确认 would turn closed history into a new
confirmation backlog and notify the wrong people. A separate migration tool would duplicate the
import wizard and lose the mapping, review and duplicate controls that already exist.

## Decision

- Add an admin-only source-status mapping to the Excel import. When a status column is mapped,
  each row's initial status is the admin's explicitly chosen target instead of `submitted`.
  Allowed targets are `submitted`, `pending_review`, `accepted`, `scheduled`, `delivered` and
  `rejected`; other statuses need an action, a reason, a review date or an original requirement
  and cannot be set by an import. Every non-empty source status needs a value mapping, even when
  its text happens to equal a Curia status key.
- This is initialization at creation, not a status transition. The commit still writes an
  `import` event, with the raw source status in `data`, and never fabricates releases, dev-team
  allocations, AtomGit issues or RAT decisions. Historical delivered/scheduled rows may therefore
  have no release; reopening or rescheduling them later goes through the normal rules and may
  require filling that in.
- Only rows whose target is `submitted` send the team-liaison confirmation notification. The
  completion summary and result count requirements by target status.
- Normal imports keep ADR 0018 unchanged: without a status mapping every row lands in
  `submitted`. The status column and its value mapping are administrator-only and are not saved
  in the team's mapping template, so they are confirmed afresh for each historical import.
- External references from the source sheet are stored on the requirement; expected delivery
  dates may be empty.

## Consequences

- A historical import can finish the same workbook without a second migration path, while the
  history event still says where each initial status came from.
- Curia may contain delivered or scheduled requirements with no release or allocation. The UI
  shows them as such; normal follow-up actions still enforce the data they need.
- The import service now has two behaviours, selected by an explicit admin-only mapping. Tests
  must keep the ordinary import landing in `submitted`.
- If further source statuses need to become Curia states, extend the explicit allow-list rather
  than letting a status string pass through unchecked.
