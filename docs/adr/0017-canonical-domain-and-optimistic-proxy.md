# 0017. One canonical origin, and a proxy that only gates optimistically

- Status: Accepted
- Date: 2026-12-12
- Source: c616223, 4fd3fde, 84028f6, 2fea410

## Context

better-auth trusts a single origin, and an AtomGit OAuth app has a single callback URL.
Production is served at a custom domain but also answers on `*.vercel.app` aliases, so users who
arrived through an alias could not sign in. Previews have their own URLs. The proxy also runs
before every page, so a database lookup there would cost every request.

## Decision

- **Canonical domain.** In production, page requests on any `*.vercel.app` host get a 308 to
  `BETTER_AUTH_URL`, with the same path and query, in one hop (`src/lib/canonical-host.ts`). The
  `/` → `/requirements` redirect also happens in the proxy, not in `next.config`, to avoid a
  second hop.
- **API routes are outside the matcher**, so cron, webhooks and OAuth callbacks are never
  redirected.
- **Auth origin.** `siteUrl()` uses `VERCEL_URL` on previews and `BETTER_AUTH_URL` in
  production, so each deployment trusts its own origin.
- **The proxy's auth check is optimistic.** Without a session cookie it redirects to
  `/login?next=…`, and it does no database lookup. `requireUser()` in every page and action is
  the real check.

## Consequences

- Sign-in works from any entry URL, and links in email and AtomGit point at the canonical
  domain.
- Code must never rely on the proxy for authorisation.
