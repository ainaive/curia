/**
 * Administration: teams, liaisons, dev teams, user roles and releases.
 * Callers pass the signed-in user; every function re-checks permissions.
 */
import { and, eq, ne, sql } from "drizzle-orm";
import { db, type Executor } from "@/db";
import {
  devTeam,
  mappingTemplate,
  productLine,
  release,
  community,
  communityAlias,
  requirement,
  communityMember,
  user,
} from "@/db/schema";
import { staleCommunityMappings, communityExactKey, type NamedOption } from "@/domain/import";
import { RELEASE_STATUSES, ROLES, type ReleaseStatus, type Role } from "@/domain/model";
import { ServiceError, userIsAdmin, userIsRat, type ServiceUser } from "./actor";
import { UNCATEGORISED_PRODUCT_LINE } from "@/db/seed-data";
import { enqueueJob } from "./jobs";

function assertAdmin(u: ServiceUser) {
  if (!userIsAdmin(u)) throw new ServiceError("仅管理员可执行此操作");
}
function assertPlanner(u: ServiceUser) {
  if (!userIsAdmin(u) && !userIsRat(u)) throw new ServiceError("仅 RAT 成员或管理员可执行此操作");
}

function name(value: string, label: string, max = 40): string {
  const v = value.trim();
  if (!v) throw new ServiceError(`请填写${label}`);
  if (v.length > max) throw new ServiceError(`${label}不能超过 ${max} 字`);
  return v;
}

async function unique<T>(fn: () => Promise<T>, message: string): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if ((error as { code?: string }).code === "23505") throw new ServiceError(message);
    if ((error as { cause?: { code?: string } }).cause?.code === "23505") {
      throw new ServiceError(message);
    }
    throw error;
  }
}

/** Serializes case-insensitive team-name, alias and template changes. */
export async function lockCommunityNames(tx: Executor) {
  await tx.execute(sql`select pg_advisory_xact_lock(4242002)`);
}

export async function lockProductLineNames(tx: Executor) {
  await tx.execute(sql`select pg_advisory_xact_lock(4242003)`);
}

// ---------------------------------------------------------------------------
// Requesting teams and membership

export async function createCommunity(
  u: ServiceUser,
  communityName: string,
  productLineId: string,
) {
  assertAdmin(u);
  const n = name(communityName, "社区名称");
  return db.transaction(async (tx) => {
    await lockCommunityNames(tx);
    const [line] = await tx
      .select({ id: productLine.id })
      .from(productLine)
      .where(eq(productLine.id, productLineId));
    if (!line) throw new ServiceError("产品线不存在");
    const existing = await tx.select({ name: community.name }).from(community);
    if (existing.some((t) => communityExactKey(t.name) === communityExactKey(n))) {
      throw new ServiceError(`社区「${n}」已存在`);
    }
    const aliases = await tx.select({ alias: communityAlias.alias }).from(communityAlias);
    if (aliases.some((a) => communityExactKey(a.alias) === communityExactKey(n))) {
      throw new ServiceError(`名称「${n}」已是社区别名`);
    }
    return unique(
      () => tx.insert(community).values({ name: n, productLineId }).returning(),
      `社区「${n}」已存在`,
    );
  });
}

/** Creates communities for several exact names, ignoring case-insensitive duplicates. */
export async function createCommunities(u: ServiceUser, teamNames: string[]) {
  assertAdmin(u);
  const unique = new Map<string, string>();
  for (const raw of teamNames) {
    const n = name(raw, "社区名称");
    const key = communityExactKey(n);
    unique.set(key, unique.get(key) ?? n);
  }
  if (unique.size === 0) throw new ServiceError("请选择要创建的社区");
  return db.transaction(async (tx) => {
    await lockCommunityNames(tx);
    const existing = await tx.select({ name: community.name }).from(community);
    const existingKeys = new Set(existing.map((t) => communityExactKey(t.name)));
    const aliases = await tx.select({ alias: communityAlias.alias }).from(communityAlias);
    const aliasKeys = new Set(aliases.map((a) => communityExactKey(a.alias)));
    // Communities that already exist are skipped, so they are not checked
    // against the aliases either: a community may legitimately share a key
    // with its own alias, and re-submitting it must not fail the whole batch.
    const toCreate = [...unique.entries()].filter(([key]) => !existingKeys.has(key));
    for (const [key, communityName] of toCreate) {
      if (aliasKeys.has(key)) throw new ServiceError(`名称「${communityName}」已是社区别名`);
    }
    const names = toCreate.map(([, communityName]) => communityName);
    if (toCreate.length === 0) return { created: [] as string[] };
    // The wizard creates communities without asking for a product line; they
    // start under a fallback line an admin can move them from later.
    await lockProductLineNames(tx);
    const [fallback] = await tx
      .insert(productLine)
      .values({ name: UNCATEGORISED_PRODUCT_LINE })
      .onConflictDoNothing()
      .returning({ id: productLine.id });
    const productLineId =
      fallback?.id ??
      (
        await tx
          .select({ id: productLine.id })
          .from(productLine)
          .where(eq(productLine.name, UNCATEGORISED_PRODUCT_LINE))
      )[0].id;
    const inserted = await tx
      .insert(community)
      .values(names.map((communityName) => ({ name: communityName, productLineId })))
      .onConflictDoNothing()
      .returning({ name: community.name });
    return { created: inserted.map((t) => t.name) };
  });
}

