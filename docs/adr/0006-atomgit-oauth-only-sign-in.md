# 0006. AtomGit OAuth through better-auth is the only way in

- Status: Accepted
- Date: 2026-12-12
- Source: c616223, 12c9072

## Context

Every user already has an AtomGit account, and Curia's job is to feed AtomGit, so a separate
password system would only add risk. GitCode's OAuth is documented loosely: PKCE support isn't
mentioned and the scope list is only an example.

## Decision

- Use **better-auth** with its `genericOAuth` plugin and one provider, `atomgit`
  (`src/lib/auth/auth.ts`). Sessions are stored in Postgres.
- Close every other way in or out with `disabledPaths`: email/password sign-up and sign-in,
  password routes, `/update-user`, `/change-email`, `/delete-user`.
- `login` and `atomgitId` are written from the AtomGit profile on every sign-in. They are
  declared `input: true`, which better-auth needs in order to persist them from
  `mapProfileToUser`. That is safe only because the endpoints above are disabled.
- `roles` is `input: false`. Only admins (or the bootstrap in
  [0007](0007-org-gate-fails-closed-admin-bootstrap.md)) change it.
- **PKCE is off** and no scopes are requested. The token exchange sends the client secret in the
  form body. All three were verified against atomgit.com on 2026-12-12.

## Consequences

- No passwords to store, and identity matches AtomGit logins, which the admin pages use to add
  people to teams.
- If a better-auth upgrade adds a new endpoint that writes user fields, it must be added to
  `disabledPaths`.
- Enabling PKCE is untested. Revisit it if AtomGit documents support.
