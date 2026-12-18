#!/usr/bin/env bash
# Boots the app for Playwright against a pristine scratch database.
# Requires a prior `bun run build`. db-reset refuses non *_e2e/_test databases.
set -euo pipefail
: "${DATABASE_URL:?DATABASE_URL must be set}"
# migrate.ts prefers DATABASE_URL_UNPOOLED, which Bun would otherwise read from
# .env.local (possibly production): pin it to the scratch database.
export DATABASE_URL_UNPOOLED="$DATABASE_URL"
bun scripts/db-reset.ts
bun src/db/migrate.ts
bun src/db/seed-dev.ts
exec bunx next start -p "${PORT:-3100}"
