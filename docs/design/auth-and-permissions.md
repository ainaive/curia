# Authentication and permissions

## Sign-in

The only way into Curia is AtomGit OAuth, through better-auth's `genericOAuth` plugin
(`src/lib/auth/auth.ts`).

```mermaid
sequenceDiagram
  participant B as Browser
  participant C as Curia
  participant A as AtomGit
  B->>C: 使用 AtomGit 账号登录 (server action signInWithAtomgit)
  C-->>B: redirect to {ATOMGIT_WEB_URL}/oauth/authorize
  B->>A: authorize
  A-->>B: redirect to /api/auth/callback/atomgit?code=…
  B->>C: callback
  C->>A: POST /oauth/token (client secret in the form body)
  C->>A: GET /user
  opt ATOMGIT_ORG set
    C->>A: GET /user/memberships/orgs/{org}
  end
  C->>C: create or update user · session hook applies CURIA_ADMIN_LOGINS
  C-->>B: session cookie, redirect to ?next= (same-origin paths only)
```

- **Provider settings.** No scopes are requested; on atomgit.com, `GET /user` works without
  any. PKCE is off, because GitCode documents no support for it (sign-in is verified to work
  that way). `overrideUserInfo` refreshes the name and avatar on every sign-in.
- **The org gate** is in `getUserInfo`:
  - With `ATOMGIT_ORG` set, the user must be an active member of that org.
  - With it unset, development lets anyone in, but production refuses every sign-in unless
    `CURIA_ALLOW_ANY_ATOMGIT_USER=1`. A missing variable therefore can't open an internal tool
    to the whole internet ([ADR 0007](../adr/0007-org-gate-fails-closed-admin-bootstrap.md)).
  - The current production deployment runs with the opt-out, by the owner's choice.
- **When the gate refuses.** `getUserInfo` returns null, and the user lands on
  `/login?error=unable_to_get_user_info`, which says "登录失败：无法读取 AtomGit 账号信息，或你的账号不在组织内。"
- **Hidden emails.** AtomGit users who hide their email get a placeholder,
  `atomgit-<id>@users.noreply.curia`. Email delivery skips these addresses.
- **Sessions** are stored in Postgres. They last 14 days and are refreshed once a day.

### Locked-down endpoints

Two user fields, `login` and `atomgitId`, are declared with `input: true`, because better-auth
drops `input: false` values coming from `mapProfileToUser`. That is safe only because
`disabledPaths` closes every endpoint through which a user could set fields directly:

- the email/password routes: sign-up, sign-in, change and set password, request and reset a
  password;
- `/update-user`, `/change-email` and `/delete-user`.

`roles` stays `input: false`; it is server-owned.

### Bootstrap admins

`CURIA_ADMIN_LOGINS` is a comma-separated list of AtomGit logins, compared lower-case. It is
applied in two places:

- the `user.create.before` hook gives matching new users `roles = ["admin"]`;
- the `session.create.after` hook appends `admin` on **every** sign-in when it is missing.

So a login added to the list after that person's first sign-in still becomes an admin. The hook
never removes the role, and it logs and swallows its own errors, so it can never block a
sign-in.

### Development

There is no sign-in bypass in the app. In development and e2e, sign-in goes through the fake
AtomGit's OAuth screen (`scripts/fake-atomgit.ts`), which lists the seeded users. `outsider` is
not in the org, so it is refused whenever an org is configured.

## Roles

| Role                    | Stored as                          | Granted by                                                                        |
| ----------------------- | ---------------------------------- | --------------------------------------------------------------------------------- |
| Signed-in user (提交人) | a `user` row                       | Signing in                                                                        |
| Team member             | a `team_member` row                | An admin, on 团队与接口人 (by AtomGit login; the person must have signed in once) |
| 接口人 (liaison)        | `team_member.is_liaison`, per team | An admin, on 团队与接口人                                                         |
| RAT 成员                | `user.roles` contains `rat`        | An admin, on 用户与角色                                                           |
| RAT 主持人              | `user.roles` contains `rat_chair`  | An admin, on 用户与角色                                                           |
| 管理员                  | `user.roles` contains `admin`      | An admin, on 用户与角色, or `CURIA_ADMIN_LOGINS`                                  |

