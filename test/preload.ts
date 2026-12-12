// Loaded before every `bun test` file (see bunfig.toml). Points the app's db
// module at a scratch database and migrates it once per run, so DB-backed
// service tests exercise real Postgres instead of mocks.
import { resetDatabase } from "../scripts/db-reset";
import { runMigrations } from "../src/db/migrate";

const url = process.env.TEST_DATABASE_URL ?? "postgresql://localhost:5432/curia_test";
process.env.DATABASE_URL = url;
process.env.BETTER_AUTH_SECRET ??= "curia-test-secret-not-for-production";
process.env.BETTER_AUTH_URL ??= "http://localhost:3000";

await resetDatabase(url);
await runMigrations(url);
