# 0010. Webhooks are hints; the reconcile cron is the safety net

- Status: Accepted
- Date: 2026-12-12
- Source: 5280ad5, 1f1b1f6

## Context

GitCode documents neither its webhook payload nor what its signature covers. Webhooks can also
be lost, or never registered on a repo.

## Decision

- The webhook route (`src/app/api/webhooks/atomgit/route.ts`) only checks the shared secret,
  records the delivery with the secret stripped, and enqueues `atomgit.refresh_issue` for the
  repo and issue number it can find. The secret is accepted from `?secret=`, a token header or
  the body's `password`, and compared in constant time.
- The parser accepts GitCode, Gitee and GitLab payload shapes, and the payload is never trusted
  for state: `refreshIssue()` re-reads the issue through the API.
- `/api/cron/tick` runs `reconcile()`: for each repo, it lists `curia` issues updated since a
  per-repo watermark (`sync_state`) and applies state changes. It then re-queues sync for
  requirements whose issues are still missing.

## Consequences

- A missed or malformed webhook only delays a status change until the next tick, as long as no
  more than 100 of that repo's Curia issues changed since the previous one (the next point).
- Registering webhooks is optional, and the 系统设置 page does it in one click.
- Reconcile reads only one page (100 issues) per repo per tick. If more changed since the last
  run, the rest are skipped, because the watermark still advances. This is a tracked follow-up.