/**
 * Moves a community to another product line. Every requirement it raised
 * follows, since a requirement's product line is its community's.
 */
export async function setCommunityProductLine(u: ServiceUser, id: string, productLineId: string) {
  assertAdmin(u);
  await db.transaction(async (tx) => {
    await lockCommunityNames(tx);
    const [line] = await tx
      .select({ id: productLine.id })
      .from(productLine)
      .where(eq(productLine.id, productLineId));
    if (!line) throw new ServiceError("产品线不存在");
    const updated = await tx
      .update(community)
      .set({ productLineId })
      .where(eq(community.id, id))
      .returning({ id: community.id });
    if (updated.length === 0) throw new ServiceError("社区不存在");
  });
}

export async function renameCommunity(u: ServiceUser, id: string, communityName: string) {
  assertAdmin(u);
  const n = name(communityName, "社区名称");
  await db.transaction(async (tx) => {
    await lockCommunityNames(tx);
    const existing = await tx.select({ id: community.id, name: community.name }).from(community);
    if (existing.some((t) => t.id !== id && communityExactKey(t.name) === communityExactKey(n))) {
      throw new ServiceError(`社区「${n}」已存在`);
    }
    // The community's own aliases move with it, so a new name that only
    // differs in case from one of them (HiSPARK vs the alias Hispark) is not
    // a conflict with another community.
    const aliases = await tx
      .select({ communityId: communityAlias.communityId, alias: communityAlias.alias })
      .from(communityAlias);
    if (
      aliases.some(
        (a) => a.communityId !== id && communityExactKey(a.alias) === communityExactKey(n),
      )
    ) {
      throw new ServiceError(`名称「${n}」已是社区别名`);
    }
    await unique(
      () => tx.update(community).set({ name: n }).where(eq(community.id, id)),
      `社区「${n}」已存在`,
    );
  });
}

async function communityOptions(tx: Executor): Promise<NamedOption[]> {
  const teams = await tx.select({ id: community.id, name: community.name }).from(community);
  const aliases = await tx
    .select({ communityId: communityAlias.communityId, alias: communityAlias.alias })
    .from(communityAlias);
  return teams.map((team) => ({
    ...team,
    aliases: aliases.filter((alias) => alias.communityId === team.id).map((alias) => alias.alias),
  }));
}

/**
 * Drop stored team mappings an alias change made stale. Only raw values the
 * changed aliases are spelled like, and which resolve to one team afterwards,
 * go: a value that stays ambiguous keeps its manual mapping. Re-resolving
 * every mapping without the sheet's real source names would instead erase
 * manual choices saved precisely because several spellings folded together.
 */
async function removeStaleAliasCommunityMappings(
  tx: Executor,
  teamsWithoutChanged: NamedOption[],
  teamsAfter: NamedOption[],
  aliases: string[],
) {
  if (aliases.length === 0) return;
  const templates = await tx
    .select({ communityId: mappingTemplate.communityId, values: mappingTemplate.values })
    .from(mappingTemplate);
  for (const template of templates) {
    const team = template.values.team;
    if (!team) continue;
    const stale = new Set(staleCommunityMappings(team, teamsWithoutChanged, teamsAfter, aliases));
    const kept = Object.fromEntries(Object.entries(team).filter(([raw]) => !stale.has(raw)));
    if (Object.keys(kept).length === Object.keys(team).length) continue;
    const next = { ...template.values };
    if (Object.keys(kept).length === 0) delete next.team;
    else next.team = kept;
    await tx
      .update(mappingTemplate)
      .set({ values: next })
      .where(eq(mappingTemplate.communityId, template.communityId));
  }
}

