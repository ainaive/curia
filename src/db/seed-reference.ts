// This entry point is also used on production. Keep all sample data and
// account creation in seed-dev.ts, which calls this with extra communities.
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { communityExactKey as key } from "@/domain/import";
import {
  addCommunityAliasesInTransaction,
  lockCommunityNames,
  lockProductLineNames,
} from "@/server/admin";
import type { Db } from "./index";
import * as schema from "./schema";
import { SEED_COMMUNITIES, SEED_PRODUCT_LINES, type SeedCommunity } from "./seed-data";

export async function seedReferenceData(db: Db, extra: SeedCommunity[] = []) {
  return db.transaction(async (tx) => {
    await lockCommunityNames(tx);
    await lockProductLineNames(tx);
    const lines = new Map(
      (await tx.select().from(schema.productLine)).map((p) => [key(p.name), p.id]),
    );
    for (const name of SEED_PRODUCT_LINES) {
      if (lines.has(key(name))) continue;
      const [line] = await tx.insert(schema.productLine).values({ name }).returning();
      lines.set(key(name), line.id);
    }

    const names = new Map<string, string>();
    const aliases = new Map<string, string>();
    for (const row of await tx.select().from(schema.community)) {
      if (names.has(key(row.name))) throw new Error(`Ambiguous community: ${row.name}`);
      names.set(key(row.name), row.id);
    }
    for (const row of await tx.select().from(schema.communityAlias)) {
      aliases.set(key(row.alias), row.communityId);
    }

    const communities = [...extra, ...SEED_COMMUNITIES];
    for (const { name, productLine } of communities) {
      if (aliases.has(key(name))) throw new Error(`Community name already used as alias: ${name}`);
      if (names.has(key(name))) continue;
      const productLineId = lines.get(key(productLine));
      if (!productLineId) throw new Error(`Missing product line: ${productLine}`);
      const [row] = await tx.insert(schema.community).values({ name, productLineId }).returning();
      names.set(key(name), row.id);
    }
    const pending: { communityId: string; alias: string }[] = [];
    for (const c of communities) {
      const communityId = names.get(key(c.name))!;
      for (const alias of c.aliases) {
        const aliasKey = key(alias);
        if (aliasKey === key(c.name)) continue;
        const owner = aliases.get(aliasKey);
        if (names.has(aliasKey) || (owner && owner !== communityId)) {
          throw new Error(`Alias already claimed: ${alias} (for ${c.name})`);
        }
        if (owner) continue;
        pending.push({ communityId, alias });
        aliases.set(aliasKey, communityId);
      }
    }
    // Go through the same path an administrator uses, so a seeded alias also
    // clears stored template mappings its spelling made stale. Inserting
    // directly would leave a saved 欧拉 → Ascend routing imports to Ascend
    // after the official 欧拉 → openEuler alias is seeded.
    await addCommunityAliasesInTransaction(tx, pending);
  });
}

/**
 * The database name a connection string points at: the path between the host
 * and any query string, e.g. "curia" in postgres://u@h:5432/curia?sslmode=require.
 */
export function databaseName(connectionString: string): string {
  return new URL(connectionString).pathname.replace(/^\//, "");
}

/**
 * Guards the production seed. It writes reference data to whatever database
 * the connection string names, so it must not run because a variable points
 * at the wrong database. CURIA_SEED_CONFIRM has to name that database
 * explicitly: a value to copy rather than a bare "yes" makes the operator
 * look at which database they are about to write to.
 */
export function assertSeedConfirmed(connectionString: string): void {
  const name = databaseName(connectionString);
  if (process.env.CURIA_SEED_CONFIRM !== name) {
    throw new Error(
      `Refusing to seed "${name}": set CURIA_SEED_CONFIRM=${name} to confirm this is the intended database`,
    );
  }
}

if (import.meta.main) {
  const connectionString = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
  if (!connectionString) throw new Error("Set DATABASE_URL_UNPOOLED or DATABASE_URL");
  assertSeedConfirmed(connectionString);
  const pool = new Pool({ connectionString, max: 1 });
  try {
    await seedReferenceData(drizzle(pool, { schema }));
    console.log("Seeded product lines, communities and aliases");
  } finally {
    await pool.end();
  }
}
