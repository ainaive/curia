# Operations runbook

How to deploy, configure, watch and fix Curia. The in-app admin manual (`/help/admin`, Chinese)
covers the admin pages. This document covers everything outside the app.

## Environments

| Environment | URL                                      | Database         | AtomGit                      | Migrations                   |
| ----------- | ---------------------------------------- | ---------------- | ---------------------------- | ---------------------------- |
| Local       | `http://localhost:3000`                  | local `curia`    | fake, `bun run fake-atomgit` | `bun run db:migrate` by hand |
| Preview     | each deployment's `*.vercel.app` URL     | none by design   | –                            | never                        |
| Production  | the canonical domain (`BETTER_AUTH_URL`) | Neon (Singapore) | atomgit.com                  | every production build       |

Production page visits on any `*.vercel.app` alias are redirected (308) to the canonical domain.
API routes are not redirected, so cron, webhooks and OAuth callbacks work on either host.

## Environment variables

[`.env.example`](../.env.example) is the annotated template. Production values are set in the
Vercel project for the Production environment only. A change takes effect on the next deployment,
so redeploy after editing one.

| Variable                        | Required                     | What it does                                                                                                                        |
| ------------------------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                  | yes                          | Postgres connection. Production: Neon's **pooled** URL                                                                              |
| `DATABASE_URL_UNPOOLED`         | production                   | Injected by the Neon integration. Migrations prefer it, because the advisory lock needs a session-mode connection                   |
| `BETTER_AUTH_SECRET`            | yes                          | Session signing secret (`openssl rand -base64 32`). The build needs one too                                                         |
| `BETTER_AUTH_URL`               | production                   | The canonical origin. better-auth trusts only this origin, and the canonical redirect targets it. Previews use `VERCEL_URL` instead |
| `ATOMGIT_WEB_URL`               | yes                          | OAuth host: `https://atomgit.com` in production, `http://localhost:4010` with the fake. Defaults to `https://gitcode.com`           |
| `ATOMGIT_API_URL`               | yes                          | API base: `https://api.atomgit.com/api/v5` in production. Defaults to `https://api.gitcode.com/api/v5`                              |
| `ATOMGIT_CLIENT_ID` / `_SECRET` | yes                          | The OAuth app                                                                                                                       |
| `ATOMGIT_ORG`                   | production, unless opted out | Only active members of this org may sign in. Empty in production means every sign-in is refused                                     |
| `CURIA_ALLOW_ANY_ATOMGIT_USER`  | no                           | `1` lets any AtomGit user into a production deployment that has no org. Everyone who signs in can read everything                   |
| `CURIA_ADMIN_LOGINS`            | recommended                  | Comma-separated AtomGit logins granted `admin` on every sign-in (never removed)                                                     |
| `ATOMGIT_BOT_TOKEN`             | for sync                     | A personal access token for the bot account. Without it, sync jobs fail and retry, and the cron skips reconcile                     |
| `ATOMGIT_PARENT_REPO`           | no                           | `owner/repo` that gets one summary issue per scheduled requirement                                                                  |
| `ATOMGIT_WEBHOOK_SECRET`        | for webhooks                 | The hook password. Without it, every webhook gets a 401 and registration refuses to run                                             |
| `CRON_SECRET`                   | yes                          | Vercel Cron sends `Authorization: Bearer $CRON_SECRET`. Without it, the tick always returns 401                                     |
| `BLOB_READ_WRITE_TOKEN`         | no                           | Injected when a Blob store is linked. Without it, attachments are disabled                                                          |
| `RESEND_API_KEY`                | no                           | Without it, notifications are in-app only                                                                                           |
| `CURIA_EMAIL_FROM`              | with Resend                  | Sender, e.g. `Curia <noreply@your-domain>`                                                                                          |
| `NEXT_OUTPUT`                   | no                           | `standalone` for a Docker/K8s build                                                                                                 |

Vercel also injects `VERCEL_ENV`, `VERCEL_URL` and `VERCEL_PROJECT_PRODUCTION_URL`. They decide
`siteUrl()`, whether migrations run, and whether the canonical redirect applies.

## First deployment (Vercel + Neon + Blob)

1. **Project.** Import the repo into Vercel. It detects Bun from `bun.lock`, and `vercel.json`
   pins functions to `sin1` and schedules the cron. The `vercel-build` script runs migrations
   (production only), then `next build`.
2. **Database.** Add the Neon integration in AWS `ap-southeast-1` (Singapore), connected to
   **Production**, not Preview. It injects `DATABASE_URL` and `DATABASE_URL_UNPOOLED`.
3. **Files.** Create a private Blob store in the same region and link it, which injects
   `BLOB_READ_WRITE_TOKEN`.
4. **Secrets.** Set `BETTER_AUTH_SECRET`, `CRON_SECRET` and `ATOMGIT_WEBHOOK_SECRET` to fresh
   random values, plus `BETTER_AUTH_URL` and the AtomGit variables below.
