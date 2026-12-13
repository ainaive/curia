# Curia

Curia is where AtomGit's internal teams submit requirements for the AtomGit platform, follow
them through review by the Requirements Assessment Team (RAT), and track them until they ship.

```
submit → team liaison (接口人) confirms → RAT decides, with a written reason
       → scheduled into a release → one AtomGit issue per dev team → delivered
```

Design canvas: <https://claude.ai/artifact/DmVLZYRFeTFh57aZogXBX7>

## What's in the MVP

| Screen          | What it does                                                                                                                                                   |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 需求列表        | Quick tabs (mine / my team / 待我确认 / 待评审 / overdue), URL filters, sorting, bulk confirm for liaisons, Excel export                                       |
| 提交需求 / 编辑 | Live suggested priority (value 40% · impact 35% · urgency 25%), duplicate suggestions with one-click +1, drafts                                                |
| 需求详情        | Decision card with reason, discussion (Markdown), +1 / watch, private attachments, AtomGit issue panel, full status history, one dialog per allowed transition |
| RAT 评审        | Pending queue ranked by score and +1s, decision dialog, 14-day decision digest / minutes                                                                       |
| 版本排期        | Releases, per-team effort, dev-team load vs capacity, 待排期 pool, mark released                                                                               |
| Excel 导入      | Upload → field & value mapping (saved per team) → validation, duplicate detection, inline fixes → commit as 待接口人确认; template + error report              |
| 管理            | Teams & liaisons, dev teams (repo + capacity), user roles, AtomGit / storage / email status, webhook registration, job queue                                   |
| 通知            | In-app notifications (email via Resend when configured)                                                                                                        |

**Workflow states:** 草稿 → 待接口人确认 → (已退回) → 待评审 → 已接受 / 待澄清 / 暂缓 / 已拒绝 / 重复
→ 已排期 → 已交付, plus 已撤回. Rules live in [`src/domain/workflow.ts`](src/domain/workflow.ts):
every RAT decision needs a reason, accepting needs a confirmed priority, deferring needs a review
date (the cron resumes it), a rejected submitter may appeal once, and delivery is automatic once
every active team's issue is closed and the release is marked released.

Later phases (not in the MVP): dashboard, kanban, live RAT meeting mode with voting, capacity
roadmap suggestions, WeCom/Feishu notifications, embedding-based duplicate detection.

## Stack

Next.js 16 (App Router, Cache Components) · React 19 · TypeScript · Tailwind v4 + shadcn/ui ·
PostgreSQL + Drizzle · better-auth (AtomGit OAuth) · Bun (package manager, scripts, tests) ·
Playwright · Vercel (`sin1`) + Neon (Singapore) + Vercel Blob · Resend (optional).

## Local development

Needs Bun ≥ 1.4, Node ≥ 24 and any Postgres ≥ 16. No AtomGit account is needed: a fake AtomGit
server provides OAuth, issues, milestones and webhooks.

```bash
bun install
cp .env.example .env.local        # then use the fake-AtomGit values shown in the file
createdb curia
bun run db:migrate
bun run db:seed                   # teams, dev teams, releases and fake users with roles
bun run fake-atomgit              # terminal 1 — http://localhost:4010
bun run dev                       # terminal 2 — http://localhost:3000
```

Seeded fake users (pick one on the fake sign-in page): 王磊 `wanglei` (submitter, 支付中台),
陈静 `chenjing` (liaison, 支付中台), 林晓雯 `linxiaowen` (RAT), 周明远 `zhoumingyuan`
(RAT chair), 管理员 `admin` (admin), and `outsider`, who is not in the org and is refused.

## Scripts

| Script                                           | What it does                                                                                                                 |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `bun run dev` / `build` / `start`                | Next.js (runs on Node; Bun is only the toolchain)                                                                            |
| `bun run verify`                                 | lint + format check + typecheck + unit/DB tests + build: the gate for every commit                                           |
| `bun run test`                                   | `bun test`: domain rules, services and AtomGit sync against real Postgres (`curia_test`, reset per run) and the fake AtomGit |
| `bun run test:e2e`                               | Playwright full loop + Excel import against a production build (`curia_e2e`); run `bun run build` first                      |
| `bun run db:generate` / `db:migrate` / `db:seed` | Drizzle migrations, dev/e2e seed                                                                                             |
| `bun run fake-atomgit`                           | In-memory AtomGit for dev and e2e                                                                                            |
| `bun run atomgit:spike [--write]`                | Checks Curia's API assumptions against the real AtomGit; see [docs/atomgit-api-notes.md](docs/atomgit-api-notes.md)          |

