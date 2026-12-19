import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { db } from "@/db";
import { community, communityMember } from "@/db/schema";
import type { Role } from "@/domain/model";
import type { UserActor } from "@/domain/workflow";
import { auth } from "./auth";

export interface CurrentUser {
  id: string;
  name: string;
  login: string | null;
  image: string | null;
  roles: Role[];
  teams: { id: string; name: string; isLiaison: boolean }[];
}

/** Authoritative session lookup (hits Postgres). Deduped per request. */
export const getSession = cache(async () => auth.api.getSession({ headers: await headers() }));

/** The signed-in user with roles and team memberships, or null. */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const session = await getSession();
  if (!session) return null;
  const u = session.user as typeof session.user & {
    login?: string | null;
    roles?: Role[] | null;
  };
  const teams = await db
    .select({ id: community.id, name: community.name, isLiaison: communityMember.isLiaison })
    .from(communityMember)
    .innerJoin(community, eq(community.id, communityMember.communityId))
    .where(eq(communityMember.userId, u.id))
    .orderBy(community.name);
  return {
    id: u.id,
    name: u.name,
    login: u.login ?? null,
    image: u.image ?? null,
    roles: u.roles ?? [],
    teams,
  };
});

/**
 * Guard for pages and server actions. Layouts do NOT protect server actions,
 * so every action calls this itself and takes the user from the session,
 * never from client input.
 */
export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}

/** Admin-only surfaces 404 for everyone else so they are never advertised. */
export async function requireAdmin(): Promise<CurrentUser> {
  const user = await requireUser();
  if (!user.roles.includes("admin")) notFound();
  return user;
}

export function toActor(user: CurrentUser): UserActor {
  return {
    kind: "user",
    id: user.id,
    roles: user.roles,
    liaisonCommunityIds: user.teams.filter((t) => t.isLiaison).map((t) => t.id),
  };
}

export function isRatUser(user: CurrentUser): boolean {
  return user.roles.includes("rat") || user.roles.includes("rat_chair");
}

export function isLiaisonUser(user: CurrentUser): boolean {
  return user.teams.some((t) => t.isLiaison);
}

/** One-line role description shown under the user's name, e.g. "RAT 成员 · 平台架构部". */
export function roleSummary(user: CurrentUser): string {
  const role = user.roles.includes("rat_chair")
    ? "RAT 主持人"
    : user.roles.includes("rat")
      ? "RAT 成员"
      : user.roles.includes("admin")
        ? "管理员"
        : isLiaisonUser(user)
          ? "社区接口人"
          : "提交人";
  const team = user.teams[0]?.name;
  return team ? `${role} · ${team}` : role;
}