5. **Domain.** Add the custom domain to the project. With Cloudflare, use a DNS-only (grey cloud)
   record so Vercel can issue the certificate.
6. **Deploy.** Push to `main`. Then sign in with a login listed in `CURIA_ADMIN_LOGINS`, and
   follow the in-app admin manual's first-time checklist to set up teams, dev teams, roles and
   releases.

### Production reference data

After migration, use `bun run db:seed:reference` only if you want the spreadsheet's 22
communities, aliases and the 底座 and 未分类 product lines. Run it from the reviewed release
with the target database configured. The command prefers `DATABASE_URL_UNPOOLED` over
`DATABASE_URL`, including values loaded from local environment files. The script refuses to run
unless `CURIA_SEED_CONFIRM` names the database in that connection string, so a variable that
points at the wrong database cannot seed it by accident:

```bash
CURIA_SEED_CONFIRM=<database name> bun run db:seed:reference
```

The refusal message names the database it was pointed at, so the value to confirm can be
copied from it. Nothing is written when the check fails.
It runs in one transaction, keeps existing assignments and reports name or alias collisions
by rolling back the entire seed. Resolve the named conflict in 社区与接口人 before retrying.

**Never run `db:seed` against production**. It creates fake OAuth accounts with roles,
sample communities, development teams and releases. For a temporary demo use 管理 → 系统设置
→ 生成演示数据 and clear it afterwards.

## AtomGit setup

1. **OAuth app** on the AtomGit host you use (atomgit.com and gitcode.com are separate sites,
   with separate apps and tokens). Set the redirect URI to
   `https://<your-domain>/api/auth/callback/atomgit`, then copy the client id and secret into
   `ATOMGIT_CLIENT_ID` and `ATOMGIT_CLIENT_SECRET`.
2. **Who may sign in.** Set `ATOMGIT_ORG`, or deliberately set `CURIA_ALLOW_ANY_ATOMGIT_USER=1`.
3. **Bot account.** Create a personal access token with issue, milestone and webhook rights on
   every dev-team repo, and on the parent repo if you use one. Set it as `ATOMGIT_BOT_TOKEN`.
4. **Parent repo (optional).** Set `ATOMGIT_PARENT_REPO=owner/repo`.
5. **Webhooks.** With `ATOMGIT_WEBHOOK_SECRET` set and the dev teams configured, click
   为开发团队仓库注册 Webhook on 管理 → 系统设置. It registers
   `https://<your-domain>/api/webhooks/atomgit` on every repo that doesn't have it yet. Run it
   again after adding a dev team.
6. **Check the API.** Run `bun run atomgit:spike` with the bot token and a test repo, and record
   the results in [atomgit-api-notes.md](atomgit-api-notes.md). Issue, milestone and webhook
   behaviour is not fully documented upstream.

## Cron

`vercel.json` calls `/api/cron/tick` daily at 01:00 UTC (09:00 Beijing), which every Vercel plan
allows. The tick:

1. returns due 暂缓 requirements to 待评审;
2. reconciles AtomGit issue states and re-queues missing issues;
3. drains up to 50 jobs.

Between ticks, jobs also run right after each user action, and webhooks refresh issues as they
change. A job that fails then waits for its backoff and the next drain, which with a daily cron
can be the next day. For faster retries:

- on Vercel Pro, raise the schedule to every 10–15 minutes; or
- point any external scheduler at the same URL:

  ```bash
  curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://<your-domain>/api/cron/tick
  ```

You can trigger a tick by hand the same way. It responds with
`{ resumed, reconciled, requeueError, jobs }`.

## Migrations

- Change `src/db/schema.ts`, run `bun run db:generate`, and commit the new file in `drizzle/`.
  Never edit generated SQL by hand.
- Production builds run `bun run db:migrate`. It takes an advisory lock, so overlapping deploys
  wait their turn, and a failure fails the deploy.
- Old code keeps serving while the new build runs, so make each migration backwards compatible.
  To rename, add the new column, backfill it, switch the code over, and drop the old column
  later.
- For 0006 use the repository migration runner. It installs the PostgreSQL default function
  before applying generated SQL. See [ADR 0025](adr/0025-community-rollout.md) for upgrade
  and rollback behavior. A scratch database that ran the discarded pre-merge 0006 rename
  must be recreated from 0005 or earlier before testing this version.
- Previews never migrate. A preview that needs data needs its own Neon branch and
  `DATABASE_URL`.

## Monitoring

| Where                            | What it shows                                                                                                                                         |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| 管理 → 系统设置 · AtomGit 连接   | Which variables are configured. Note: 登录组织 warns "生产环境将拒绝所有登录" even when the opt-out is set                                            |
| 管理 → 系统设置 · 同步任务       | Job counts by status, and up to 20 pending or failed jobs with their attempts and last error. 重试失败任务并立即执行 resets failed jobs and drains 50 |
| 管理 → 系统设置 · 最近的 Webhook | The last 10 deliveries (time, repo, issue, event)                                                                                                     |
| Vercel → Logs                    | `[jobs] … failed`, `[cron] …`, `[auth] …` lines; the cron's JSON response                                                                             |
| Vercel → Cron Jobs               | Whether the daily tick ran                                                                                                                            |

