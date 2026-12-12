#!/usr/bin/env bash
# Boots the app for Playwright against a pristine scratch database.
# Requires a prior `bun run build`. db-reset refuses non *_e2e/_test databases.
set -euo pipefail
: "${DATABASE_URL:?DATABASE_URL must be set}"
bun scripts/db-reset.ts
bun src/db/migrate.ts
bun src/db/seed.ts
exec bunx next start -p "${PORT:-3100}"
