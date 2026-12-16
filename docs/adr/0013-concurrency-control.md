# 0013. Optimistic status checks for transitions, row locks for counters

- Status: Accepted
- Date: 2026-12-12 (counters revised 2026-12-13)
- Source: f9e5311, c5de2a2

## Context

Two RAT members can decide on the same requirement at the same moment, and many people can press
+1 at once. Under Postgres's default READ COMMITTED isolation, both cases quietly lose writes
unless the code takes care.

A test showed that a recount written as one `UPDATE … SET plus_one_count = (select count(*) …)`
stored 7 instead of 8 when eight people pressed +1 at once. The UPDATE that waited on the row
lock kept its starting snapshot, so it missed the +1 committed by the transaction it had waited
for.

## Decision

- **Transitions.** `transitionRequirement()` locks the row (`SELECT … FOR UPDATE`), and its
  `UPDATE` also requires `status = from`. When a change has already landed, it fails with
  "需求状态已被他人更新，请刷新后重试" instead of overwriting it.
- **Counters.** `recountPlusOnes()` first takes the row lock in its **own** statement
  (`FOR NO KEY UPDATE`), then updates the count. The UPDATE therefore starts after every earlier
  holder has committed. It uses `NO KEY UPDATE` because that is the lock the UPDATE takes
  anyway: `FOR UPDATE` conflicts with the key-share lock that each concurrent `plus_one` insert
  holds, and two togglers would deadlock.

## Consequences

- Users occasionally see a "refresh and retry" message instead of silently losing a decision.
- Any new denormalised counter needs the same two-statement pattern. `commitImport()` recounts
  +1s without the lock today; that is a tracked follow-up.
