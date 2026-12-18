# Architecture decision records

One file per decision, numbered in order and written from [template.md](template.md). See
[0001](0001-record-architecture-decisions.md) for when to write one. ADRs 0002–0020 were
backfilled from the commits that made each decision, and are dated by those commits.

| #                                                     | Decision                                                                             | Status   |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------ | -------- |
| [0001](0001-record-architecture-decisions.md)         | Record architecture decisions                                                        | Accepted |
| [0002](0002-nextjs-full-stack-bun-toolchain.md)       | Next.js 16 full stack on the Node runtime, with Bun as the toolchain                 | Accepted |
| [0003](0003-pure-domain-single-transition-path.md)    | A pure domain layer, and one path for every status change                            | Accepted |
| [0004](0004-postgres-drizzle-text-enums.md)           | PostgreSQL through Drizzle, with text enums and UUID keys                            | Accepted |
| [0005](0005-locked-production-only-migrations.md)     | Migrations run under an advisory lock, on production deploys only                    | Accepted |
| [0006](0006-atomgit-oauth-only-sign-in.md)            | AtomGit OAuth through better-auth is the only way in                                 | Accepted |
| [0007](0007-org-gate-fails-closed-admin-bootstrap.md) | The org gate fails closed in production; admins are bootstrapped on every sign-in    | Accepted |
| [0008](0008-postgres-outbox.md)                       | A Postgres outbox instead of a job-queue service                                     | Accepted |
| [0009](0009-atomgit-sync-as-reconciliation.md)        | AtomGit sync is idempotent reconciliation, not event replay                          | Accepted |
| [0010](0010-webhooks-are-hints.md)                    | Webhooks are hints; the reconcile cron is the safety net                             | Accepted |
| [0011](0011-release-state-lives-in-curia.md)          | "Released" lives in Curia; delivery is derived                                       | Accepted |
| [0012](0012-deactivate-allocations.md)                | Allocations are deactivated, never deleted                                           | Accepted |
| [0013](0013-concurrency-control.md)                   | Optimistic status checks for transitions, row locks for counters                     | Accepted |
| [0014](0014-vercel-now-portable-later.md)             | Vercel + Neon in Singapore now, kept portable for a mainland-China host              | Accepted |
| [0015](0015-private-attachments.md)                   | Private attachments: direct browser upload, served through an authenticated route    | Accepted |
| [0016](0016-per-request-rendering.md)                 | Render authenticated pages per request under Cache Components                        | Accepted |
| [0017](0017-canonical-domain-and-optimistic-proxy.md) | One canonical origin, and a proxy that only gates optimistically                     | Accepted |
| [0018](0018-confirmation-bypass.md)                   | Who skips the liaison's confirmation                                                 | Accepted |
| [0019](0019-demo-data-through-real-services.md)       | Demo data is played through the real services                                        | Accepted |
| [0020](0020-real-postgres-and-fake-atomgit-tests.md)  | Tests run against real Postgres and a fake AtomGit, not mocks                        | Accepted |
| [0021](0021-in-app-manual.md)                         | The Chinese manual lives in the repo and is served in the app                        | Accepted |
| [0022](0022-historical-excel-import.md)               | Historical Excel imports may set the initial status                                  | Accepted |
| [0023](0023-product-lines-and-team-aliases.md)        | Product lines are requirement-level master data; team spellings are explicit aliases | Accepted |
| [0024](0024-communities-belong-to-product-lines.md)   | Communities belong to product lines; "team" becomes "community"                      | Accepted |
| [0025](0025-community-rollout.md)                     | Preserve the 0005 schema during community rollout                                    | Accepted |
