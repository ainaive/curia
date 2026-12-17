# Development guide

How to run Curia locally, how the tests are built, and recipes for the most common changes. Read
[architecture.md](architecture.md) first for the map, and [AGENTS.md](../AGENTS.md) for the rules
that every change must follow.

## Setup

You need Bun ≥ 1.4, Node ≥ 24 and a Postgres ≥ 16 server. No AtomGit account is needed.

```bash
bun install
cp .env.example .env.local     # then set the fake-AtomGit values it shows (URLs, OAuth, bot token, webhook secret)
createdb curia                 # dev
createdb curia_test            # bun test (reset on every run)
createdb curia_e2e             # Playwright (reset on every server boot)
bun run db:migrate
bun run db:seed                # teams, dev teams, releases and fake users with roles
bun run fake-atomgit           # terminal 1: http://localhost:4010
bun run dev                    # terminal 2: http://localhost:3000
```

The fake server's sign-in page lists the seeded users:

| Login          | Name   | Role                                                  |
| -------------- | ------ | ----------------------------------------------------- |
| `wanglei`      | 王磊   | submitter, 支付中台                                   |
| `chenjing`     | 陈静   | liaison (接口人), 支付中台                            |
| `linxiaowen`   | 林晓雯 | RAT member                                            |
| `zhoumingyuan` | 周明远 | RAT chair                                             |
| `admin`        | 管理员 | admin                                                 |
| `outsider`     | –      | not in the org; refused whenever `ATOMGIT_ORG` is set |

The fake AtomGit keeps everything in memory, so restarting it empties its issues. It also has
test-only endpoints, useful by hand too:

- `POST /__fake/reset` empties it;
- `GET /__fake/state` dumps it;
- `POST /__fake/issues/<owner>/<repo>/<n>/state` with `{"state":"closed"}` closes an issue and
  fires its webhooks.

## The verify gate

```bash
bun run verify   # lint → format:check → typecheck → test → build
```

It must pass before anything lands on `main`, and CI runs the same steps. Two of them catch
people out:

- **`typecheck`** runs `next typegen` first. `PageProps<"/route">`, `LayoutProps` and
  `RouteContext<"/api/…">` are generated globals.
- **`format:check`** covers Markdown too. Run `bun run format` after editing docs. `AGENTS.md`
  is excluded, because `next dev` rewrites part of it.

## Tests

| Kind         | Command            | Lives in                                       | Talks to                                                                            |
| ------------ | ------------------ | ---------------------------------------------- | ----------------------------------------------------------------------------------- |
| Pure         | `bun run test`     | `src/domain/*.test.ts`, `src/lib/**/*.test.ts` | Nothing                                                                             |
| Service / DB | `bun run test`     | `src/server/*.test.ts`                         | `curia_test`. `test/preload.ts` resets and migrates it once per run (`bunfig.toml`) |
| AtomGit sync | `bun run test`     | `src/integrations/atomgit/*.test.ts`           | `curia_test` plus the fake AtomGit started in-process on a random port              |
| End to end   | `bun run test:e2e` | `e2e/*.spec.ts`                                | A production build on `:3100`, `curia_e2e`, and the fake on `:4110`                 |

**Pure tests** build actors and snapshots inline. See `src/domain/workflow.test.ts`:

```ts
const liaison: Actor = { kind: "user", id: "u-lia", roles: [], liaisonTeamIds: ["t-pay"] };
expect(to(transition(req("submitted"), { type: "confirm" }, liaison))).toBe("pending_review");
```

**Service tests** call services directly. `resetData()` truncates every table, and `seedWorld()`
creates two requesting teams, two dev teams, releases v3.8 and v3.9, and one `ServiceUser` per
role. See `src/server/requirements.test.ts`:

```ts
beforeEach(async () => {
  await resetData();
  w = await seedWorld();
});

test("…", async () => {
  const { id } = await createRequirement(w.submitter, requirementInput(w.pay), { submit: true });
  await transitionRequirement(actorFor(w.liaison), id, { type: "confirm" });
  // assert by reading tables through `db`
});
```

A few rules for service tests:

- Import fixtures by relative path (`../../test/fixtures`). `@/*` resolves to `src/`.
- There is no Next request context, so `after()` and `kickJobs()` aren't available. Call
  `drainJobs()` yourself if a test needs jobs to run.
- Inject side effects you don't want, as `clearDemoData(user, deleteFiles)` does for Blob
  deletes.

**Sync tests** set `process.env.ATOMGIT_*` in `beforeAll` (the config uses getters), reset the
fake with `POST /__fake/reset` before each test, and assert on `GET /__fake/state`.

**End-to-end tests:**

- Run `bun run build` first: `scripts/e2e-server.sh` resets, migrates and seeds `curia_e2e`,
  then runs `next start`.
- Locally, Playwright **reuses** servers already listening on `:3100` and `:4110`. Stop stale
  ones, or you test an old build.
- Specs run serially against one shared database. A spec that creates data the others would see
  must clean it up (the privileged-filing spec withdraws its requirement and clears the demo
  data).
- `e2e/helpers.ts` has `signIn(browser, login)`, `closeIssue()` and `fakeState()`.

`scripts/db-reset.ts` refuses any database whose name doesn't end in `_test` or `_e2e`, so tests
can never wipe `curia`.

## Conventions

