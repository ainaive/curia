# 0018. Who skips the liaison's confirmation

- Status: Accepted
- Date: 2026-12-13
- Source: 237a819, 116beb0, ae16ca5, a3488f6

## Context

The liaison (接口人) step exists so a team stands behind what is filed in its name. Some
submissions already have that backing:

- a liaison filing for their own team;
- RAT members and admins, who often raise platform-wide requirements on a team's behalf.

Imports are the opposite case. A spreadsheet collected from many people deserves a row-by-row
look even when a liaison uploads it.

## Decision

- `confirmationBypass(teamId, actor)` in `src/domain/workflow.ts` is the single rule:
  - a liaison of the chosen team → `"liaison"`;
  - RAT, RAT chair or admin → `"privileged"`;
  - anyone else → no bypass.

  A bypassed submission lands in 待评审, and the history records `selfConfirmed` or
  `privilegedSubmit`.

- RAT members, the RAT chair and admins may file for **any** team, with an optional 代谁提交
  (`on_behalf_of`). The team's liaisons get a `filed_for_team` notification, so a requirement
  never appears under a team's name without the team hearing about it.
- **Excel imports never bypass**: every imported row lands in 待接口人确认. Bulk confirm on the
  list's 待我确认 tab makes that cheap.
- Moving a requirement that is awaiting confirmation to another team notifies the new team's
  liaisons, because confirmation belongs to whichever team owns it now.

## Consequences

- Admin submissions, which used to wait for the liaison, now skip it.
- A liaison's own submission notifies nobody.
