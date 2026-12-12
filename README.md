# Curia

Curia is where AtomGit's internal teams submit requirements for the AtomGit platform, follow
them through review by the Requirements Assessment Team (RAT), and track them until they ship.

Flow: **submit → team liaison (接口人) confirms → RAT decides (with a written reason) →
scheduled into a release → one AtomGit issue per dev team → delivered**.

## Stack

Next.js 16 (App Router, Cache Components) · React 19 · TypeScript · Tailwind v4 + shadcn/ui ·
PostgreSQL + Drizzle · better-auth (AtomGit OAuth) · Bun (package manager, scripts, tests) ·
Playwright · deployed on Vercel (`sin1`) + Neon (Singapore).

## Getting started

```bash
bun install
cp .env.example .env.local        # fill in BETTER_AUTH_SECRET at minimum
createdb curia                    # any Postgres 16+
bun run db:migrate
bun run dev
```

## Scripts

| Script                               | What it does                                         |
| ------------------------------------ | ---------------------------------------------------- |
| `bun run dev`                        | Next.js dev server (runs on Node)                    |
| `bun run verify`                     | lint + format check + typecheck + unit tests + build |
| `bun run test`                       | unit and DB tests (`bun test`)                       |
| `bun run test:e2e`                   | Playwright end-to-end tests                          |
| `bun run db:generate` / `db:migrate` | create / apply Drizzle migrations                    |
