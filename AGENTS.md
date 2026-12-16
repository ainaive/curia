# AGENTS.md

Instructions for coding agents (and humans) working on Curia. The two blocks at the end are
written by `next dev`. Leave them as they are, and keep project instructions above them.

## What this is

Curia is where AtomGit's internal teams submit requirements for the AtomGit platform. A team
liaison (接口人) confirms them, the Requirements Assessment Team (RAT) decides with a written
reason, and they are scheduled into releases. Each dev team gets an AtomGit issue, and the
requirement becomes 已交付 once every issue is closed and the release ships.

It is one Next.js 16 app (App Router, React 19, Cache Components) on the Node runtime, with
PostgreSQL through Drizzle, better-auth (AtomGit OAuth only), Tailwind v4 + shadcn/ui, Bun as
the toolchain, and Playwright. It deploys to Vercel `sin1` with Neon and Vercel Blob.

Start with [docs/architecture.md](docs/architecture.md). The why behind most choices is in
[docs/adr/](docs/adr/README.md).

```
src/domain/        pure rules: workflow state machine, priority, similarity, import validation
src/server/        services (all writes, transactions, permissions), queries, job outbox, notify
src/integrations/  atomgit/: API client, idempotent sync, webhook parsing
src/app/(app)/     authenticated pages and their server actions
src/app/api/       auth, AtomGit webhook, cron tick, uploads, attachments, Excel import/export
src/db/            Drizzle schema, pool, migration runner, dev seed
src/lib/           config getters, auth (better-auth + session helpers), formatting
scripts/           fake AtomGit, API spike, e2e server, db reset
test/, e2e/        DB test preload + fixtures; Playwright specs
docs/              architecture, design notes, ADRs, operations, development; manual/ is /help
```

## Commands

```bash
bun run verify        # lint, format:check, typecheck, test, build: must pass before committing
bun run test          # bun test src (needs Postgres and an existing curia_test database)
bun run build && bun run test:e2e   # Playwright; needs curia_e2e, reuses servers on :3100/:4110
bun run format        # Prettier also checks Markdown
bun run db:generate   # after editing src/db/schema.ts; commit the file in drizzle/
bun run fake-atomgit  # dev AtomGit on :4010 (OAuth, issues, milestones, webhooks)
```

## Rules

- **Run `bun run verify` before every commit.** CI runs the same gate plus e2e.
- **`src/domain/` stays pure**: no database, Next.js or React imports.
- **Every status change goes through `transitionRequirement()`** (`src/server/requirements.ts`),
  which applies the pure `transition()` from `src/domain/workflow.ts`. Never update
  `requirement.status` anywhere else. New transitions follow
  [the recipe](docs/development.md#add-or-change-a-workflow-transition).
- **Writes happen in services, in transactions.** Pass the transaction (`tx`) to
  `enqueueJob()` and `notify()`, so a rollback never leaves a job or a notification behind.
- **Every page and server action calls `requireUser()` or `requireAdmin()` itself.** Layouts
  don't protect actions, and `src/proxy.ts` only checks that a cookie exists. Take the user from
  the session, never from form input. Pages users shouldn't know about return `notFound()`.
- **Job handlers must be idempotent** and registered in `src/server/job-handlers.ts`. Any module
  that drains jobs imports that file. Actions that enqueue jobs call `kickJobs()`.
- **AtomGit is reconciled, not replayed.** Find issues by their body marker, never by title,
  and treat webhooks as hints ([docs/design/atomgit-sync.md](docs/design/atomgit-sync.md)).
- **UI text and `ServiceError` messages are Chinese**; reuse the labels in `src/domain/model.ts`.
  Code, comments, commits and developer docs are English.
- **Schema.** Enum-like columns are `text` typed with the unions in `src/domain/model.ts` (no
  `pgEnum`), and timestamps are `timestamptz`. Generate migrations with `bun run db:generate`;
  never hand-edit `drizzle/`.
- **Tests use real Postgres.** Never point tests or `scripts/db-reset.ts` at a database that
  isn't `*_test` or `*_e2e`, and never run `db:seed` against production: it creates fake
  accounts that can sign in.
- **Secrets.** `.env*` files (except `.env.example`) are gitignored and may hold real credentials:
  don't print or commit them.
  `vercel link`, `vercel blob create-store` and `vercel integration add` (without
  `--no-env-pull`) overwrite `.env.local`. Afterwards, set `DATABASE_URL` back to
  `postgresql://localhost:5432/curia` and delete `DATABASE_URL_UNPOOLED`: migrations prefer it,
  so a pulled production value would send `bun run db:migrate` to production.

## Next.js 16 in this repo

- Read the guide in `node_modules/next/dist/docs/` before using an API you haven't used in this
  version (see the managed block below).
- **The proxy.** `src/proxy.ts` (exporting `proxy`) replaces `middleware.ts`. It runs on Node; it
  does the canonical-domain redirect, `/` → `/requirements`, and the optimistic cookie gate.
- **`instant = false`.** `cacheComponents` is on. The `(app)` layout **and every page under it**
  export `instant = false`, and session reads in layouts sit inside `<Suspense>`. A new page
  needs the export too ([ADR 0016](docs/adr/0016-per-request-rendering.md)).
- **No `"use cache"`.** Data is per request. Mutations call `revalidatePath("/", "layout")`.
- **Async APIs.** `params`, `searchParams` and `headers()` are async.
- **Generated types.** `PageProps<"/route">`, `LayoutProps` and `RouteContext<"/api/…">` are
  globals produced by `next typegen` (part of `bun run typecheck`).
- **Post-response work** uses `after()` (wrapped by `kickJobs()`).
- **Runtimes.** Next runs on Node while `bun test` runs on Bun, so server code must work in both.

## Docs to keep current

| When you change                                      | Update                                                                   |
| ---------------------------------------------------- | ------------------------------------------------------------------------ |
| A screen, a UI label or a user-visible flow          | the chapter in `docs/manual/` (Chinese); `bun run test` checks its links |
| How a subsystem behaves                              | its note in `docs/design/`                                               |
| An architectural choice, or one that is hard to undo | add an ADR in `docs/adr/` (supersede, don't rewrite)                     |
| An environment variable                              | `.env.example` and the table in `docs/operations.md`                     |

## Commits

Commit in focused slices, using Conventional Commits (`feat(scope):`, `fix(scope):`, `docs:`,
`test(e2e):`, `build:`, `ci:`). The subject says what changed; the body says why: the problem,
plus any non-obvious decision or trade-off.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
