# 0016. Render authenticated pages per request under Cache Components

- Status: Accepted
- Date: 2026-12-12
- Source: c616223, 237a819

## Context

`next.config.ts` turns on `cacheComponents` and `partialPrefetching`. Cache Components validates
every route for instant navigation, which needs a prerenderable shell. Every page under
`src/app/(app)` reads the session and shows per-user data that changes with every decision.

## Decision

- The `(app)` layout **and every page under it** export `instant = false`, the documented
  opt-out for authenticated routes. Child segments are validated separately, so each page needs
  it.
- Session-dependent UI in layouts, such as the sidebar's navigation and user panel, sits inside
  `<Suspense>`.
- No `"use cache"` anywhere: queries run per request. After a mutation, actions call
  `revalidatePath("/", "layout")`.
- Session and current-user lookups are deduped within one request with React `cache()`.

## Consequences

- Users always see current data, at the cost of a server round-trip per navigation.
- A new page under `(app)` must export `instant = false`. Otherwise Next's instant-navigation
  validation reports the session read as blocking the navigation.
- Caching shared, rarely changing data (the team list, for example) is possible later, with
  explicit tags and invalidation.
