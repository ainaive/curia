/**
 * Read side for pages. Everything here is per-request (no "use cache"): the
 * data changes on every decision and users expect to see it immediately.
 */
import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  lt,
  ne,
  notInArray,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/db";
import {
  allocation,
  attachment,
  comment,
  decision,
  devTeam,
  plusOne,
  productLine,
  relatedRequirement,
  release,
  community,
  requirement,
  requirementEvent,
  communityMember,
  user,
  watcher,
} from "@/db/schema";
import {
  CLOSED_STATUSES,
  parseRequirementCode,
  PRIORITIES,
  requirementCode,
  STATUSES,
  type Priority,
  type Status,
} from "@/domain/model";
import type { ServiceUser } from "./actor";

export const LIST_TABS = ["all", "mine", "team", "confirm", "review", "overdue"] as const;
export type ListTab = (typeof LIST_TABS)[number];
export const LIST_SORTS = ["updated", "created", "expected", "plusone", "priority"] as const;
export type ListSort = (typeof LIST_SORTS)[number];
export const PAGE_SIZE = 20;
const EXPORT_LIMIT = 5000;

export interface ListFilters {
  tab: ListTab;
  status: Status[];
  communityId: string | null;
  productLineId: string | null;
  devTeamId: string | null;
  priority: Priority | null;
  q: string;
  from: string | null;
  to: string | null;
  sort: ListSort;
  page: number;
}

type Params = Record<string, string | string[] | undefined>;

