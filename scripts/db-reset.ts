// Drops and recreates the `public` and `drizzle` schemas so a scratch database
// starts pristine (e2e boots, `bun test`). Refuses anything that does not look
// like a scratch database: it destroys all data.
import { Pool } from "pg";

export async function resetDatabase(connectionString: string) {
  const dbName = new URL(connectionString).pathname.slice(1);
  if (!/_(test|e2e)$/.test(dbName)) {
    throw new Error(`Refusing to reset "${dbName}": only *_test or *_e2e databases may be reset`);
  }
  const pool = new Pool({ connectionString });
  try {
    await pool.query(
      "DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public; DROP SCHEMA IF EXISTS drizzle CASCADE;",
    );
  } finally {
    await pool.end();
  }
}

if (import.meta.main) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL must be set");
  await resetDatabase(url);
  console.log("Database reset");
}