## Troubleshooting

| Symptom                                                                       | Likely cause and fix                                                                                                                                                                                                                                                                                                                                              |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sign-in ends on "登录失败：无法读取 AtomGit 账号信息，或你的账号不在组织内。" | The user isn't an active member of `ATOMGIT_ORG`, or production has no org and no opt-out (the log says `ATOMGIT_ORG is not set; refusing sign-in`). Check the variables and the person's org membership                                                                                                                                                          |
| Sign-in fails right after AtomGit                                             | The OAuth redirect URI doesn't match the domain, or the user arrived on another origin. `BETTER_AUTH_URL` must equal the canonical origin                                                                                                                                                                                                                         |
| An expected admin isn't one                                                   | Their login isn't in `CURIA_ADMIN_LOGINS` (it is compared lower-case and applied at sign-in), or they haven't signed in since it was added                                                                                                                                                                                                                        |
| A team member can't be added (找不到用户 @x)                                  | The person has never signed in. Ask them to sign in once                                                                                                                                                                                                                                                                                                          |
| Scheduled, but the issue panel shows 待创建                                   | `atomgit.sync` is failing. Read its last error on 系统设置: usually a missing bot token, missing repo rights, or a wrong `owner/repo` on the dev team. Fix it, then retry                                                                                                                                                                                         |
| Issues close, but requirements stay 已排期                                    | The release isn't marked 已发布 yet, or the webhook isn't arriving. Check 最近的 Webhook and register the hooks. Press 立即同步 on the requirement. It runs that requirement's sync at once and reports the result. If a sync was already running, it says so; that run or the rerun it queued picks the change up                                                |
| Webhook deliveries get 401                                                    | `ATOMGIT_WEBHOOK_SECRET` is unset or differs from the hook's password. To change the secret, set it in Vercel and redeploy (the running deployment keeps the old value). Registering again skips repos that already have the hook, so then update the password on each existing hook in AtomGit, or delete the hooks and register again                           |
| 暂缓 items don't come back on their date                                      | The cron isn't running or `CRON_SECRET` doesn't match. Call the tick by hand                                                                                                                                                                                                                                                                                      |
| "附件存储未配置"                                                              | No `BLOB_READ_WRITE_TOKEN`. Link a Blob store                                                                                                                                                                                                                                                                                                                     |
| No emails                                                                     | No `RESEND_API_KEY`, or the recipient has a hidden AtomGit email (`…@users.noreply.curia` addresses are skipped). Failed sends show as `email.notification` jobs                                                                                                                                                                                                  |
| Local `.env.local` suddenly points at production                              | `vercel link`, `vercel blob create-store` and `vercel integration add` (without `--no-env-pull`) pull env into `.env.local`. Restore `DATABASE_URL=postgresql://localhost:5432/curia` and delete `DATABASE_URL_UNPOOLED` and any other pulled database variables. Migrations prefer the unpooled URL, so leaving it would send `bun run db:migrate` to production |

## Data and retention

- Neon holds all state. Use Neon's restore and branching for backups and point-in-time
  recovery.
- Blob holds the attachment bytes. Rows reference them by URL.
- `job` and `webhook_delivery` rows are never pruned. Prune them occasionally, for example:

  ```sql
  delete from job where status = 'done' and updated_at < now() - interval '30 days';
  delete from webhook_delivery where received_at < now() - interval '30 days';
  ```

## Moving to mainland China

The code is written to make this a configuration change
([ADR 0014](adr/0014-vercel-now-portable-later.md)):

1. **Build** a standalone server with `NEXT_OUTPUT=standalone bun run build`. The standalone
   output doesn't include the static assets, so copy them in, then start it in Docker or K8s:

   ```bash
   cp -r public .next/standalone/ && cp -r .next/static .next/standalone/.next/
   node .next/standalone/server.js
   ```

2. **Database.** Any Postgres ≥ 16. Run `bun run db:migrate` (or `bun src/db/migrate.ts`) before
   starting a new version.
3. **Storage.** Replace the Vercel Blob calls in `src/storage/blob.ts` and
   `src/app/api/blob/upload/route.ts` with an S3-compatible store (OSS, MinIO), keeping the
   private-download route.
4. **Cron.** Any scheduler calling `/api/cron/tick` with the bearer secret, e.g. a K8s CronJob.
5. **Email.** Resend, or a replacement for `src/server/email.ts`. It is optional.
6. **AtomGit.** Point `ATOMGIT_WEB_URL` and `ATOMGIT_API_URL` at the host you use.
