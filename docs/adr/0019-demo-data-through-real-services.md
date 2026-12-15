# 0019. Demo data is played through the real services, with demo- ids

- Status: Accepted
- Date: 2026-12-13
- Source: 31e6947, fa3bf6e, 500ec08, cc50bb6

## Context

Production starts empty. The dev seed must never run there, because it creates fake accounts
that can sign in. People still want to click through a populated Curia on the live site.

## Decision

- 管理 → 系统设置 can **generate** a demo set (`src/server/demo.ts`): 4 「（演示）」 teams, 10 demo
  people, 2 releases and 17 requirements covering every status up to 已接受. The requirements are
  created and moved through the **real services** (create, transitions, +1s, comments), so
  history, decisions and notifications look like real use. Each history is then stretched over
  its "days ago", anchored on the database-stamped submit event so app and database clocks can't
  skew it.
- **Safety:**
  - Demo people have no AtomGit account, so they can't sign in, and their
    `@users.noreply.curia` addresses are never emailed.
  - Nothing is scheduled and no dev teams are created, so nothing is ever written to AtomGit.
  - Every row has a `demo-` id.
- **Clear** removes exactly those rows, plus anything filed under the demo teams or by demo
  people, and recounts +1s on real requirements that demo duplicates were merged into. Stored
  files are deleted after the commit, and only those that no surviving attachment uses. If no
  requirements remain, numbering restarts at CUR-0001.

## Consequences

- An admin can show Curia off and wipe the evidence. Clearing also removes real requirements
  filed under the demo teams, and the confirmation checkbox says so.
- This is the only code that deletes requirements, so it carries the cleanup logic (cascades,
  recounts, blob deletion) that a future "delete requirement" feature would need.
