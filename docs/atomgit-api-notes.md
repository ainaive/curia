# AtomGit (GitCode) API notes

AtomGit is GitCode, so Curia talks to the **GitCode REST API v5**
(`https://api.gitcode.com/api/v5`, docs at <https://docs.gitcode.com/en/docs/apis/>).
Every URL is configurable (`ATOMGIT_WEB_URL`, `ATOMGIT_API_URL`) so the same
code can point at an atomgit.com host or the local fake server.

This file records what the docs say, what Curia assumes where they're silent,
and what `bun run atomgit:spike` checks against the real API. **Update the
"Verified" column after running the spike with a real token.**

## What Curia uses

| Purpose              | Endpoint                                                                                                                | Docs                                                                    | Verified                               |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | -------------------------------------- |
| OAuth authorize      | `GET {web}/oauth/authorize?client_id&redirect_uri&response_type=code&scope&state`                                       | documented                                                              | ✅ atomgit.com, 2026-12-12             |
| OAuth token          | `POST {web}/oauth/token` (`grant_type`, `code`, `client_id`, `client_secret`, `redirect_uri`)                           | documented with query params; Curia sends them form-encoded in the body | ✅ form body accepted (atomgit.com)    |
| Current user         | `GET /user` (Bearer) → `id` (string), `login`, `name`, `email`, `avatar_url`                                            | documented                                                              | ✅ via OAuth token, no scope requested |
| Org membership gate  | `GET /user/memberships/orgs/{org}` → `role`, `active`                                                                   | documented                                                              | not used (no org gate in production)   |
| Create issue         | `POST /repos/{owner}/issues` with `repo` **in the form body**; `title`, `body`, `labels` (comma-separated), `milestone` | documented                                                              | spike `--write`                        |
| Update / close issue | `PATCH /repos/{owner}/issues/{number}` with `repo` in body; `state=close/reopen`; `title` marked required               | documented                                                              | spike `--write`                        |
| Get / list issues    | `GET /repos/{owner}/{repo}/issues[/{number}]`; filters `labels`, `state`, `updated_after`                               | documented                                                              | spike                                  |
| Comment              | `POST /repos/{owner}/{repo}/issues/{number}/comments`                                                                   | documented                                                              | spike `--write`                        |
| Milestones           | `GET/POST /repos/{owner}/{repo}/milestones`, `PATCH …/milestones/{number}` (`title`, `due_on` required)                 | documented, **repo-scoped**                                             | spike `--write`                        |
| Webhooks             | `GET/POST /repos/{owner}/{repo}/hooks` (`url`, `password`, `issues_events`)                                             | documented, **repo-scoped**                                             | spike (list)                           |

Rate limit: 400 requests/min, 4000/hour (documented default). Curia's sync is
far below that; a 429 simply fails the job, which the outbox retries with
backoff.

## Design decisions forced by the API

- **No sub-issues.** Each dev team gets its own issue in its own repo,
  labelled `curia` + `CUR-xxxx`. An optional parent issue in
  `ATOMGIT_PARENT_REPO` lists the children as a checklist.
- **Idempotency via a body marker.** Issues are re-found with
  `labels=CUR-xxxx` plus a hidden `<!-- curia:allocation:<id> -->` marker, so a
  retried job never creates a duplicate even if it crashed before saving the
  issue number.
- **Repo-scoped milestones.** A Curia release (e.g. `v3.8`) maps to one
  milestone per repo (`release_milestone` table); an existing milestone with
  the same title is adopted rather than duplicated.
- **Webhooks are hints.** The payload and signature are not documented, so
  the webhook route only extracts `repo` + issue number (GitCode/Gitee/GitLab
  shapes) and re-reads the issue through the API. The shared secret is
  accepted from `?secret=`, an `X-GitCode-Token`/`X-Gitee-Token` header, or
  the body `password` field.
- **Reconcile cron.** `/api/cron/tick` re-reads Curia issues per repo with
  `updated_after` (watermark in `sync_state`), so missed webhooks only delay
  status, never lose it.
- **"Released" lives in Curia.** There are no milestone webhook events; an
  admin marks a release 已发布 in Curia, which also closes the milestones.

## Verified in production (2026-12-12)

Curia runs against **atomgit.com** (`ATOMGIT_WEB_URL=https://atomgit.com`,
`ATOMGIT_API_URL=https://api.atomgit.com/api/v5`), a separate host from
gitcode.com with its own OAuth apps and tokens. A real sign-in succeeded:
the token exchange accepts `client_secret` in a form body, PKCE disabled is
fine, and `GET /user` works with a token obtained without requesting any
scope. Production has no org gate (`CURIA_ALLOW_ANY_ATOMGIT_USER=1`), by the
owner's choice.

## Open questions for the spike

1. ~~Does `/oauth/token` accept `client_secret` in a form body (better-auth's
   default "post" auth)? If not, add a custom `getToken` in `src/lib/auth/auth.ts`.~~ Yes (atomgit.com).
2. Does GitCode accept or ignore PKCE parameters? Curia currently disables PKCE,
   and sign-in works that way on atomgit.com; enabling PKCE is untested.
3. Are labels auto-created when passed to issue creation, or must they exist?
4. Does the issue `milestone` field take the milestone `number` or an internal id?
5. Webhook payload shape and what `encryption_type: 1` ("Signature Key") signs.
6. Which OAuth scopes are needed for `GET /user` + org membership (docs show
   only an example scope string)? `GET /user` needs none on atomgit.com;
   org membership is unused while there is no org gate.
7. ~~Are `api.atomgit.com` / `atomgit.com` hosts equivalent to `api.gitcode.com`?~~
   No: separate sites with their own OAuth apps and tokens. Curia uses atomgit.com.

## Running the spike

```bash
ATOMGIT_BOT_TOKEN=<PAT> ATOMGIT_ORG=<org> SPIKE_REPO=<owner/test-repo> \
  bun run atomgit:spike           # read-only checks
ATOMGIT_BOT_TOKEN=<PAT> SPIKE_REPO=<owner/test-repo> \
  bun run atomgit:spike --write   # also creates + closes a test issue and milestone
```

For webhook payloads: register a hook on the test repo pointing at a request
bin (or a Vercel preview's `/api/webhooks/atomgit?secret=…`), close an issue,
and paste the received payload here; the latest deliveries are also shown on
Curia's 系统设置 page.