## Deploying to Vercel

1. **Project**: import the repo; Vercel detects Bun from `bun.lock`. `vercel.json` pins functions
   to `sin1`. The `vercel-build` script runs migrations before `next build`.
2. **Database**: add the Neon integration (region _AWS ap-southeast-1 / Singapore_). It injects
   `DATABASE_URL` (pooled) and `DATABASE_URL_UNPOOLED` (used for migrations).
3. **Files**: create a Vercel Blob store and link it (injects `BLOB_READ_WRITE_TOKEN`).
   Attachments are private and served through `/api/attachments/[id]` to signed-in users.
4. **Environment** (see [.env.example](.env.example)): `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`
   (your production origin), the `ATOMGIT_*` values below, `CURIA_ADMIN_LOGINS`, `CRON_SECRET`,
   optionally `RESEND_API_KEY` + `CURIA_EMAIL_FROM`.
5. **Cron**: `vercel.json` calls `/api/cron/tick` once a day, which works on every plan. On Pro,
   raise it to every 10–15 minutes for faster retries and reconciliation, or point any external
   scheduler at it with `Authorization: Bearer $CRON_SECRET`. Webhooks and post-response job
   draining keep things fresh between ticks.

### AtomGit setup

1. **OAuth app** on AtomGit/GitCode with redirect URI `https://<your-domain>/api/auth/callback/atomgit`
   → `ATOMGIT_CLIENT_ID`, `ATOMGIT_CLIENT_SECRET`.
2. **Org gate**: `ATOMGIT_ORG` = the org whose members may sign in.
3. **Bot account**: a personal access token with issue/milestone/webhook rights on every dev-team
   repo (and the parent repo, if used) → `ATOMGIT_BOT_TOKEN`.
4. **Optional parent repo**: `ATOMGIT_PARENT_REPO=owner/repo` gets one summary issue per
   scheduled requirement.
5. **Webhooks**: set `ATOMGIT_WEBHOOK_SECRET`, configure dev teams (管理 → 开发团队), then click
   _为开发团队仓库注册 Webhook_ on 管理 → 系统设置.
6. **First admin**: put your AtomGit login in `CURIA_ADMIN_LOGINS` before signing in for the
   first time; then grant RAT roles and set up teams and liaisons in the 管理 pages.
7. Run `bun run atomgit:spike` with the bot token and a test repo, and record the results in
   `docs/atomgit-api-notes.md`. A few API behaviours are undocumented.
8. **Demo data (optional)**: 管理 → 系统设置 → _生成演示数据_ fills an empty deployment with
   4 「（演示）」 teams, 10 demo people (they cannot sign in and are never emailed), 2 releases
   and 17 requirements covering every status up to 已接受. It never writes to AtomGit. Every
   signed-in user can see it, and _清除演示数据_ removes all of it, along with anything filed
   under the demo teams.

### Moving to mainland China later

The code avoids Vercel lock-in: Node runtime only, plain Postgres through Drizzle, storage behind
[`src/storage/blob.ts`](src/storage/blob.ts) (swap for an S3-compatible store such as OSS), jobs
as idempotent handlers triggered by an HTTP cron, and no Google Fonts (Inter is bundled, Chinese
uses system fonts). Build a self-contained server with `NEXT_OUTPUT=standalone bun run build` and
run `node .next/standalone/server.js` in Docker/K8s.

## Project layout

```
src/domain/        pure rules: workflow state machine, priority, similarity, Excel import (unit-tested)
src/server/        services (transactions, permissions, notifications, job outbox) and read queries
src/integrations/  atomgit/: API client, idempotent sync, webhook parsing
src/app/(app)/     pages: requirements, review, releases, import, admin, notifications
src/app/api/       auth, AtomGit webhook, cron tick, uploads, attachments, Excel import/export
src/db/            Drizzle schema, migrations runner, seed
scripts/           fake AtomGit, API spike, e2e server, db reset, sample workbook
e2e/               Playwright suite
```
