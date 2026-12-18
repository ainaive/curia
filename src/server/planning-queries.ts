/** Read models for the review queue, release planning and admin screens. */
import { and, asc, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/db";
import {
  allocation,
  decision,
  devTeam,
  productLine,
  job,
  release,
  community,
  communityAlias,
  requirement,
  communityMember,
  user,
  webhookDelivery,
} from "@/db/schema";
import { requirementCode, type Priority } from "@/domain/model";

const effectivePriority = sql<Priority>`coalesce(${requirement.confirmedPriority}, ${requirement.suggestedPriority})`;

export async function reviewQueue() {
  const submitter = alias(user, "submitter");
  const rows = await db
    .select({
      id: requirement.id,
      seq: requirement.seq,
      title: requirement.title,
      excerpt: sql<string>`left(${requirement.descriptionMd}, 240)`,
      status: requirement.status,
      suggestedPriority: requirement.suggestedPriority,
      suggestedScore: requirement.suggestedScore,
      plusOneCount: requirement.plusOneCount,
      expectedDate: requirement.expectedDate,
      appealUsed: requirement.appealUsed,
      submittedAt: requirement.submittedAt,
      communityName: community.name,
      submitterName: submitter.name,
    })
    .from(requirement)
    .innerJoin(community, eq(community.id, requirement.communityId))
    .innerJoin(submitter, eq(submitter.id, requirement.submitterId))
    .where(eq(requirement.status, "pending_review"))
    .orderBy(
      desc(requirement.suggestedScore),
      desc(requirement.plusOneCount),
      asc(requirement.submittedAt),
    );
  return rows.map((r) => ({ ...r, code: requirementCode(r.seq) }));
}

export async function recentDecisions(days = 14) {
  const since = new Date(Date.now() - days * 86_400_000);
  const rows = await db
    .select({
      id: decision.id,
      outcome: decision.outcome,
      reason: decision.reason,
      conditions: decision.conditions,
      meetingLabel: decision.meetingLabel,
      createdAt: decision.createdAt,
      seq: requirement.seq,
      title: requirement.title,
      deciderName: user.name,
    })
    .from(decision)
    .innerJoin(requirement, eq(requirement.id, decision.requirementId))
    .leftJoin(user, eq(user.id, decision.decidedById))
    .where(gte(decision.createdAt, since))
    .orderBy(desc(decision.createdAt));
  return rows.map((r) => ({ ...r, code: requirementCode(r.seq) }));
}

export async function releasePlan() {
  const [releases, teams, items] = await Promise.all([
    db.select().from(release).orderBy(desc(release.releaseDate)),
    db.select().from(devTeam).where(eq(devTeam.archived, false)).orderBy(devTeam.name),
    db
      .select({
        id: requirement.id,
        seq: requirement.seq,
        title: requirement.title,
        status: requirement.status,
        priority: effectivePriority,
        expectedDate: requirement.expectedDate,
        releaseId: requirement.releaseId,
        communityName: community.name,
      })
      .from(requirement)
      .innerJoin(community, eq(community.id, requirement.communityId))
      .where(inArray(requirement.status, ["scheduled", "delivered"]))
      .orderBy(asc(effectivePriority)),
  ]);
  const allocs = items.length
    ? await db
        .select({
          requirementId: allocation.requirementId,
          devTeamId: allocation.devTeamId,
          devTeamName: devTeam.name,
          isPrimary: allocation.isPrimary,
          effort: allocation.effort,
          issueState: allocation.issueState,
        })
        .from(allocation)
        .innerJoin(devTeam, eq(devTeam.id, allocation.devTeamId))
        .where(
          and(
            eq(allocation.active, true),
            inArray(
              allocation.requirementId,
              items.map((i) => i.id),
            ),
          ),
        )
    : [];

  const byReq = new Map<string, typeof allocs>();
  for (const a of allocs) {
    const list = byReq.get(a.requirementId) ?? [];
    list.push(a);
    byReq.set(a.requirementId, list);
  }
  const withAllocs = items.map((i) => ({
    ...i,
    code: requirementCode(i.seq),
    allocations: (byReq.get(i.id) ?? []).sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary)),
  }));

  /** Person-weeks booked per release and dev team. */
  const load = new Map<string, number>();
  for (const i of withAllocs) {
    for (const a of i.allocations) {
      const key = `${i.releaseId}:${a.devTeamId}`;
      load.set(key, (load.get(key) ?? 0) + a.effort);
    }
  }

  return {
    releases: releases.map((r) => ({
      ...r,
      items: withAllocs.filter((i) => i.releaseId === r.id),
      totalEffort: withAllocs
        .filter((i) => i.releaseId === r.id)
        .reduce((s, i) => s + i.allocations.reduce((t, a) => t + a.effort, 0), 0),
    })),
    teams,
    load: (releaseId: string, devTeamId: string) => load.get(`${releaseId}:${devTeamId}`) ?? 0,
  };
}

