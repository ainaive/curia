# Architecture

Curia is one Next.js 16 application backed by PostgreSQL. AtomGit's internal teams use it to
submit requirements for the AtomGit platform. Each team's liaison (接口人) confirms them, the
Requirements Assessment Team (RAT) decides on them, and they are scheduled into releases. Curia
then keeps one AtomGit issue per dev team in step with the plan until the work ships.

This page is the map. The notes under [design/](design/) go deeper, and the
[ADRs](adr/README.md) record why things are the way they are.

## System context

```mermaid
flowchart LR
  user([AtomGit staff<br/>browser])
  subgraph vercel [Vercel · sin1]
    app[Curia<br/>Next.js on Node]
    cron[[Vercel Cron<br/>daily]]
  end
  neon[(Neon Postgres<br/>Singapore)]
  blob[(Vercel Blob<br/>private store)]
  resend[Resend<br/>optional email]
  subgraph atomgit [AtomGit = GitCode v5]
    oauth[OAuth]
    api[REST API]
    hooks[Issue webhooks]
  end

  user -- pages, server actions --> app
  user -- direct upload --> blob
  app --> neon
  app -- read attachments --> blob
  app -- email jobs --> resend
  app -- sign-in --> oauth
  app -- issues, milestones, hooks<br/>bot token --> api
  hooks -- POST /api/webhooks/atomgit --> app
  cron -- GET /api/cron/tick --> app
```

- **Users** sign in with their AtomGit account. There is no other way in. Every signed-in user
  can read every requirement except other people's drafts (including drafts they withdrew).
- **AtomGit** is GitCode under another host (`atomgit.com`, API at `api.atomgit.com/api/v5`). A
  bot account's token creates and updates issues and milestones and registers webhooks. Every
  AtomGit URL is configurable, so local development and the tests run against an in-memory fake
  (`scripts/fake-atomgit.ts`).
- **Vercel** runs the app on the Node runtime in `sin1`. Neon, also in Singapore, provides
  Postgres. A private Vercel Blob store holds attachments. Resend sends email only when
  `RESEND_API_KEY` is set.
