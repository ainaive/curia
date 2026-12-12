// Applies pending Drizzle migrations from ./drizzle. Runs once per deploy via
// `vercel-build`, before `next build`: a failed migration must abort the build
// rather than ship code against a stale schema.
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";

// Serialises overlapping deploys migrating the same database.
const LOCK_KEY = 4_242_001;

export async function runMigrations(connectionString: string) {
  const pool = new Pool({ connectionString, max: 1 });
  const client = await pool.connect();
  try {
    await client.query("SET lock_timeout = '60s'");
    await client.query("SELECT pg_advisory_lock($1)", [LOCK_KEY]);
    await client.query("RESET lock_timeout");
    await migrate(drizzle(client), { migrationsFolder: "./drizzle" });
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [LOCK_KEY]).catch(() => {});
    client.release();
    await pool.end();
  }
}

if (import.meta.main) {
  // Prefer the unpooled URL: PgBouncer transaction pooling can hand a
  // session-scoped advisory lock to a different backend between statements.
  const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
  if (!url) {
    console.error("DATABASE_URL must be set");
    process.exit(1);
  }
  runMigrations(url)
    .then(() => {
      console.log("Migrations applied");
      process.exit(0);
    })
    .catch((error) => {
      console.error("Migration failed:", error);
      process.exit(1);
    });
}
