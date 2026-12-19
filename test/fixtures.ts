// Shared fixtures for DB-backed tests. Each suite calls resetData() in
// beforeEach so tests never depend on each other's rows.
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { devTeam, productLine, release, community, communityMember, user } from "@/db/schema";
import type { Role } from "@/domain/model";
import type { ServiceUser } from "@/server/actor";
import type { RequirementInput } from "@/server/schemas";

export async function resetData() {
  await db.execute(sql`
    do $$ declare t text;
    begin
      for t in select tablename from pg_tables where schemaname = 'public' loop
        execute format('truncate table %I restart identity cascade', t);
      end loop;
    end $$;`);
}

async function makeUser(id: string, name: string, roles: Role[] = []) {
  await db.insert(user).values({ id, name, email: `${id}@example.com`, login: id, roles });
}

export interface World {
  /** The product line the sample communities belong to. */
  line: string;
  pay: string;
  fe: string;
  repoTeam: string;
  secTeam: string;
  v38: string;
  v39: string;
  submitter: ServiceUser;
  liaison: ServiceUser;
  rat: ServiceUser;
  admin: ServiceUser;
  outsider: ServiceUser;
}

/** One product line, two communities under it, two dev teams, two releases and one user per role. */
export async function seedWorld(): Promise<World> {
  const [line] = await db.insert(productLine).values({ name: "底座" }).returning();
  const [pay] = await db
    .insert(community)
    .values({ name: "支付中台", productLineId: line.id })
    .returning();
  const [fe] = await db
    .insert(community)
    .values({ name: "前端研发部", productLineId: line.id })
    .returning();
  const [repoTeam] = await db
    .insert(devTeam)
    .values({ name: "代码仓组", repoOwner: "atomgit-dev", repoName: "code-repo" })
    .returning();
  const [secTeam] = await db
    .insert(devTeam)
    .values({ name: "安全组", repoOwner: "atomgit-dev", repoName: "security" })
    .returning();
  const [v38] = await db
    .insert(release)
    .values({ name: "v3.8", releaseDate: "2027-01-22" })
    .returning();
  const [v39] = await db
    .insert(release)
    .values({ name: "v3.9", releaseDate: "2027-02-26" })
    .returning();

  await makeUser("sub", "王磊");
  await makeUser("lia", "陈静");
  await makeUser("rat", "林晓雯", ["rat"]);
  await makeUser("adm", "管理员", ["admin"]);
  await makeUser("out", "赵一鸣");
  await db.insert(communityMember).values([
    { communityId: pay.id, userId: "sub" },
    { communityId: pay.id, userId: "lia", isLiaison: true },
    { communityId: fe.id, userId: "out" },
  ]);

  return {
    line: line.id,
    pay: pay.id,
    fe: fe.id,
    repoTeam: repoTeam.id,
    secTeam: secTeam.id,
    v38: v38.id,
    v39: v39.id,
    submitter: { id: "sub", name: "王磊", roles: [], teams: [{ id: pay.id, isLiaison: false }] },
    liaison: { id: "lia", name: "陈静", roles: [], teams: [{ id: pay.id, isLiaison: true }] },
    rat: { id: "rat", name: "林晓雯", roles: ["rat"], teams: [] },
    admin: { id: "adm", name: "管理员", roles: ["admin"], teams: [] },
    outsider: { id: "out", name: "赵一鸣", roles: [], teams: [{ id: fe.id, isLiaison: false }] },
  };
}

export function requirementInput(communityId: string, overrides: Partial<RequirementInput> = {}) {
  return {
    title: "MR 支持多人会签审批",
    communityId,
    type: "compliance",
    modules: ["mr"],
    expectedDate: "2026-12-05",
    descriptionMd: "【背景】合规要求两人以上评审。",
    value: 5,
    impact: "multi_team",
    urgency: "high",
    urgencyReason: "季度合规审计",
    watcherIds: [],
    ...overrides,
  } satisfies RequirementInput;
}