- RAT 成员 and RAT 主持人 have the same powers. The chair also receives appeal notifications.
- The last admin cannot remove their own admin role.
- An admin without a RAT role cannot record decisions or open 待评审.

## Where permissions are checked

1. **`src/proxy.ts`**: an optimistic check, with no database access. Visitors without a session
   cookie are redirected to `/login?next=…`. API routes are excluded from the matcher.
2. **Pages and server actions**: `requireUser()` loads the session from Postgres; `requireAdmin()`
   404s for non-admins. Layouts don't protect server actions, so **every action calls the guard
   itself** and takes the user from the session, never from form input. A few pages also 404
   for users without the right role: `/review` for non-RAT users, `/import` for users who are
   neither liaisons nor admins.
3. **The domain**: `can()` and `canEditContent()` in `src/domain/workflow.ts` decide who may
   perform each transition and edit content
   ([requirement-workflow.md](requirement-workflow.md#transitions)).
4. **Services**:
   - `assertTeamAllowed` lets RAT and admins file for any team, and everyone else only for
     their own teams.
   - `assertAdmin` and `assertPlanner` (RAT or admin) guard admin and release changes.
   - Imports are limited to the importer's liaison teams (all teams for admins), and each
     import job to its creator or an admin.
   - `assertVisible` / `loadVisible` in `src/server/requirements.ts` answer 需求不存在 when
     anyone but the author edits, comments on, +1s, watches or attaches to a requirement that
     was never submitted. Such a requirement can't be the original of a duplicate either.
5. **Read queries**: everyone sees everything except other people's requirements that were
   never submitted: drafts, and drafts their author withdrew. The `visibility()` filter in
   `src/server/queries.ts` keys on `submitted_at`, which every submission sets. The detail
   page, its related and duplicate-of links, and the attachment route (`getAttachment()`)
   apply the same rule.

## Permission matrix

| Capability                                     | Submitter                                            | Liaison (own team)     | RAT / chair                           | Admin                  |
| ---------------------------------------------- | ---------------------------------------------------- | ---------------------- | ------------------------------------- | ---------------------- |
| Read requirements (not others' unsubmitted)    | ✓                                                    | ✓                      | ✓                                     | ✓                      |
| Submit for own teams                           | ✓                                                    | ✓ (skips confirmation) | ✓                                     | ✓                      |
| Submit for any team, with 代谁提交             |                                                      |                        | ✓ (skips confirmation)                | ✓ (skips confirmation) |
| Edit content                                   | own, while draft / submitted / returned / needs_info |                        | ✓ (not draft / withdrawn / duplicate) | ✓ (same)               |
| Withdraw, appeal (once)                        | own                                                  |                        |                                       |                        |
| Confirm / return                               |                                                      | ✓                      |                                       | ✓ (any team)           |
| Supplement (待澄清)                            | own                                                  | ✓                      |                                       |                        |
| Record a decision, open 待评审                 |                                                      |                        | ✓                                     |                        |
| Resume a deferral                              |                                                      |                        | ✓                                     |                        |
| Schedule, reschedule, unschedule, 立即同步     |                                                      |                        | ✓                                     | ✓                      |
| Create or edit releases                        |                                                      |                        | ✓                                     | ✓                      |
| Excel import                                   |                                                      | ✓                      |                                       | ✓ (any team)           |
| Reopen a delivered requirement                 |                                                      |                        |                                       | ✓                      |
| 管理 pages (teams, dev teams, roles, settings) |                                                      |                        |                                       | ✓                      |
| +1, watch, comment (not others' unsubmitted)   | ✓                                                    | ✓                      | ✓                                     | ✓                      |