- **Cron** calls `/api/cron/tick` once a day by default. The tick runs jobs that post-response
  work left behind and reconciles issue states that webhooks missed, up to 100 changed issues
  per repo ([atomgit-sync.md](design/atomgit-sync.md#reconcile-cron)); see
  [background-jobs.md](design/background-jobs.md).

## Code layers

```mermaid
flowchart TD
  app["src/app<br/>pages · server actions · route handlers"]
  server["src/server<br/>services · queries · jobs · notify"]
  integ["src/integrations/atomgit<br/>client · sync · webhook parsing"]
  domain["src/domain<br/>pure rules"]
  db["src/db<br/>Drizzle schema · pool · migrate · seed"]
  lib["src/lib<br/>config · auth · format"]
  storage["src/storage<br/>blob"]

  app --> server
  app --> lib
  app --> domain
  server --> domain
  server --> db
  server --> storage
  server --> integ
  integ --> server
  integ --> db
  integ --> domain
  lib --> db
  db -. types only .-> domain
```

| Layer                      | Owns                                                                                                                                                                                                     | Must not                                                       |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `src/domain`               | The status state machine (`workflow.ts`), the vocabulary and Chinese labels (`model.ts`), priority scoring, duplicate similarity and Excel row validation. Pure TypeScript, safe in client components.   | Import the database, Next.js or React.                         |
| `src/server`               | Every write. Services open transactions, check permissions, apply domain transitions, append history, write notifications and enqueue jobs. Read queries live in `queries.ts` and `planning-queries.ts`. | Trust identity from the client; it arrives as a `ServiceUser`. |
| `src/integrations/atomgit` | The GitCode HTTP client, the idempotent sync and the liberal webhook parser.                                                                                                                             | Hold state other than through the tables it reconciles.        |
| `src/app`                  | Routing, rendering, form parsing and redirects. Server actions are thin wrappers around services.                                                                                                        | Contain business rules.                                        |
| `src/db`                   | The Drizzle schema, the lazily created pool, the advisory-locked migration runner and the dev seed.                                                                                                      |                                                                |
| `src/lib`                  | Config getters (`config.ts`), better-auth setup and the session helpers (`lib/auth`), formatting.                                                                                                        |                                                                |
| `src/storage`              | The one place that talks to Vercel Blob, so a move to an S3-compatible store touches one file.                                                                                                           |                                                                |

These rules are a convention: no lint rule enforces them. A few known exceptions:

- Some pages, actions and route handlers query `db` directly for simple reads or writes: the
  sidebar's unread count (`src/app/(app)/shell.tsx`), the notifications page and its
  mark-all-read action, the dev-teams page, the edit page's watcher list, the 立即同步 and
  job-retry actions, and the webhook and cron routes.
- `src/server` and `src/integrations/atomgit` depend on each other.
  `src/server/job-handlers.ts` imports the sync functions, and `sync.ts` calls back into
  `transitionRequirement` for automatic delivery.
- Pages build the domain actor with `toActor()` (`src/lib/auth/session.ts`); actions use
  `actorFor()` (`src/server/actor.ts`). The two functions do the same thing.

## Request lifecycles

### Reading a page

1. `src/proxy.ts` redirects `*.vercel.app` production visits to the canonical domain. It then
   sends visitors without a session cookie to `/login?next=…`. This check is optimistic: it
   doesn't touch the database.
2. The page calls `requireUser()` (or `requireAdmin()`, which 404s for non-admins). That is the
   real check: it loads the session from Postgres plus the user's team memberships, deduped
   per request with React `cache()`.
3. Queries run per request. Nothing is cached with `"use cache"`, because the data changes with
   every decision and people expect to see it straight away. Every page under `src/app/(app)`
   exports `instant = false` (see [ADR 0016](adr/0016-per-request-rendering.md)).

### Changing something

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as Server action
  participant S as Service (src/server)
  participant D as Domain
  participant P as Postgres
  B->>A: form post
  A->>A: requireUser() · parse FormData (zod for requirement fields)
  A->>S: service(user, input)
  S->>P: BEGIN · SELECT … FOR UPDATE
  S->>D: transition(snapshot, action, actor)
  D-->>S: { to, patch, reason } or error
  S->>P: UPDATE … WHERE status = from<br/>INSERT requirement_event, decision, allocation<br/>INSERT notification, job (outbox)
  S->>P: COMMIT
  A->>A: kickJobs() · revalidatePath("/", "layout")
  A-->>B: { ok, message } or redirect
  Note over A: after the response, after() drains up to 10 jobs
```

- Every status change goes through `transitionRequirement()` in `src/server/requirements.ts`.
  It runs the pure `transition()` from `src/domain/workflow.ts` and persists the result in one
  transaction. The rules therefore live in one place, and a rolled-back change leaves no
  history, no notification and no job behind.
- The `WHERE status = from` guard makes two people acting on the same requirement at once
  safe: the second gets "需求状态已被他人更新，请刷新后重试".
- Rule violations the user can fix are thrown as `ServiceError` with a Chinese message.
  `ActionForm` (`src/components/curia/action-form.tsx`) shows the message inline. Any other
  error is logged and shown as "操作失败，请稍后重试".

### Background work

Side effects that talk to other systems (AtomGit calls, emails) never run inside the user's
request. They are written to the `job` outbox in the same transaction as their cause, then
drained in three ways:

- right after the response, by `after()`;
- by AtomGit webhooks, which enqueue a re-read of the issue;
- by the cron tick, which also resumes deferred requirements and reconciles AtomGit.

See [background-jobs.md](design/background-jobs.md) and [atomgit-sync.md](design/atomgit-sync.md).

## Cross-cutting conventions

- **Language.** UI text, labels and `ServiceError` messages are Chinese (`<html lang="zh-CN">`).
  Code, comments, commits and developer docs are English.
- **Time.** Timestamps are `timestamptz`. "Today", used for overdue checks and deferral review
  dates, is the date in Asia/Shanghai (`today()` in `src/server/queries.ts`).
- **Identifiers.** Rows have UUID text keys. Requirements also have an identity `seq` that
  becomes the public code `CUR-0042`, which is what URLs use.
- **Visibility.** Everything is visible to every signed-in user, except other people's drafts
  (including withdrawn drafts).
  Admin pages, `/review` (RAT only) and `/import` (liaisons and admins) return 404 to anyone
  else, so they are never advertised.
- **Rendering.** `cacheComponents` and `partialPrefetching` are on in `next.config.ts`. The
  authenticated pages opt out of instant navigation, and session reads in layouts sit inside
  `<Suspense>`.
- **Fonts.** Inter is bundled, and Chinese text uses system fonts. Nothing loads from Google
  Fonts, which is unreachable from mainland China.

## Environments

| Environment   | Database                                    | AtomGit                        | Notes                                                                              |
| ------------- | ------------------------------------------- | ------------------------------ | ---------------------------------------------------------------------------------- |
| Local dev     | `curia` on a local Postgres                 | Fake server on `:4010`         | `bun run db:seed` creates fake users with roles; see the README                    |
| Unit/DB tests | `curia_test`, reset on every `bun test` run | Fake server started in-process | `scripts/db-reset.ts` refuses any database not named `*_test` or `*_e2e`           |
| e2e           | `curia_e2e`, reset when the server boots    | Fake server on `:4110`         | Playwright drives a production build on `:3100`                                    |
| Preview       | none by design                              | –                              | Migrations never run; previews use their own URL as the auth origin                |
| Production    | Neon (pooled URL; unpooled for migrations)  | atomgit.com                    | Migrations run in `vercel-build`; `*.vercel.app` redirects to the canonical domain |

The code avoids Vercel lock-in so Curia can move to a mainland-China host later. See
[ADR 0014](adr/0014-vercel-now-portable-later.md) and the operations runbook.
