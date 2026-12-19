/**
 * Demo data for trying Curia out on a live deployment, created and removed
 * by an admin from 系统设置. Its teams, people and releases have `demo-` ids.
 * The requirements are played through the real services, so their history,
 * decisions, +1s and notifications look exactly like real use, and they have
 * ordinary ids: clearing finds them by demo team or demo submitter.
 *
 * Demo people have no AtomGit account, so they can never sign in, and their
 * `@users.noreply.curia` addresses are never emailed.
 */
import { and, count, eq, inArray, like, notInArray, or, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  attachment,
  importJob,
  job,
  productLine,
  plusOne,
  release,
  community,
  communityAlias,
  requirement,
  communityMember,
  user,
} from "@/db/schema";
import { communityExactKey } from "@/domain/import";
import { lockCommunityNames, lockProductLineNames } from "./admin";
import { deleteBlobs } from "@/storage/blob";
import { actorFor, ServiceError, userIsAdmin, type ServiceUser } from "./actor";
import {
  DEMO_PEOPLE,
  DEMO_RELEASES,
  DEMO_TEAMS,
  demoRequirements,
  type DemoPerson,
  type DemoPersonKey,
  type DemoTeamKey,
} from "./demo-data";
import { today } from "./queries";
import {
  addComment,
  createRequirement,
  recountPlusOnes,
  togglePlusOne,
  transitionRequirement,
} from "./requirements";

const DEMO_LINE_ID = "demo-product-line";
const communityId = (key: DemoTeamKey) => `demo-team-${key}`;
const userId = (key: DemoPersonKey) => `demo-user-${key}`;
const releaseId = (key: string) => `demo-release-${key}`;

export const DEMO_TEAM_IDS = (Object.keys(DEMO_TEAMS) as DemoTeamKey[]).map(communityId);

function assertAdmin(u: ServiceUser) {
  if (!userIsAdmin(u)) throw new ServiceError("仅管理员可执行此操作");
}

