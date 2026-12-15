# 0014. Vercel + Neon in Singapore now, kept portable for a mainland-China host

- Status: Accepted
- Date: 2026-12-12
- Source: af2aa6a, f9e5311, 88a67ed

## Context

Curia's users are in China. Vercel with Neon, in `sin1` and Singapore, was the fastest way to
ship and is close enough for now. A later move to a server or Kubernetes cluster inside mainland
China is likely, where Vercel-specific services and Google-hosted assets are unavailable or
slow.

## Decision

Deploy on Vercel (`vercel.json` pins functions to `sin1`), with Neon Postgres, a private Vercel
Blob store and optional Resend email. Keep every dependency on them swappable:

- the **Node runtime** only, with no Edge-only APIs;
- **plain Postgres** through Drizzle, where the connection string is the only Neon-specific
  part;
- **storage behind `src/storage/blob.ts`**, which an S3-compatible store (OSS, MinIO) can
  replace;
- **jobs as idempotent handlers triggered over HTTP** (`/api/cron/tick`), which any scheduler
  can call;
- **no Google Fonts**: Inter is bundled, and Chinese text uses system fonts;
- **a standalone build**: `NEXT_OUTPUT=standalone bun run build` produces a self-contained
  `node .next/standalone/server.js` for Docker. It is opt-in, because Vercel doesn't need it and
  `next start` refuses it.

## Consequences

- A move means a new storage implementation, a scheduler, email (or none) and environment
  variables, not a rewrite.
- `@vercel/functions`' `attachDatabasePool` and `after()` still work elsewhere: the first is a
  no-op, and `after()` is part of Next.js.
- Vercel Hobby limits cron to once a day, which sets how fast retries happen
  ([0008](0008-postgres-outbox.md)).
