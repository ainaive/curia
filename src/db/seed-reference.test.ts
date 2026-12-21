import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { resetData } from "../../test/fixtures";
import { communityExactKey } from "@/domain/import";
import { db } from "./index";
import {
  account,
  community,
  communityAlias,
  communityMember,
  devTeam,
  mappingTemplate,
  productLine,
  release,
  user,
} from "./schema";
import { assertSeedConfirmed, databaseName, seedReferenceData } from "./seed-reference";

beforeEach(resetData);

test("reference seed is repeatable, preserves assignments and creates no development data", async () => {
  const [line] = await db.insert(productLine).values({ name: "计算" }).returning();
  const [existing] = await db
    .insert(community)
    .values({ name: "ＯＰＥＮEuler", productLineId: line.id })
    .returning();
  await seedReferenceData(db);
  await seedReferenceData(db);
  const communities = await db.select().from(community);
  expect(communities).toHaveLength(22);
  expect(communities).toContainEqual(existing);
  const aliases = await db.select().from(communityAlias);
  expect(aliases).toContainEqual(
    expect.objectContaining({ communityId: existing.id, alias: "欧拉" }),
  );
  const keys = new Set(communities.map((c) => communityExactKey(c.name)));
  for (const a of aliases) expect(keys.has(a.aliasKey)).toBe(false);
  for (const table of [account, user, communityMember, devTeam, release]) {
    expect(await db.select().from(table)).toHaveLength(0);
  }
});

test("a conflicting community or alias rolls back all seed changes", async () => {
  const [line] = await db.insert(productLine).values({ name: "原产品线" }).returning();
  const [original] = await db
    .insert(community)
    .values({ name: "欧拉", productLineId: line.id })
    .returning();
  await expect(seedReferenceData(db)).rejects.toThrow("欧拉");
  expect(await db.select().from(community)).toEqual([original]);
  expect(await db.select().from(productLine)).toEqual([line]);
  await db.update(community).set({ name: "另一社区" }).where(eq(community.id, original.id));
  await db
    .insert(communityAlias)
    .values({ communityId: original.id, alias: "OPENEULER", aliasKey: "openeuler" });
  await expect(seedReferenceData(db)).rejects.toThrow("openEuler");
  expect(await db.select().from(community)).toHaveLength(1);
});

test("0005 inserts still work with the community default and an existing 底座 ID", async () => {
  await db.execute(sql`insert into requesting_team (id, name) values ('first', '升级前')`);
  const [line] = await db.select().from(productLine);
  expect(line.name).toBe("底座");
  await db.execute(sql`insert into requesting_team (id, name) values ('second', '升级中')`);
  const rows = await db.select().from(community);
  expect(rows.map((row) => row.productLineId)).toEqual([line.id, line.id]);
});

test("a seeded alias clears stored mappings its spelling made stale", async () => {
  // An older import saved 欧拉 → MyTeam as a manual choice. Seeding the
  // official 欧拉 → openEuler alias must retire it, or imports keep routing
  // 欧拉 to MyTeam without any error. The mapping has to exist before the
  // seed runs: once the alias is in place the cleanup has nothing left to do.
  const [line] = await db.insert(productLine).values({ name: "底座" }).returning();
  const [myTeam] = await db
    .insert(community)
    .values({ name: "MyTeam", productLineId: line.id })
    .returning();
  await db.insert(mappingTemplate).values({
    communityId: myTeam.id,
    headers: {},
    values: { team: { 欧拉: myTeam.id } },
    updatedById: null,
  });
  await seedReferenceData(db);
  const [template] = await db
    .select()
    .from(mappingTemplate)
    .where(eq(mappingTemplate.communityId, myTeam.id));
  expect(template.values.team?.["欧拉"]).toBeUndefined();
});

describe("production seed guard", () => {
  const saved = process.env.CURIA_SEED_CONFIRM;
  afterEach(() => {
    if (saved === undefined) delete process.env.CURIA_SEED_CONFIRM;
    else process.env.CURIA_SEED_CONFIRM = saved;
  });

  test("reads the database name from a connection string", () => {
    expect(databaseName("postgresql://u@h:5432/curia")).toBe("curia");
    expect(databaseName("postgresql://u@h/curia?sslmode=require")).toBe("curia");
    expect(databaseName("postgresql://u@h:5432/curia_e2e")).toBe("curia_e2e");
  });

  test("refuses to run without an explicit confirmation", () => {
    delete process.env.CURIA_SEED_CONFIRM;
    expect(() => assertSeedConfirmed("postgresql://u@h:5432/curia")).toThrow("Refusing to seed");
  });

  test("refuses when the confirmation names a different database", () => {
    // The operator confirmed the local database but the string points at
    // production: this is the mistake the guard exists to catch.
    process.env.CURIA_SEED_CONFIRM = "curia_test";
    expect(() => assertSeedConfirmed("postgresql://u@h:5432/curia")).toThrow(
      'Refusing to seed "curia"',
    );
  });

  test("names the database to confirm in the error, so it can be copied", () => {
    delete process.env.CURIA_SEED_CONFIRM;
    try {
      assertSeedConfirmed("postgresql://u@h/curia");
      throw new Error("should have thrown");
    } catch (error) {
      expect((error as Error).message).toContain("CURIA_SEED_CONFIRM=curia");
    }
  });

  test("proceeds when the confirmation matches the database", () => {
    process.env.CURIA_SEED_CONFIRM = "curia";
    expect(() => assertSeedConfirmed("postgresql://u@h:5432/curia")).not.toThrow();
  });
});
