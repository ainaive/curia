# 0005. Migrations run under an advisory lock, on production deploys only

- Status: Accepted
- Date: 2026-12-12
- Source: 73f8578, 347a17b

## Context

Vercel can build two deployments at once, and Neon's pooled URL goes through PgBouncer in
transaction mode. At first, `vercel-build` migrated on every build, so a preview of an unmerged
branch would have applied its migrations to the production database.

## Decision

- `src/db/migrate.ts` takes `pg_advisory_lock` on a single connection before migrating, with a
  60-second lock timeout. It prefers `DATABASE_URL_UNPOOLED`, because transaction pooling can
  hand a session-scoped lock to a different backend.
- `vercel-build` migrates only when `VERCEL_ENV=production`, then runs `next build`. A failed
  migration fails the build, so code never ships against a stale schema.
- Previews have no database by design. A preview that needs data needs its own Neon branch.

## Consequences

- Overlapping deploys can't race, and an unmerged branch can never change production's schema.
- Migrations must be backwards compatible with the code that is still serving while the new
  build finishes.