export async function addCommunityAliasesInTransaction(
  tx: Executor,
  entries: { communityId: string; alias: string }[],
) {
  if (entries.length === 0) return { created: [] as (typeof communityAlias.$inferSelect)[] };
  await lockCommunityNames(tx);
  const teams = await tx.select({ id: community.id, name: community.name }).from(community);
  const teamIds = new Set(teams.map((t) => t.id));
  const teamKeys = new Set(teams.map((t) => communityExactKey(t.name)));
  const aliases = await tx
    .select({ communityId: communityAlias.communityId, alias: communityAlias.alias })
    .from(communityAlias);
  const owners = new Map(aliases.map((a) => [communityExactKey(a.alias), a.communityId]));
  const toCreate: { communityId: string; alias: string; aliasKey: string }[] = [];
  for (const entry of entries) {
    if (!teamIds.has(entry.communityId)) throw new ServiceError("社区不存在");
    const a = name(entry.alias, "社区别名", 80);
    const key = communityExactKey(a);
    if (teamKeys.has(key)) throw new ServiceError(`社区「${a}」已存在`);
    const owner = owners.get(key);
    if (owner && owner !== entry.communityId) throw new ServiceError(`别名「${a}」已存在`);
    if (owner === entry.communityId) continue;
    owners.set(key, entry.communityId);
    toCreate.push({ communityId: entry.communityId, alias: a, aliasKey: key });
  }
  const inserted: (typeof communityAlias.$inferSelect)[] =
    toCreate.length === 0
      ? []
      : await unique(
          () => tx.insert(communityAlias).values(toCreate).returning(),
          "社区别名已存在",
        );
  // Cleanup follows the rows actually created: a rejected duplicate adds
  // nothing, so its error must leave the stored mappings untouched. The
  // table now includes the new aliases, which is what the next import sees;
  // the table without them is the baseline the mappings were saved against.
  const teamsAfter = await communityOptions(tx);
  const created = new Set(inserted.map((row) => row.alias));
  const teamsWithoutChanged = teamsAfter.map((team) => ({
    ...team,
    aliases: (team.aliases ?? []).filter((alias) => !created.has(alias)),
  }));
  await removeStaleAliasCommunityMappings(
    tx,
    teamsWithoutChanged,
    teamsAfter,
    inserted.map((row) => row.alias),
  );
  return { created: inserted };
}

export async function addCommunityAliases(
  u: ServiceUser,
  entries: { communityId: string; alias: string }[],
) {
  assertAdmin(u);
  return db.transaction((tx) => addCommunityAliasesInTransaction(tx, entries));
}

export async function addCommunityAlias(u: ServiceUser, communityId: string, alias: string) {
  const result = await addCommunityAliases(u, [{ communityId, alias }]);
  if (result.created.length === 0) throw new ServiceError(`别名「${alias.trim()}」已存在`);
  return result.created[0];
}

export async function removeCommunityAlias(u: ServiceUser, aliasId: string) {
  assertAdmin(u);
  await db.transaction(async (tx) => {
    await lockCommunityNames(tx);
    // Deleting an alias never makes a stored mapping stale: with the alias
    // gone, a value it used to route either resolves to nothing (the manual
    // mapping is then the only thing routing it) or already resolved without
    // it. Only adding or reassigning an alias can outdate a manual choice.
    await tx.delete(communityAlias).where(eq(communityAlias.id, aliasId));
  });
}

export async function createProductLine(u: ServiceUser, productLineName: string) {
  assertAdmin(u);
  const n = name(productLineName, "产品线名称");
  return db.transaction(async (tx) => {
    await lockProductLineNames(tx);
    const existing = await tx.select({ name: productLine.name }).from(productLine);
    if (existing.some((t) => communityExactKey(t.name) === communityExactKey(n))) {
      throw new ServiceError(`产品线「${n}」已存在`);
    }
    return unique(
      () => tx.insert(productLine).values({ name: n }).returning(),
      `产品线「${n}」已存在`,
    );
  });
}

export async function renameProductLine(u: ServiceUser, id: string, productLineName: string) {
  assertAdmin(u);
  const n = name(productLineName, "产品线名称");
  await db.transaction(async (tx) => {
    await lockProductLineNames(tx);
    const existing = await tx
      .select({ id: productLine.id, name: productLine.name })
      .from(productLine);
    if (!existing.some((t) => t.id === id)) throw new ServiceError("产品线不存在");
    if (existing.some((t) => t.id !== id && communityExactKey(t.name) === communityExactKey(n))) {
      throw new ServiceError(`产品线「${n}」已存在`);
    }
    await unique(
      () => tx.update(productLine).set({ name: n }).where(eq(productLine.id, id)),
      `产品线「${n}」已存在`,
    );
  });
}

/** Adds a member by AtomGit login. The person must have signed in to Curia once. */
export async function addCommunityMember(
  u: ServiceUser,
  communityId: string,
  login: string,
  isLiaison: boolean,
) {
  assertAdmin(u);
  const l = login.trim().replace(/^@/, "").toLowerCase();
  if (!l) throw new ServiceError("请填写 AtomGit 用户名");
  const [found] = await db
    .select({ id: user.id })
    .from(user)
    .where(sql`lower(${user.login}) = ${l}`);
  if (!found) throw new ServiceError(`找不到用户 @${l}，请让对方先登录一次 Curia`);
  await db
    .insert(communityMember)
    .values({ communityId, userId: found.id, isLiaison })
    .onConflictDoUpdate({
      target: [communityMember.communityId, communityMember.userId],
      set: { isLiaison },
    });
}

