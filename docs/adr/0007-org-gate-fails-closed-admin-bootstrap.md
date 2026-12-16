# 0007. The org gate fails closed in production; admins are bootstrapped on every sign-in

- Status: Accepted
- Date: 2026-12-12
- Source: f5643a7, 13612b3, 12c9072

## Context

Every signed-in user can read every requirement, so who may sign in is the whole access policy.
At first, the org-membership check was skipped whenever `ATOMGIT_ORG` was empty: one missing
variable away from opening an internal tool to any AtomGit user.

The first deployment also has no admin to grant roles, and the first bootstrap ran only when a
user row was created. Someone who signed in before their login was listed could never become
admin without editing the database.

## Decision

- **Org gate.**
  - With `ATOMGIT_ORG` set, only active members of that org may sign in.
  - With it unset, development allows anyone, but **production refuses every sign-in** unless
    `CURIA_ALLOW_ANY_ATOMGIT_USER=1` is set deliberately.
- **Admin bootstrap.** `CURIA_ADMIN_LOGINS` lists AtomGit logins that get `admin`. A
  `session.create.after` hook applies it on **every** sign-in, as well as on user creation.
  - It only ever adds the role, never removes it.
  - It logs and swallows its own errors, so it can't block a sign-in.
- **Last admin.** The last admin cannot remove their own admin role
  (`src/server/admin.ts`).

## Consequences

- A misconfigured production deployment locks everyone out instead of letting everyone in.
- The production deployment currently runs with the opt-out, by the owner's choice, accepting
  that any AtomGit user can sign in and read everything.
- Removing someone from `CURIA_ADMIN_LOGINS` does not demote them. Use 用户与角色 to do that.
