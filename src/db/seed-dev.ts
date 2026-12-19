// Development / e2e seed. Creates reference data (requesting teams, dev teams,
// releases) and the fake AtomGit users from scripts/fake-atomgit.ts, pre-linked
// to their AtomGit accounts so signing in through the fake server lands on a
// user who already has roles and teams. Idempotent; never run it against
// production (it creates demo accounts).
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import type { Role } from "@/domain/model";
import { FAKE_USERS } from "../../scripts/fake-atomgit";
import { communityExactKey } from "@/domain/import";
import { seedReferenceData } from "./seed-reference";
import { DIZUO_PRODUCT_LINE, type SeedCommunity } from "./seed-data";
import * as schema from "./schema";

const SAMPLE_COMMUNITIES: SeedCommunity[] = [
  "支付中台",
  "前端研发部",
  "数据平台组",
  "安全合规部",
  "平台架构部",
].map((name) => ({ name, productLine: DIZUO_PRODUCT_LINE, aliases: [] }));

const DEV_TEAMS = [
  { name: "代码仓组", repoName: "code-repo", capacity: 10 },
  { name: "安全组", repoName: "security", capacity: 10 },
  { name: "前端组", repoName: "web", capacity: 12 },
  { name: "流水线组", repoName: "pipeline", capacity: 10 },
  { name: "制品组", repoName: "artifact", capacity: 8 },
];

const RELEASES = [
  { name: "v3.8", releaseDate: "2027-01-22" },
  { name: "v3.9", releaseDate: "2027-02-26" },
];

/** login → roles and team memberships for the fake users. */
const PEOPLE: Record<string, { roles: Role[]; team?: string; liaison?: boolean }> = {
  wanglei: { roles: [], team: "支付中台" },
  chenjing: { roles: [], team: "支付中台", liaison: true },
  linxiaowen: { roles: ["rat"], team: "平台架构部" },
  zhoumingyuan: { roles: ["rat_chair"], team: "平台架构部" },
  admin: { roles: ["admin"] },
};

export async function seed(connectionString: string) {
  const pool = new Pool({ connectionString, max: 1 });
  const db = drizzle(pool, { schema });
  try {
    await seedReferenceData(db, SAMPLE_COMMUNITIES);
    for (const t of DEV_TEAMS) {
      await db
        .insert(schema.devTeam)
        .values({
          name: t.name,
          repoOwner: "atomgit-dev",
          repoName: t.repoName,
          capacityPerRelease: t.capacity,
        })
        .onConflictDoNothing();
    }
    for (const r of RELEASES) {
      await db.insert(schema.release).values(r).onConflictDoNothing();
    }

    const teams = await db.select().from(schema.community);
    const communityId = (name: string) =>
      teams.find((t) => communityExactKey(t.name) === communityExactKey(name))!.id;

    for (const fake of FAKE_USERS) {
      const person = PEOPLE[fake.login];
      if (!person) continue;
      const userId = `seed-${fake.login}`;
      await db
        .insert(schema.user)
        .values({
          id: userId,
          name: fake.name,
          email: fake.email ?? `atomgit-${fake.id}@users.noreply.curia`,
          login: fake.login,
          atomgitId: fake.id,
          roles: person.roles,
        })
        .onConflictDoNothing();
      const existing = await db
        .select({ id: schema.account.id })
        .from(schema.account)
        .where(eq(schema.account.userId, userId));
      if (existing.length === 0) {
        await db.insert(schema.account).values({
          id: `seed-account-${fake.login}`,
          accountId: fake.id,
          providerId: "atomgit",
          userId,
          updatedAt: new Date(),
        });
      }
      if (person.team) {
        await db
          .insert(schema.communityMember)
          .values({
            communityId: communityId(person.team),
            userId,
            isLiaison: Boolean(person.liaison),
          })
          .onConflictDoNothing();
      }
    }
  } finally {
    await pool.end();
  }
}

if (import.meta.main) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL must be set");
  if (process.env.VERCEL_ENV === "production" || process.env.NODE_ENV === "production") {
    throw new Error(
      "Development seed disabled in production. Use db:seed:reference for communities.",
    );
  }
  await seed(url);
  console.log("Seeded reference data and fake AtomGit users");
}