export async function acceptedPool() {
  const rows = await db
    .select({
      id: requirement.id,
      seq: requirement.seq,
      title: requirement.title,
      priority: effectivePriority,
      expectedDate: requirement.expectedDate,
      plusOneCount: requirement.plusOneCount,
      communityName: community.name,
    })
    .from(requirement)
    .innerJoin(community, eq(community.id, requirement.communityId))
    .where(eq(requirement.status, "accepted"))
    .orderBy(asc(effectivePriority), asc(requirement.expectedDate));
  return rows.map((r) => ({ ...r, code: requirementCode(r.seq) }));
}

export async function communitiesWithMembers() {
  const [teams, members, aliases] = await Promise.all([
    db
      .select({
        id: community.id,
        name: community.name,
        archived: community.archived,
        createdAt: community.createdAt,
        productLineId: community.productLineId,
        productLineName: productLine.name,
      })
      .from(community)
      .innerJoin(productLine, eq(productLine.id, community.productLineId))
      .orderBy(community.name),
    db
      .select({
        communityId: communityMember.communityId,
        userId: user.id,
        name: user.name,
        login: user.login,
        isLiaison: communityMember.isLiaison,
      })
      .from(communityMember)
      .innerJoin(user, eq(user.id, communityMember.userId))
      .orderBy(desc(communityMember.isLiaison), user.name),
    db
      .select({
        id: communityAlias.id,
        communityId: communityAlias.communityId,
        alias: communityAlias.alias,
      })
      .from(communityAlias)
      .orderBy(communityAlias.alias),
  ]);
  return teams.map((t) => ({
    ...t,
    members: members.filter((m) => m.communityId === t.id),
    aliases: aliases.filter((a) => a.communityId === t.id),
  }));
}

export async function usersWithTeams() {
  const [users, memberships] = await Promise.all([
    db
      .select({
        id: user.id,
        name: user.name,
        login: user.login,
        roles: user.roles,
        createdAt: user.createdAt,
      })
      .from(user)
      .orderBy(user.name),
    db
      .select({
        userId: communityMember.userId,
        communityName: community.name,
        isLiaison: communityMember.isLiaison,
      })
      .from(communityMember)
      .innerJoin(community, eq(community.id, communityMember.communityId)),
  ]);
  return users.map((u) => ({
    ...u,
    teams: memberships.filter((m) => m.userId === u.id),
  }));
}

export async function syncHealth() {
  const [counts, failed, deliveries] = await Promise.all([
    db
      .select({ status: job.status, n: sql<number>`count(*)::int` })
      .from(job)
      .groupBy(job.status),
    db
      .select()
      .from(job)
      .where(inArray(job.status, ["failed", "pending"]))
      .orderBy(desc(job.updatedAt))
      .limit(20),
    db.select().from(webhookDelivery).orderBy(desc(webhookDelivery.receivedAt)).limit(10),
  ]);
  return {
    counts: Object.fromEntries(counts.map((c) => [c.status, c.n])) as Record<string, number>,
    jobs: failed,
    deliveries,
  };
}
