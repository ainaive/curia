import { attachDatabasePool } from "@vercel/functions";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

function createDb() {
  // DATABASE_URL is Neon's pooled connection in production and a local
  // Postgres in dev/CI. The pool connects lazily, so importing this module
  // during `next build` or test collection never opens a connection.
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 10,
    keepAlive: true,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
  // Idle-client errors (Neon recycling a connection) surface on the pool;
  // without a listener Node would crash. The pool recovers by itself.
  pool.on("error", (err) => console.error("Unexpected error on idle Postgres client", err));
  // Ties the pool to Vercel Fluid Compute's instance lifecycle; no-op elsewhere.
  attachDatabasePool(pool);
  return drizzle(pool, { schema, casing: "snake_case" });
}

// Cached on globalThis so dev hot reloads don't leak pools.
const globalForDb = globalThis as unknown as { __curiaDb?: ReturnType<typeof createDb> };

export const db = (globalForDb.__curiaDb ??= createDb());

export type Db = typeof db;
/** Either the root database or a transaction handle. */
export type Executor = Db | Parameters<Parameters<Db["transaction"]>[0]>[0];
