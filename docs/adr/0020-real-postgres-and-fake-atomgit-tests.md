# 0020. Tests run against real Postgres and a fake AtomGit, not mocks

- Status: Accepted
- Date: 2026-12-12
- Source: 73f8578, c616223, 5280ad5, 88a67ed

## Context

Most of Curia's risk is in SQL (locks, optimistic checks, recounts) and in AtomGit round trips
(idempotency, markers, milestones). Mocks would test neither. No real AtomGit credentials were
available while building, and CI must not need them.

## Decision

- **Unit and DB tests** (`bun test src`). `test/preload.ts` points `DATABASE_URL` at a scratch
  `curia_test` database, resets it and migrates it once per run. `test/fixtures.ts` gives
  `resetData()` and `seedWorld()` for each test. Services are called directly with a
  `ServiceUser`.
- **A safety rail.** `scripts/db-reset.ts` refuses any database whose name doesn't end in
  `_test` or `_e2e`.
- **A fake AtomGit.** `scripts/fake-atomgit.ts` is an in-memory stand-in for the slice of the
  API Curia uses: OAuth with a user picker, `/user`, org membership, issues, comments,
  milestones and hooks. It also has test-only endpoints to reset it, inspect it, and close
  issues while firing webhooks. Sync tests start it in-process. Local dev runs it on `:4010`.
- **e2e.** Playwright drives a production build (`next start` on `:3100`) against a fresh
  `curia_e2e` database and the fake on `:4110`. It walks the full loop, Excel import, privileged
  filing and demo data.
- **A spike instead.** `bun run atomgit:spike` checks the client against the real API with a
  bot token, read-only unless `--write` is passed. The results go into
  `docs/atomgit-api-notes.md`.
- **CI** runs lint, format, typecheck, tests and build, plus the e2e job, against Postgres 17
  service containers.

## Consequences

- Tests need a running Postgres with `curia_test` (and `curia_e2e` for Playwright) created.
- The fake encodes assumptions about undocumented behaviour. When the spike or production
  proves an assumption wrong, fix the fake and the notes together.