/** ISO date `offset` days from today (Beijing time, like the rest of Curia). */
function day(offset: number): string {
  const d = new Date(`${today()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

function serviceUser(key: DemoPersonKey): ServiceUser {
  const p: DemoPerson = DEMO_PEOPLE[key];
  return {
    id: userId(key),
    name: p.name,
    roles: p.roles ?? [],
    teams: p.team ? [{ id: communityId(p.team), isLiaison: Boolean(p.liaison) }] : [],
  };
}

export async function demoDataStatus() {
  const [teams] = await db
    .select({ n: count() })
    .from(community)
    .where(inArray(community.id, DEMO_TEAM_IDS));
  const [reqs] = await db
    .select({ n: count() })
    .from(requirement)
    .where(inArray(requirement.communityId, DEMO_TEAM_IDS));
  return { present: teams.n > 0, teams: teams.n, requirements: reqs.n };
}

export async function seedDemoData(admin: ServiceUser): Promise<{ requirements: number }> {
  assertAdmin(admin);
  if ((await demoDataStatus()).present) throw new ServiceError("演示数据已存在，请先清除");

  const people = Object.keys(DEMO_PEOPLE) as DemoPersonKey[];
  await db.transaction(async (tx) => {
    // Demo team names share the team/alias namespace: an admin may have
    // registered one as an alias, which would make that spelling ambiguous
    // on import. Check under the same lock the name mutations use.
    await lockCommunityNames(tx);
    const names = Object.values(DEMO_TEAMS);
    // One connection per transaction: read one after the other.
    const teams = await tx.select({ name: community.name }).from(community);
    const aliases = await tx.select({ alias: communityAlias.alias }).from(communityAlias);
    const taken = new Set([
      ...teams.map((t) => communityExactKey(t.name)),
      ...aliases.map((a) => communityExactKey(a.alias)),
    ]);
    if (names.some((name) => taken.has(communityExactKey(name)))) {
      throw new ServiceError("演示社区名称已被社区或别名占用，请先重命名后再生成");
    }
    await lockProductLineNames(tx);
    // A real community may still use the line from a previous demo.
    const lines = await tx.select().from(productLine);
    if (!lines.some((line) => line.id === DEMO_LINE_ID)) {
      if (lines.some((line) => line.name === "演示产品线")) {
        throw new ServiceError("产品线「演示产品线」已存在，请先重命名后再生成演示数据");
      }
      await tx.insert(productLine).values({ id: DEMO_LINE_ID, name: "演示产品线" });
    }
    await tx.insert(community).values(
      (Object.entries(DEMO_TEAMS) as [DemoTeamKey, string][]).map(([key, name]) => ({
        id: communityId(key),
        name,
        productLineId: DEMO_LINE_ID,
      })),
    );
    await tx.insert(user).values(
      people.map((key) => ({
        id: userId(key),
        name: DEMO_PEOPLE[key].name,
        email: `demo-${key}@users.noreply.curia`,
        login: `demo-${key}`,
        roles: (DEMO_PEOPLE[key] as DemoPerson).roles ?? [],
      })),
    );
    await tx.insert(communityMember).values(
      people.flatMap((key) => {
        const p: DemoPerson = DEMO_PEOPLE[key];
        return p.team
          ? [
              {
                communityId: communityId(p.team),
                userId: userId(key),
                isLiaison: Boolean(p.liaison),
              },
            ]
          : [];
      }),
    );
    await tx
      .insert(release)
      .values(
        DEMO_RELEASES.map((r) => ({
          id: releaseId(r.key),
          name: r.name,
          releaseDate: day(r.inDays),
        })),
      )
      .onConflictDoNothing();
  });

  const ids = new Map<string, string>();
  const scripts = demoRequirements(day);
  for (const script of scripts) {
    const submitter = serviceUser(script.by);
    const { id } = await createRequirement(
      submitter,
      {
        ...script.input,
        communityId: communityId(script.team),
        watcherIds: (script.watchers ?? []).map(userId),
      },
      { submit: true, onBehalfOf: script.onBehalfOf ?? null },
    );
    ids.set(script.key, id);

    for (const step of script.steps) {
      switch (step.kind) {
        case "action":
          await transitionRequirement(actorFor(serviceUser(step.by)), id, step.action);
          break;
        case "duplicate":
          await transitionRequirement(actorFor(serviceUser(step.by)), id, {
            type: "decide",
            outcome: "duplicate",
            reason: step.reason,
            duplicateOfId: ids.get(step.of)!,
          });
          break;
        case "comment":
          await addComment(serviceUser(step.by), id, step.body);
          break;
        case "plusOne":
          for (const by of step.by) await togglePlusOne(serviceUser(by), id);
          break;
      }
    }
  }

  // Played in a few seconds, each history is stretched over its `daysAgo`
  // so lists, timelines and overdue flags look like weeks of real use.
  for (const script of scripts) {
    await backdate(ids.get(script.key)!, script.daysAgo);
  }
  return { requirements: scripts.length };
}

/**
 * Maps every timestamp of one requirement linearly from "the few seconds it
 * took to seed" onto "`daysAgo` days ago until recently", keeping their order.
 */
async function backdate(id: string, daysAgo: number) {
  const span = `${Math.max(daysAgo, 1) * 0.9} days`;
  await db.execute(sql`
    with bounds as (
      select r.created_at as t0,
        greatest(
          r.created_at + interval '1 millisecond',
          (select max(created_at) from requirement_event where requirement_id = r.id),
          (select max(created_at) from comment where requirement_id = r.id),
          (select max(created_at) from plus_one where requirement_id = r.id)
        ) as t1,
        now() - ${`${daysAgo} days`}::interval as base
      from requirement r where r.id = ${id}
    ),
    k as (
      select t0, base,
        (extract(epoch from ${span}::interval) / extract(epoch from (t1 - t0)))::float8 as scale
      from bounds
    ),
    e as (
      update requirement_event set created_at = k.base + (created_at - k.t0) * k.scale
      from k where requirement_id = ${id}
    ),
    d as (
      update decision set created_at = k.base + (created_at - k.t0) * k.scale
      from k where requirement_id = ${id}
    ),
    c as (
      update comment set created_at = k.base + (created_at - k.t0) * k.scale,
        updated_at = k.base + (created_at - k.t0) * k.scale
      from k where requirement_id = ${id}
    ),
    p as (
      update plus_one set created_at = k.base + (created_at - k.t0) * k.scale
      from k where requirement_id = ${id}
    ),
    n as (
      update notification set created_at = k.base + (created_at - k.t0) * k.scale
      from k where requirement_id = ${id}
    )
    -- submitted_at comes from the app clock, not the database's, and at this
    -- scale a sub-millisecond skew moves it by days, so it follows the
    -- (database-stamped) submit event instead.
    update requirement set
      created_at = k.base,
      submitted_at = (
        select k.base + (min(ev.created_at) - k.t0) * k.scale
        from requirement_event ev
        where ev.requirement_id = ${id} and ev.action = 'submit'
      ),
      updated_at = k.base + ${span}::interval
    from k where requirement.id = ${id}`);
}

/**
 * Removes the demo data set, including anything real users filed under the
 * demo teams while trying it out. Issues already created on AtomGit stay.
 */
export async function clearDemoData(
  admin: ServiceUser,
  deleteFiles: (urls: string[]) => Promise<void> = deleteBlobs,
): Promise<{ requirements: number }> {
  assertAdmin(admin);
  const { removed, files } = await db.transaction(async (tx) => {
    await lockCommunityNames(tx);
    await lockProductLineNames(tx);
    // A demo requirement an admin moved to a real team is still demo data, and
    // its demo submitter could not be deleted while it remained.
    const reqs = await tx
      .select({ id: requirement.id })
      .from(requirement)
      .where(
        or(
          inArray(requirement.communityId, DEMO_TEAM_IDS),
          like(requirement.submitterId, "demo-user-%"),
        ),
      );
    const reqIds = reqs.map((r) => r.id);
    let files: string[] = [];
    if (reqIds.length > 0) {
      files = (
        await tx
          .select({ url: attachment.url })
          .from(attachment)
          .where(inArray(attachment.requirementId, reqIds))
      ).map((a) => a.url);
      await tx
        .delete(job)
        .where(
          and(
            inArray(job.status, ["pending", "failed"]),
            inArray(sql<string>`${job.payload}->>'requirementId'`, reqIds),
          ),
        );
      // Cascades to history, decisions, comments, +1s, watchers, attachments,
      // allocations, related links and notifications.
      await tx.delete(requirement).where(inArray(requirement.id, reqIds));
    }
    await tx.delete(importJob).where(inArray(importJob.communityId, DEMO_TEAM_IDS));
    await tx.delete(community).where(inArray(community.id, DEMO_TEAM_IDS));

    // Keep a demo line referenced by real communities or legacy 0005 rows.
    await tx
      .delete(productLine)
      .where(
        and(
          eq(productLine.id, DEMO_LINE_ID),
          sql`not exists (select 1 from ${community} where ${community.productLineId} = ${DEMO_LINE_ID})`,
          sql`not exists (select 1 from ${requirement} where ${requirement.legacyProductLineId} = ${DEMO_LINE_ID})`,
        ),
      );

    // A demo release that a real requirement was scheduled into stays.
    const inUse = tx
      .select({ id: requirement.releaseId })
      .from(requirement)
      .where(like(requirement.releaseId, "demo-release-%"));
    await tx
      .delete(release)
      .where(and(like(release.id, "demo-release-%"), notInArray(release.id, inUse)));

    // A demo requirement merged into a real one as a duplicate handed it the
    // demo people's +1s, which go with them, so those counts are redone.
    const merged = await tx
      .selectDistinct({ id: plusOne.requirementId })
      .from(plusOne)
      .where(like(plusOne.userId, "demo-user-%"));
    await tx.delete(user).where(like(user.id, "demo-user-%"));
    for (const m of merged) await recountPlusOnes(tx, m.id);

    // Real data then starts at CUR-0001, as if the demo had never happened.
    const [left] = await tx.select({ n: count() }).from(requirement);
    if (left.n === 0) {
      await tx.execute(sql`alter table requirement alter column seq restart with 1`);
    }
    // Nothing stops one stored file being attached twice, and a real
    // attachment that shares it must keep it.
    const shared =
      files.length > 0
        ? await tx
            .select({ url: attachment.url })
            .from(attachment)
            .where(inArray(attachment.url, files))
        : [];
    const kept = new Set(shared.map((a) => a.url));
    return { removed: reqIds.length, files: files.filter((url) => !kept.has(url)) };
  });
  // Only once the rows are gone for good: a rollback must not lose files.
  await deleteFiles(files);
  return { requirements: removed };
}
