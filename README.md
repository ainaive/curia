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

## Deploying

Production runs on Vercel (`sin1`) with Neon (Singapore), a private Vercel Blob store and,
optionally, Resend. `vercel-build` migrates the database on production deploys only, and a daily
Vercel Cron calls `/api/cron/tick`. The AtomGit side needs an OAuth app, a bot token with
issue/milestone/webhook rights on every dev-team repo, and a webhook secret. The code stays
portable for a later move to a mainland-China host (`NEXT_OUTPUT=standalone`).

[docs/operations.md](docs/operations.md) has the step-by-step setup, every environment variable,
the cron, migrations, monitoring and troubleshooting.

## Documentation

| Where                   | What                                                                              |
| ----------------------- | --------------------------------------------------------------------------------- |
| [docs/](docs/README.md) | Architecture, design notes per subsystem, ADRs, operations and development guides |
| [AGENTS.md](AGENTS.md)  | Rules and gotchas for anyone (human or agent) changing the code                   |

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