- **Layers.** Domain rules go in `src/domain`, with no database or Next imports. Writes,
  transactions and permission checks go in `src/server`. Pages and actions in `src/app` stay
  thin. See the [architecture](architecture.md#code-layers).
- **Server actions** follow one shape:
  1. `"use server"`, then `requireUser()` or `requireAdmin()`.
  2. Parse `FormData`: zod for requirement fields (`src/server/schemas.ts`), a `str()` helper
     for the rest.
  3. Call the service, catching `ServiceError` and returning its message.
  4. `kickJobs()` if jobs may have been enqueued.
  5. `revalidatePath("/", "layout")`.
  6. Return `{ ok, message }`, or `redirect()` after the `try`.

  Bind them with `ActionForm` (`src/components/curia/action-form.tsx`), which shows errors inline
  and toasts success messages.

- **Keep typed values when an action fails.** React 19 resets the native fields of a
  `<form action={fn}>` as soon as the action starts, so a validation error would leave the form
  empty. `ActionForm` and the other forms the user types into therefore keep the server action
  bound as `action={formAction}` (the fallback before hydration and without JavaScript) and also
  pass `onSubmit` from `useFormAction` (`src/components/curia/use-form-action.ts`), which takes
  over once hydrated and uses a transition to opt out of that reset. Pass both bindings: with
  only `onSubmit`, a pre-hydration submit falls back to a GET that puts the fields in the URL.
  Clear fields on success explicitly (`ActionForm` does this with `resetOnSuccess`).

- **Errors** a user can fix are thrown as `ServiceError` with a Chinese message. Anything else
  is logged and shown as "操作失败，请稍后重试".
- **Language.** UI strings and error messages are Chinese; labels for domain values live in
  `src/domain/model.ts` (`STATUS_LABEL`, …). Code, comments and commits are English.
- **Comments.** Files start with a block comment saying what they are for and why. Exported
  functions get a one-line `/** */`, and inline comments explain non-obvious choices.
- **Formatting.** Prettier with `printWidth: 100` and the Tailwind plugin. ESLint uses
  `eslint-config-next`. The only path alias is `@/*` → `src/*`.
- **Commits.** Conventional Commits (`feat(scope):`, `fix(scope):`, `docs:`, `test(e2e):`, …), with
  a body that explains why.

## Recipes

### Add or change a workflow transition

1. In `src/domain/workflow.ts`, add the action to the `Action` union, its source statuses to
   `FROM`, the permission to `can()`, the payload rules to `transition()`, and the label to
   `ACTION_LABEL`. Add a new status to `STATUSES` and `STATUS_LABEL` in `model.ts`, and to
   `CLOSED_STATUSES` if it ends the lifecycle. No migration is needed: statuses are `text`.
2. In `src/server/requirements.ts`, add any side effects to `applyTransition()` (allocations,
   jobs), the history data to `eventData()`, and the recipients to `notifyTransition()`.
3. Map the form to the action in `actionFromForm()` (`src/app/(app)/requirements/actions.ts`),
   and add the dialog to `action-panel.tsx`.
4. Test it in `workflow.test.ts` and `requirements.test.ts`. Update
   [requirement-workflow.md](design/requirement-workflow.md) and the manual.

### Add a background job

1. Write an idempotent handler. It can run twice, or crash halfway and run again.
2. Register it in `src/server/job-handlers.ts` with `registerJobHandler(kind, …)`.
3. Enqueue it with `enqueueJob(tx, kind, payload, dedupeKey)` **inside the transaction** of the
   change that causes it. Use a dedupe key when repeated requests should collapse into one.
4. Make sure the action that commits the change calls `kickJobs()`.
5. Add it to the table in [background-jobs.md](design/background-jobs.md).

### Change the schema

1. Edit `src/db/schema.ts`. Use `text` typed with a union for enum-like columns, and
   `timestamptz` for timestamps.
2. Run `bun run db:generate` and commit the generated file in `drizzle/`.
3. Run `bun run db:migrate` locally. `bun test` migrates `curia_test` by itself.
4. Make the migration safe for the old code that is still serving
   ([operations.md](operations.md#migrations)).
5. Update [data-model.md](design/data-model.md).

### Add a page

1. Create it under `src/app/(app)/…`. Export `instant = false` (see
   [ADR 0016](adr/0016-per-request-rendering.md)) and call `requireUser()` or `requireAdmin()`
   first. `notFound()` for users who shouldn't know it exists.
2. Use `PageHeader`, `PageBody` and `PageTitle` from `src/components/curia/page-header.tsx`.
3. If it belongs in the sidebar, add it to `sectionsFor()` in `src/app/(app)/shell.tsx`, and add
   its icon to `ICONS` in `sidebar-nav.tsx`.
4. Read `node_modules/next/dist/docs/` for any Next API you haven't used in this version.

### Add a notification

Call `notify(tx, userIds, { kind, title, body, requirementId }, { exclude: actorId })` inside the
transaction. It writes the in-app row and, when email is configured, the email job. Add the
event to the notification table in [requirement-workflow.md](design/requirement-workflow.md).

### Add an environment variable

Read it through a getter in `src/lib/config.ts`, so tests can change it at runtime. Document it
in `.env.example` and in the table in [operations.md](operations.md#environment-variables).

### Update the manual

The Chinese manual in `docs/manual/` is served at `/help`. Update it in the same change as the UI.

- Quote labels exactly as they appear in the code.
- Link chapters with relative links such as `./submit.md#谁可以编辑`; the app rewrites them to
  `/help/...`. Keep headings plain text.
- A new chapter needs an entry in `MANUAL_CHAPTERS` (`src/lib/manual/chapters.ts`) and an import
  in `src/app/(app)/help/content.ts`.
- Point a page's help icon at its chapter with `<PageHeader help="submit" />`, or with a heading
  anchor: `help="admin#系统设置"`.
- `bun run test` fails on a missing chapter file, a wrong title, or a broken link, anchor or
  `help` target.
