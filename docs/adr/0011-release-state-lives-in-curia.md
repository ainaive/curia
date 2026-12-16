# 0011. "Released" lives in Curia; delivery is derived

- Status: Accepted
- Date: 2026-12-12
- Source: 5280ad5, b4a444b

## Context

A requirement is done when the work is merged **and** shipped. AtomGit sends no milestone
events, and closing an issue only means one team's part is merged.

## Decision

- A planner (RAT or admin) marks a release 已发布 on 版本排期. That enqueues `delivery.check` for
  everything scheduled into it, and `atomgit.release` to close each repo's milestone.
- `checkDelivery()` moves a requirement to 已交付 as the system actor when it is `scheduled`, its
  release is `released`, it has at least one active allocation, and every active allocation's
  issue is closed. It runs after a release is marked 已发布 and after every issue state change.
- Nobody can mark a requirement delivered by hand. An admin can 重新打开 a delivered one.

## Consequences

- 已交付 always means "shipped in a release, and every team closed its issue".
- 重新打开 does not re-sync. If the release is still 已发布 and every issue is still closed, the
  next check delivers the requirement again. This is a tracked follow-up.
