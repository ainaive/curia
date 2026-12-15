# 0002. Next.js 16 full stack on the Node runtime, with Bun as the toolchain

- Status: Accepted
- Date: 2026-12-12
- Source: af2aa6a, c616223

## Context

Curia is a form-and-workflow app for a few hundred internal users, built and run by a very small
team. It needs server-rendered pages, mutations, a few HTTP endpoints (OAuth callback, webhook,
cron, file routes) and background work, and it should deploy to Vercel now and to a plain Node
host later.

## Decision

- One Next.js 16 App Router application in TypeScript: pages, server actions and route handlers.
  There is no separate API service.
- Run on the **Node runtime** everywhere. `proxy.ts` (Next 16's replacement for middleware) runs
  on Node by default.
- Use **Bun** as the package manager, script runner and test runner (`bun test`). `next dev`,
  `next build` and `next start` still run on Node 24, so server code must work under both: Bun in
  tests, Node in the app.
- UI with React 19, Tailwind v4 and shadcn/ui, following the design canvas's tokens.

## Consequences

- One deployable unit and one language, and server actions keep mutations next to the forms that
  call them.
- Next 16 differs from older versions: `proxy.ts`, Cache Components, async `params`, and
  `PageProps` from `next typegen`. Read `node_modules/next/dist/docs/` before writing Next code
  (see AGENTS.md).
- Bun-only APIs must stay out of code that Next loads.
