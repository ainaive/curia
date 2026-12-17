/**
 * Administration: teams, liaisons, dev teams, user roles and releases.
 * Callers pass the signed-in user; every function re-checks permissions.
 */
import { and, eq, ne, sql } from "drizzle-orm";
import { db, type Executor } from "@/db";
import { devTeam, release, requestingTeam, requirement, teamMember, user } from "@/db/schema";
import { teamExactKey } from "@/domain/import";
import { RELEASE_STATUSES, ROLES, type ReleaseStatus, type Role } from "@/domain/model";
import { ServiceError, userIsAdmin, userIsRat, type ServiceUser } from "./actor";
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

/** Serializes case-insensitive team-name changes. */
async function lockTeamNames(tx: Executor) {
  await tx.execute(sql`select pg_advisory_xact_lock(4242002)`);
}

// ---------------------------------------------------------------------------
// Requesting teams and membership

export async function createRequestingTeam(u: ServiceUser, teamName: string) {
  assertAdmin(u);
  const n = name(teamName, "团队名称");
  return db.transaction(async (tx) => {
    await lockTeamNames(tx);
    const existing = await tx.select({ name: requestingTeam.name }).from(requestingTeam);
    if (existing.some((t) => teamExactKey(t.name) === teamExactKey(n))) {
      throw new ServiceError(`团队「${n}」已存在`);
    }
    return unique(
      () => tx.insert(requestingTeam).values({ name: n }).returning(),
      `团队「${n}」已存在`,
    );
  });
}

/** Creates teams for several exact names, ignoring case-insensitive duplicates. */
export async function createRequestingTeams(u: ServiceUser, teamNames: string[]) {
  assertAdmin(u);
  const unique = new Map<string, string>();
  for (const raw of teamNames) {
    const n = name(raw, "团队名称");
    const key = teamExactKey(n);
    unique.set(key, unique.get(key) ?? n);
  }
  if (unique.size === 0) throw new ServiceError("请选择要创建的团队");
  return db.transaction(async (tx) => {
    await lockTeamNames(tx);
    const existing = await tx.select({ name: requestingTeam.name }).from(requestingTeam);
    const existingKeys = new Set(existing.map((t) => teamExactKey(t.name)));
    const toCreate = [...unique.entries()]
      .filter(([key]) => !existingKeys.has(key))
      .map(([, teamName]) => teamName);
    if (toCreate.length === 0) return { created: [] as string[] };
    const inserted = await tx
      .insert(requestingTeam)
      .values(toCreate.map((teamName) => ({ name: teamName })))
      .onConflictDoNothing()
      .returning({ name: requestingTeam.name });
    return { created: inserted.map((t) => t.name) };
  });
}

export async function renameRequestingTeam(u: ServiceUser, id: string, teamName: string) {
  assertAdmin(u);
  const n = name(teamName, "团队名称");
  await db.transaction(async (tx) => {
    await lockTeamNames(tx);
    const existing = await tx
      .select({ id: requestingTeam.id, name: requestingTeam.name })
      .from(requestingTeam);
    if (existing.some((t) => t.id !== id && teamExactKey(t.name) === teamExactKey(n))) {
      throw new ServiceError(`团队「${n}」已存在`);
    }
    await unique(
      () => tx.update(requestingTeam).set({ name: n }).where(eq(requestingTeam.id, id)),
      `团队「${n}」已存在`,
    );
  });
}

/** Adds a member by AtomGit login. The person must have signed in to Curia once. */
export async function addTeamMember(
  u: ServiceUser,
  teamId: string,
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
    .insert(teamMember)
    .values({ teamId, userId: found.id, isLiaison })
    .onConflictDoUpdate({
      target: [teamMember.teamId, teamMember.userId],
      set: { isLiaison },
    });
}

export async function setLiaison(
  u: ServiceUser,
  teamId: string,
  userId: string,
  isLiaison: boolean,
) {
  assertAdmin(u);
  await db
    .update(teamMember)
    .set({ isLiaison })
    .where(and(eq(teamMember.teamId, teamId), eq(teamMember.userId, userId)));
}

export async function removeTeamMember(u: ServiceUser, teamId: string, userId: string) {
  assertAdmin(u);
  await db
    .delete(teamMember)
    .where(and(eq(teamMember.teamId, teamId), eq(teamMember.userId, userId)));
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