export async function setLiaison(
  u: ServiceUser,
  communityId: string,
  userId: string,
  isLiaison: boolean,
) {
  assertAdmin(u);
  await db
    .update(communityMember)
    .set({ isLiaison })
    .where(and(eq(communityMember.communityId, communityId), eq(communityMember.userId, userId)));
}

export async function removeCommunityMember(u: ServiceUser, communityId: string, userId: string) {
  assertAdmin(u);
  await db
    .delete(communityMember)
    .where(and(eq(communityMember.communityId, communityId), eq(communityMember.userId, userId)));
}

// ---------------------------------------------------------------------------
// Dev teams

export interface DevTeamInput {
  name: string;
  repo: string;
  capacityPerRelease: number;
}

function parseRepo(repo: string): { repoOwner: string; repoName: string } {
  const m = /^([\w.-]+)\/([\w.-]+)$/.exec(repo.trim());
  if (!m) throw new ServiceError("仓库格式应为 owner/repo");
  return { repoOwner: m[1], repoName: m[2] };
}

function capacity(n: number): number {
  if (!Number.isFinite(n) || n <= 0 || n > 1000)
    throw new ServiceError("每版本容量需为正数（人周）");
  return n;
}

export async function saveDevTeam(u: ServiceUser, id: string | null, input: DevTeamInput) {
  assertAdmin(u);
  const values = {
    name: name(input.name, "团队名称"),
    ...parseRepo(input.repo),
    capacityPerRelease: capacity(input.capacityPerRelease),
  };
  await unique(
    () =>
      id
        ? db.update(devTeam).set(values).where(eq(devTeam.id, id))
        : db.insert(devTeam).values(values),
    `开发团队「${values.name}」已存在`,
  );
}

export async function setDevTeamArchived(u: ServiceUser, id: string, archived: boolean) {
  assertAdmin(u);
  await db.update(devTeam).set({ archived }).where(eq(devTeam.id, id));
}

// ---------------------------------------------------------------------------
// Roles

export async function setUserRoles(u: ServiceUser, userId: string, roles: Role[]) {
  assertAdmin(u);
  const clean = [...new Set(roles.filter((r) => ROLES.includes(r)))];
  if (userId === u.id && !clean.includes("admin")) {
    // Never let the last admin lock everyone out.
    const [{ admins }] = await db
      .select({ admins: sql<number>`count(*)::int` })
      .from(user)
      .where(and(sql`'admin' = any(${user.roles})`, ne(user.id, u.id)));
    if (admins === 0) throw new ServiceError("不能移除最后一位管理员的管理员角色");
  }
  await db.update(user).set({ roles: clean }).where(eq(user.id, userId));
}

// ---------------------------------------------------------------------------
// Releases

const ISO = /^\d{4}-\d{2}-\d{2}$/;

export async function createRelease(u: ServiceUser, releaseName: string, releaseDate: string) {
  assertPlanner(u);
  const n = name(releaseName, "版本号", 30);
  if (!ISO.test(releaseDate)) throw new ServiceError("请填写发布日期");
  return unique(
    () => db.insert(release).values({ name: n, releaseDate }).returning(),
    `版本「${n}」已存在`,
  );
}

export async function updateRelease(
  u: ServiceUser,
  id: string,
  patch: { releaseDate?: string; status?: ReleaseStatus },
) {
  assertPlanner(u);
  if (patch.releaseDate !== undefined && !ISO.test(patch.releaseDate)) {
    throw new ServiceError("请填写发布日期");
  }
  if (patch.status && !RELEASE_STATUSES.includes(patch.status)) throw new ServiceError("未知状态");
  await db.transaction(async (tx) => {
    await tx.update(release).set(patch).where(eq(release.id, id));
    if (patch.status === "released") {
      // Requirements whose issues are all closed become 已交付 now.
      const scheduled = await tx
        .select({ id: requirement.id })
        .from(requirement)
        .where(and(eq(requirement.releaseId, id), eq(requirement.status, "scheduled")));
      for (const r of scheduled) {
        await enqueueJob(tx, "delivery.check", { requirementId: r.id }, `delivery.check:${r.id}`);
      }
    }
    if (patch.releaseDate) {
      // Milestone due dates follow the release date.
      await enqueueJob(tx, "atomgit.release", { releaseId: id }, `atomgit.release:${id}`);
    }
  });
}
