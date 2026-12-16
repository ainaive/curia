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
  per-repo watermark (`sync_state`) and applies state changes. It also re-queues sync for
  requirements whose issues are still missing.

## Consequences

- A missed or malformed webhook only delays a status change until the next tick that reads that
  repo's issues successfully. A repo whose read fails keeps its watermark and is retried, and the
  other repos are not held up.
- Registering webhooks is optional, and the 系统设置 page does it in one click.
- Update (2026-12-16): reconcile first read only one page (100 issues) per repo per tick, so
  when more had changed, the watermark moved past the rest. It now reads every page before
  moving the watermark.
