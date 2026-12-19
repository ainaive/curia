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
    // 0006 uses this default both for the backfill and for 0005 writers.
    // PL/pgSQL resolves product_line on first call, after 0005 on a fresh DB.
    // Reuse an existing 底座 by name, regardless of its original ID.
    await client.query(`
      CREATE OR REPLACE FUNCTION public.curia_default_product_line() RETURNS text
      LANGUAGE plpgsql AS $$
      DECLARE line_id text;
      BEGIN
        SELECT id INTO line_id FROM public.product_line WHERE name = '底座';
        IF line_id IS NULL THEN
          INSERT INTO public.product_line (id, name) VALUES (gen_random_uuid()::text, '底座')
          ON CONFLICT (name) DO UPDATE SET name = excluded.name RETURNING id INTO line_id;
        END IF;
        RETURN line_id;
      END $$`);
    await migrate(drizzle(client), { migrationsFolder: "./drizzle" });
    // An empty table never evaluates the default. Bootstrap the first line
    // without recreating it on every deployment after an admin renames it.
    await client.query(
      "SELECT public.curia_default_product_line() WHERE NOT EXISTS (SELECT FROM public.product_line)",
    );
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