function first(v: string | string[] | undefined): string {
  return (Array.isArray(v) ? v[0] : v)?.trim() ?? "";
}
function oneOf<T extends string>(v: string, allowed: readonly T[], fallback: T): T {
  return (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
}
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Parses list filters from the URL; anything malformed falls back to defaults. */
export function parseListFilters(params: Params): ListFilters {
  const statusRaw = params.status;
  const statuses = (Array.isArray(statusRaw) ? statusRaw : statusRaw ? statusRaw.split(",") : [])
    .map((s) => s.trim())
    .filter((s): s is Status => (STATUSES as readonly string[]).includes(s));
  const priority = first(params.priority);
  const from = first(params.from);
  const to = first(params.to);
  return {
    tab: oneOf(first(params.tab), LIST_TABS, "all"),
    status: statuses,
    communityId: first(params.team) || null,
    productLineId: first(params.product) || null,
    devTeamId: first(params.devTeam) || null,
    priority: (PRIORITIES as readonly string[]).includes(priority) ? (priority as Priority) : null,
    q: first(params.q).slice(0, 100),
    from: DATE.test(from) ? from : null,
    to: DATE.test(to) ? to : null,
    sort: oneOf(first(params.sort), LIST_SORTS, "updated"),
    page: Math.max(1, Math.min(10_000, Number.parseInt(first(params.page), 10) || 1)),
  };
}

export function today(): string {
  // Curia's users are in China; "today" for overdue checks follows Beijing time.
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(new Date());
}

const effectivePriority = sql<Priority>`coalesce(${requirement.confirmedPriority}, ${requirement.suggestedPriority})`;

function tabCondition(tab: ListTab, u: ServiceUser): SQL | undefined {
  const teamIds = u.teams.map((t) => t.id);
  const liaisonCommunityIds = u.teams.filter((t) => t.isLiaison).map((t) => t.id);
  switch (tab) {
    case "all":
      return undefined;
    case "mine":
      return eq(requirement.submitterId, u.id);
    case "team":
      return teamIds.length ? inArray(requirement.communityId, teamIds) : sql`false`;
    case "confirm":
      return liaisonCommunityIds.length
        ? and(
            eq(requirement.status, "submitted"),
            inArray(requirement.communityId, liaisonCommunityIds),
          )
        : sql`false`;
    case "review":
      return eq(requirement.status, "pending_review");
    case "overdue":
      return and(
        isNotNull(requirement.expectedDate),
        lt(requirement.expectedDate, today()),
        notInArray(requirement.status, [...CLOSED_STATUSES]),
      );
  }
}

/**
 * A requirement that was never submitted (a draft, or a draft its author
 * withdrew) is private to its author. Every submission sets submitted_at.
 */
function visibility(viewerId: string): SQL {
  return or(isNotNull(requirement.submittedAt), eq(requirement.submitterId, viewerId))!;
}

function filterConditions(f: ListFilters): SQL[] {
  const conds: SQL[] = [];
  if (f.status.length) conds.push(inArray(requirement.status, f.status));
  if (f.communityId) conds.push(eq(requirement.communityId, f.communityId));
  if (f.productLineId) conds.push(eq(community.productLineId, f.productLineId));
  if (f.priority) conds.push(sql`${effectivePriority} = ${f.priority}`);
  if (f.from) conds.push(sql`${requirement.expectedDate} >= ${f.from}`);
  if (f.to) conds.push(sql`${requirement.expectedDate} <= ${f.to}`);
  if (f.devTeamId) {
    conds.push(
      sql`exists (select 1 from ${allocation} where ${allocation.requirementId} = ${requirement.id} and ${allocation.devTeamId} = ${f.devTeamId} and ${allocation.active})`,
    );
  }
  if (f.q) {
    const seq = parseRequirementCode(f.q) ?? (/^\d+$/.test(f.q) ? Number(f.q) : null);
    const like = `%${f.q.replace(/[%_\\]/g, "\\$&")}%`;
    conds.push(
      or(
        ilike(requirement.title, like),
        ilike(community.name, like),
        ilike(productLine.name, like),
        ...(seq !== null ? [eq(requirement.seq, seq)] : []),
      )!,
    );
  }
  return conds;
}

function orderBy(sort: ListSort) {
  switch (sort) {
    case "created":
      return [desc(requirement.createdAt)];
    case "expected":
      return [sql`${requirement.expectedDate} asc nulls last`, desc(requirement.updatedAt)];
    case "plusone":
      return [desc(requirement.plusOneCount), desc(requirement.updatedAt)];
    case "priority":
      return [asc(effectivePriority), desc(requirement.updatedAt)];
    case "updated":
      return [desc(requirement.updatedAt)];
  }
}

export async function listRequirements(
  u: ServiceUser,
  f: ListFilters,
  { all = false }: { all?: boolean } = {},
) {
  const where = and(visibility(u.id), tabCondition(f.tab, u), ...filterConditions(f));
  const submitter = alias(user, "submitter");

  const [rows, [{ total }], counts] = await Promise.all([
    db
      .select({
        id: requirement.id,
        seq: requirement.seq,
        title: requirement.title,
        status: requirement.status,
        priority: effectivePriority,
        priorityConfirmed: sql<boolean>`${requirement.confirmedPriority} is not null`,
        expectedDate: requirement.expectedDate,
        plusOneCount: requirement.plusOneCount,
        updatedAt: requirement.updatedAt,
        communityName: community.name,
        productLineName: productLine.name,
        submitterName: submitter.name,
        releaseName: release.name,
      })
      .from(requirement)
      .innerJoin(community, eq(community.id, requirement.communityId))
      .leftJoin(productLine, eq(productLine.id, community.productLineId))
      .innerJoin(submitter, eq(submitter.id, requirement.submitterId))
      .leftJoin(release, eq(release.id, requirement.releaseId))
      .where(where)
      .orderBy(...orderBy(f.sort))
      .limit(all ? EXPORT_LIMIT : PAGE_SIZE)
      .offset(all ? 0 : (f.page - 1) * PAGE_SIZE),
    db
      .select({ total: sql<number>`count(*)::int` })
      .from(requirement)
      .innerJoin(community, eq(community.id, requirement.communityId))
      .leftJoin(productLine, eq(productLine.id, community.productLineId))
      .where(where),
    tabCounts(u),
  ]);
  return {
    rows: rows.map((r) => ({ ...r, code: requirementCode(r.seq) })),
    total,
    counts,
  };
}

export type ListRow = Awaited<ReturnType<typeof listRequirements>>["rows"][number];

/** Every row matching the filters (Excel export), capped at 5000. */
export async function listAllRequirements(u: ServiceUser, f: ListFilters) {
  return (await listRequirements(u, f, { all: true })).rows;
}

export async function tabCounts(u: ServiceUser): Promise<Record<ListTab, number>> {
  const count = (tab: ListTab) =>
    sql<number>`count(*) filter (where ${tabCondition(tab, u) ?? sql`true`})::int`;
  const [row] = await db
    .select({
      all: count("all"),
      mine: count("mine"),
      team: count("team"),
      confirm: count("confirm"),
      review: count("review"),
      overdue: count("overdue"),
    })
    .from(requirement)
    .where(visibility(u.id));
  return row;
}

// ---------------------------------------------------------------------------
// Detail

export async function getRequirementByCode(code: string, viewer: ServiceUser) {
  const seq = parseRequirementCode(code);
  if (seq === null) return null;
  const submitter = alias(user, "submitter");
  const [row] = await db
    .select({
      r: requirement,
      communityName: community.name,
      productLineName: productLine.name,
      submitterName: submitter.name,
      submitterLogin: submitter.login,
      release: release,
    })
    .from(requirement)
    .innerJoin(community, eq(community.id, requirement.communityId))
    .leftJoin(productLine, eq(productLine.id, community.productLineId))
    .innerJoin(submitter, eq(submitter.id, requirement.submitterId))
    .leftJoin(release, eq(release.id, requirement.releaseId))
    .where(eq(requirement.seq, seq));
  if (!row) return null;
  if (!row.r.submittedAt && row.r.submitterId !== viewer.id) return null;
  const id = row.r.id;

  const actor = alias(user, "actor");
  const [
    events,
    decisions,
    comments,
    supporters,
    watching,
    attachments,
    allocations,
    liaisons,
    related,
    duplicateOf,
  ] = await Promise.all([
    db
      .select({ e: requirementEvent, actorName: actor.name })
      .from(requirementEvent)
      .leftJoin(actor, eq(actor.id, requirementEvent.actorId))
      .where(eq(requirementEvent.requirementId, id))
      .orderBy(desc(requirementEvent.createdAt)),
    db
      .select({ d: decision, deciderName: user.name })
      .from(decision)
      .leftJoin(user, eq(user.id, decision.decidedById))
      .where(eq(decision.requirementId, id))
      .orderBy(desc(decision.createdAt)),
    db
      .select({ c: comment, authorName: user.name, authorId: user.id })
      .from(comment)
      .leftJoin(user, eq(user.id, comment.authorId))
      .where(eq(comment.requirementId, id))
      .orderBy(asc(comment.createdAt)),
    db
      .select({ userId: plusOne.userId, name: user.name, communityName: community.name })
      .from(plusOne)
      .innerJoin(user, eq(user.id, plusOne.userId))
      .leftJoin(communityMember, eq(communityMember.userId, plusOne.userId))
      .leftJoin(community, eq(community.id, communityMember.communityId))
      .where(eq(plusOne.requirementId, id)),
    db
      .select({ userId: watcher.userId })
      .from(watcher)
      .where(and(eq(watcher.requirementId, id), eq(watcher.userId, viewer.id))),
    db.select().from(attachment).where(eq(attachment.requirementId, id)),
    db
      .select({ a: allocation, devTeamName: devTeam.name })
      .from(allocation)
      .innerJoin(devTeam, eq(devTeam.id, allocation.devTeamId))
      .where(eq(allocation.requirementId, id))
      .orderBy(desc(allocation.isPrimary), asc(devTeam.name)),
    db
      .select({ id: user.id, name: user.name })
      .from(communityMember)
      .innerJoin(user, eq(user.id, communityMember.userId))
      .where(
        and(
          eq(communityMember.communityId, row.r.communityId),
          eq(communityMember.isLiaison, true),
        ),
      ),
    db
      .select({
        id: requirement.id,
        seq: requirement.seq,
        title: requirement.title,
        status: requirement.status,
      })
      .from(relatedRequirement)
      .innerJoin(requirement, eq(requirement.id, relatedRequirement.relatedId))
      .where(and(eq(relatedRequirement.requirementId, id), visibility(viewer.id))),
    row.r.duplicateOfId
      ? db
          .select({ seq: requirement.seq, title: requirement.title })
          .from(requirement)
          .where(and(eq(requirement.id, row.r.duplicateOfId), visibility(viewer.id)))
      : Promise.resolve([]),
  ]);

  const supporterTeams = new Set(supporters.map((s) => s.communityName).filter(Boolean));
  const uniqueSupporters = [...new Map(supporters.map((s) => [s.userId, s])).values()];

  return {
    ...row.r,
    code: requirementCode(row.r.seq),
    communityName: row.communityName,
    productLineName: row.productLineName,
    submitterName: row.submitterName,
    submitterLogin: row.submitterLogin,
    release: row.release,
    events: events.map((x) => ({ ...x.e, actorName: x.actorName })),
    decisions: decisions.map((x) => ({ ...x.d, deciderName: x.deciderName })),
    comments: comments.map((x) => ({ ...x.c, authorName: x.authorName })),
    supporters: uniqueSupporters,
    supporterCommunityCount: supporterTeams.size,
    hasPlusOned: uniqueSupporters.some((s) => s.userId === viewer.id),
    isWatching: watching.length > 0,
    attachments,
    allocations: allocations.map((x) => ({ ...x.a, devTeamName: x.devTeamName })),
    liaisons,
    related: related.map((r) => ({ ...r, code: requirementCode(r.seq) })),
    duplicateOf: duplicateOf[0]
      ? { code: requirementCode(duplicateOf[0].seq), title: duplicateOf[0].title }
      : null,
  };
}

export type RequirementDetail = NonNullable<Awaited<ReturnType<typeof getRequirementByCode>>>;

/** An attachment, or null when its requirement is someone else's and was never submitted. */
export async function getAttachment(id: string, viewerId: string) {
  const [row] = await db
    .select({ a: attachment })
    .from(attachment)
    .innerJoin(requirement, eq(requirement.id, attachment.requirementId))
    .where(and(eq(attachment.id, id), visibility(viewerId)));
  return row?.a ?? null;
}

// ---------------------------------------------------------------------------
// Reference data

/** Communities with the product line each belongs to, for forms and filters. */
export async function listCommunities() {
  return db
    .select({
      id: community.id,
      name: community.name,
      productLineId: community.productLineId,
      productLineName: productLine.name,
    })
    .from(community)
    .innerJoin(productLine, eq(productLine.id, community.productLineId))
    .where(eq(community.archived, false))
    .orderBy(community.name);
}

export async function listProductLines() {
  return db
    .select({ id: productLine.id, name: productLine.name })
    .from(productLine)
    .orderBy(productLine.name);
}

export async function listDevTeams() {
  return db.select().from(devTeam).where(eq(devTeam.archived, false)).orderBy(devTeam.name);
}

export async function listOpenReleases() {
  return db
    .select()
    .from(release)
    .where(ne(release.status, "released"))
    .orderBy(release.releaseDate);
}

export async function listUsersBrief() {
  return db
    .select({ id: user.id, name: user.name, login: user.login })
    .from(user)
    .orderBy(user.name);
}

/** Candidates for duplicate detection: everything not withdrawn or itself a duplicate. */
export async function similarityCandidates() {
  const rows = await db
    .select({
      id: requirement.id,
      seq: requirement.seq,
      title: requirement.title,
      description: sql<string>`left(${requirement.descriptionMd}, 200)`,
      status: requirement.status,
      plusOneCount: requirement.plusOneCount,
    })
    .from(requirement)
    .where(notInArray(requirement.status, ["withdrawn", "duplicate", "draft"]));
  return rows.map((r) => ({ ...r, code: requirementCode(r.seq) }));
}

/** Liaison names per team, for the "提交后将通知 …" hint. */
export async function liaisonNamesByCommunity(teamIds: string[]) {
  if (teamIds.length === 0) return {};
  const rows = await db
    .select({ communityId: communityMember.communityId, name: user.name })
    .from(communityMember)
    .innerJoin(user, eq(user.id, communityMember.userId))
    .where(and(inArray(communityMember.communityId, teamIds), eq(communityMember.isLiaison, true)));
  const out: Record<string, string[]> = {};
  for (const r of rows) (out[r.communityId] ??= []).push(r.name);
  return out;
}

/**
 * A submitted requirement's id from its code (the duplicate dialog). A code
 * that was never submitted is private, so it isn't found, just like a code
 * that doesn't exist.
 */
export async function findRequirementIdByCode(code: string): Promise<string | null> {
  const seq = parseRequirementCode(code);
  if (seq === null) return null;
  const [row] = await db
    .select({ id: requirement.id })
    .from(requirement)
    .where(and(eq(requirement.seq, seq), isNotNull(requirement.submittedAt)));
  return row?.id ?? null;
}
