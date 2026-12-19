/**
 * Keeps AtomGit in line with Curia's plan, and Curia in line with AtomGit's
 * progress. Every entry point is idempotent reconciliation, so a job can be
 * retried or run twice without creating duplicate issues:
 *
 * - syncRequirement: desired state → AtomGit. For a scheduled requirement,
 *   each active dev-team allocation must have an issue in that team's repo
 *   on the release's milestone; allocations that were dropped (or a whole
 *   unscheduled requirement) get their open issues closed with a comment.
 *   Issues are found again via a hidden marker in their body, never by title.
 * - refreshIssue / reconcile: AtomGit → Curia issue states (webhooks are only
 *   a hint, the reconcile cron catches anything they miss).
 * - checkDelivery: scheduled + release 已发布 + every active issue closed
 *   → 已交付.
 */
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  allocation,
  devTeam,
  release,
  releaseMilestone,
  community,
  requirement,
  requirementEvent,
  syncState,
} from "@/db/schema";
import { requirementCode, type Priority } from "@/domain/model";
import { atomgitConfig, siteUrl } from "@/lib/config";
import { formatEffort } from "@/lib/format";
import { transitionRequirement } from "@/server/requirements";
import { AtomgitClient, splitRepo, type Issue } from "./client";

export function atomgitClient(): AtomgitClient {
  return new AtomgitClient(atomgitConfig.apiUrl, atomgitConfig.botToken);
}

const marker = (kind: "allocation" | "parent", id: string) => `<!-- curia:${kind}:${id} -->`;

function requirementUrl(code: string) {
  return `${siteUrl()}/requirements/${code}`;
}

async function loadPlan(requirementId: string) {
  const [row] = await db
    .select({ r: requirement, communityName: community.name, rel: release })
    .from(requirement)
    .innerJoin(community, eq(community.id, requirement.communityId))
    .leftJoin(release, eq(release.id, requirement.releaseId))
    .where(eq(requirement.id, requirementId));
  if (!row) return null;
  const allocs = await db
    .select({ a: allocation, team: devTeam })
    .from(allocation)
    .innerJoin(devTeam, eq(devTeam.id, allocation.devTeamId))
    .where(eq(allocation.requirementId, requirementId));
  return { ...row, allocs };
}

/** The release's milestone in `repo`, created (or adopted by title) on first use. */
async function ensureMilestone(
  client: AtomgitClient,
  rel: typeof release.$inferSelect,
  repo: string,
): Promise<number> {
  const [known] = await db
    .select()
    .from(releaseMilestone)
    .where(and(eq(releaseMilestone.releaseId, rel.id), eq(releaseMilestone.repo, repo)));
  if (known) return known.milestoneNumber;
  const [owner, name] = splitRepo(repo);
  const existing = (await client.listMilestones(owner, name)).find((m) => m.title === rel.name);
  const milestone =
    existing ??
    (await client.createMilestone(owner, name, {
      title: rel.name,
      dueOn: rel.releaseDate,
      description: `Curia 发布版本 ${rel.name}`,
    }));
  await db
    .insert(releaseMilestone)
    .values({ releaseId: rel.id, repo, milestoneNumber: milestone.number })
    .onConflictDoNothing();
  return milestone.number;
}

async function findByMarker(
  client: AtomgitClient,
  repo: string,
  code: string,
  mark: string,
): Promise<Issue | null> {
  const [owner, name] = splitRepo(repo);
  const issues = await client.listIssues(owner, name, { labels: [code], state: "all" });
  return issues.find((i) => i.body.includes(mark)) ?? null;
}

function childIssueBody(
  plan: NonNullable<Awaited<ReturnType<typeof loadPlan>>>,
  a: (typeof plan.allocs)[number],
  code: string,
) {
  const priority: Priority = plan.r.confirmedPriority ?? plan.r.suggestedPriority;
  const teams = plan.allocs
    .filter((x) => x.a.active)
    .map((x) => `${x.team.name}${x.a.isPrimary ? "（主责）" : ""}`)
    .join("、");
  return [
    `> 由 Curia 同步：[${code} ${plan.r.title}](${requirementUrl(code)})`,
    "",
    `**提出社区**：${plan.communityName} · **优先级**：${priority} · **期望交付**：${plan.r.expectedDate ?? "—"}`,
    `**发布版本**：${plan.rel?.name ?? "—"} · **参与团队**：${teams}`,
    `**本团队工作量**：${formatEffort(a.a.effort)} 人周${a.a.isPrimary ? "（主责团队）" : ""}`,
    "",
    "---",
    "",
    plan.r.descriptionMd || "（无描述）",
    "",
    marker("allocation", a.a.id),
  ].join("\n");
}

export async function syncRequirement(requirementId: string): Promise<void> {
  const plan = await loadPlan(requirementId);
  if (!plan) return;
  const client = atomgitClient();
  const code = requirementCode(plan.r.seq);
  const scheduled = plan.r.status === "scheduled" && plan.rel;
  let created = 0;

  for (const x of plan.allocs) {
    const repo = `${x.team.repoOwner}/${x.team.repoName}`;
    const [owner, name] = splitRepo(repo);
    const wanted = scheduled && x.a.active;

    if (wanted) {
      const milestone = await ensureMilestone(client, plan.rel!, repo);
      const title = `[${code}] ${plan.r.title}`;
      const body = childIssueBody(plan, x, code);
      let issue: Issue | null =
        x.a.issueNumber && x.a.issueRepo === repo
          ? await client.getIssue(owner, name, x.a.issueNumber)
          : await findByMarker(client, repo, code, marker("allocation", x.a.id));
      if (!issue) {
        issue = await client.createIssue(owner, {
          repo: name,
          title,
          body,
          labels: ["curia", code],
          milestone,
        });
        created++;
      } else if (
        issue.milestoneNumber !== milestone ||
        issue.title !== title ||
        issue.body !== body
      ) {
        issue = await client.updateIssue(owner, issue.number, {
          repo: name,
          title,
          body,
          milestone,
        });
      }
      await db
        .update(allocation)
        .set({
          issueRepo: repo,
          issueNumber: issue.number,
          issueUrl: issue.url || null,
          issueState: issue.state,
          issueAssignee: issue.assignee,
          syncedAt: new Date(),
        })
        .where(eq(allocation.id, x.a.id));
    } else if (x.a.issueNumber && x.a.issueRepo && x.a.issueState !== "closed") {
      // Dropped from the plan: close the team's issue with an explanation.
      const issue = await client.getIssue(owner, name, x.a.issueNumber);
      if (issue.state === "open") {
        await client.comment(
          owner,
          name,
          issue.number,
          `Curia：此 Issue 对应的排期已取消或该团队已移出计划（${code}），自动关闭。详情见 ${requirementUrl(code)}`,
        );
        await client.updateIssue(owner, issue.number, {
          repo: name,
          title: issue.title,
          state: "close",
        });
      }
      await db
        .update(allocation)
        .set({ issueState: "closed", syncedAt: new Date() })
        .where(eq(allocation.id, x.a.id));
    }
  }

  if (scheduled && atomgitConfig.parentRepo) {
    await syncParentIssue(client, requirementId, code);
  }
  if (created > 0) {
    await db.insert(requirementEvent).values({
      requirementId,
      action: "atomgit.issues_created",
      data: { count: created },
    });
  }
  await checkDelivery(requirementId);
}

async function syncParentIssue(client: AtomgitClient, requirementId: string, code: string) {
  const plan = await loadPlan(requirementId);
  if (!plan) return;
  const repo = atomgitConfig.parentRepo;
  const [owner, name] = splitRepo(repo);
  const children = plan.allocs
    .filter((x) => x.a.active && x.a.issueNumber)
    .map(
      (x) =>
        `- [${x.a.issueState === "closed" ? "x" : " "}] ${x.team.name}${x.a.isPrimary ? "（主责）" : ""}：${x.a.issueRepo}#${x.a.issueNumber} · ${formatEffort(x.a.effort)} 人周`,
    );
  const title = `[Curia ${code}] ${plan.r.title}`;
  const body = [
    `> Curia 需求 [${code}](${requirementUrl(code)}) 的汇总 Issue，进度以各团队子 Issue 为准。`,
    "",
    `**发布版本**：${plan.rel?.name ?? "—"}（${plan.rel?.releaseDate ?? "—"}）`,
    "",
    "**各团队子 Issue**",
    ...children,
    "",
    marker("parent", requirementId),
  ].join("\n");

  let issue: Issue | null = plan.r.parentIssueNumber
    ? await client.getIssue(owner, name, plan.r.parentIssueNumber)
    : await findByMarker(client, repo, code, marker("parent", requirementId));
  if (!issue) {
    issue = await client.createIssue(owner, { repo: name, title, body, labels: ["curia", code] });
  } else if (issue.body !== body || issue.title !== title) {
    issue = await client.updateIssue(owner, issue.number, { repo: name, title, body });
  }
  await db
    .update(requirement)
    .set({ parentIssueRepo: repo, parentIssueNumber: issue.number })
    .where(eq(requirement.id, requirementId));
}

/** Re-reads one issue (after a webhook) and records state changes. */
export async function refreshIssue(repo: string, number: number): Promise<void> {
  const [x] = await db
    .select({ a: allocation, devTeamName: devTeam.name })
    .from(allocation)
    .innerJoin(devTeam, eq(devTeam.id, allocation.devTeamId))
    .where(and(eq(allocation.issueRepo, repo), eq(allocation.issueNumber, number)));
  if (!x) return; // not a Curia issue
  const [owner, name] = splitRepo(repo);
  const issue = await atomgitClient().getIssue(owner, name, number);
  await applyIssueState(x.a, x.devTeamName, issue);
}

async function applyIssueState(
  a: typeof allocation.$inferSelect,
  devTeamName: string,
  issue: Issue,
) {
  const changed = a.issueState !== issue.state;
  await db
    .update(allocation)
    .set({ issueState: issue.state, issueAssignee: issue.assignee, syncedAt: new Date() })
    .where(eq(allocation.id, a.id));
  if (changed && a.active) {
    await db.insert(requirementEvent).values({
      requirementId: a.requirementId,
      action: issue.state === "closed" ? "atomgit.issue_closed" : "atomgit.issue_reopened",
      data: { team: devTeamName, repo: a.issueRepo, number: a.issueNumber },
    });
    await checkDelivery(a.requirementId);
  }
}

/** How long one repo may keep listing or applying past reconcile's budget before it is cut off. */
const LISTING_GRACE_MS = 60_000;

/**
 * Catches up on anything webhooks missed: per repo, re-reads Curia issues
 * updated since the last run, and re-queues requirements whose issues are
 * still missing.
 *
 * Repos go in order of their last attempt, oldest (or never tried) first,
 * so a run that stops early is picked up by the next. A run always starts
 * at least one repo, and starts no other after `budgetMs`; a repo still
 * listing or applying changes LISTING_GRACE_MS after that is cut off. A repo that fails is
 * reported and keeps its watermark, and the others carry on.
 */
export async function reconcile({ budgetMs = Infinity }: { budgetMs?: number } = {}): Promise<{
  repos: number;
  reconciled: number;
  deferred: number;
  updated: number;
  errors: { repo: string; error: string }[];
}> {
  const deadline = Date.now() + budgetMs;
  const client = atomgitClient();
  const rows = await db
    .select({ a: allocation, devTeamName: devTeam.name })
    .from(allocation)
    .innerJoin(devTeam, eq(devTeam.id, allocation.devTeamId))
    .innerJoin(requirement, eq(requirement.id, allocation.requirementId))
    .where(and(isNotNull(allocation.issueRepo), eq(requirement.status, "scheduled")));
  const byRepo = new Map<string, typeof rows>();
  for (const r of rows) {
    const list = byRepo.get(r.a.issueRepo!) ?? [];
    list.push(r);
    byRepo.set(r.a.issueRepo!, list);
  }
  const lastTried = new Map(
    (await db.select().from(syncState)).map((s) => [s.repo, s.lastAttemptedAt?.getTime() ?? 0]),
  );
  const order = [...byRepo.keys()].sort(
    (a, b) => (lastTried.get(a) ?? 0) - (lastTried.get(b) ?? 0) || a.localeCompare(b),
  );

  let reconciled = 0;
  let updated = 0;
  const errors: { repo: string; error: string }[] = [];
  for (const repo of order) {
    if (reconciled + errors.length > 0 && Date.now() >= deadline) break;
    try {
      updated += await reconcileRepo(client, repo, byRepo.get(repo)!, deadline + LISTING_GRACE_MS);
      reconciled++;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[reconcile] ${repo} failed: ${message}`);
      errors.push({ repo, error: message });
    }
  }
  const deferred = order.length - reconciled - errors.length;
  return { repos: order.length, reconciled, deferred, updated, errors };
}

/** One repo's reconcile step; exported for tests. */
export async function reconcileRepo(
  client: AtomgitClient,
  repo: string,
  list: { a: typeof allocation.$inferSelect; devTeamName: string }[],
  deadline: number,
): Promise<number> {
  const startedAt = new Date();
  // Recorded first, so a failing or slow repo goes to the back of the queue.
  const [state] = await db
    .insert(syncState)
    .values({ repo, lastAttemptedAt: startedAt })
    .onConflictDoUpdate({ target: syncState.repo, set: { lastAttemptedAt: startedAt } })
    .returning();
  const [owner, name] = splitRepo(repo);
  const issues = await client.listIssues(owner, name, {
    labels: ["curia"],
    state: "all",
    updatedAfter: state.lastReconciledAt?.toISOString(),
    deadline,
  });
  const byNumber = new Map(issues.map((i) => [i.number, i]));
  let updated = 0;
  for (const r of list) {
    const issue = byNumber.get(r.a.issueNumber!);
    if (issue && issue.state !== r.a.issueState) {
      // Applying is bounded too. Stopping here keeps the watermark, and the
      // next run skips what was already applied, since those states match.
      if (Date.now() >= deadline) {
        throw new Error(`${repo} 的 Issue 状态未在时限内处理完（已处理 ${updated} 个），下次继续`);
      }
      await applyIssueState(r.a, r.devTeamName, issue);
      updated++;
    }
  }
  await db.update(syncState).set({ lastReconciledAt: startedAt }).where(eq(syncState.repo, repo));
  return updated;
}

/** Requirement ids that are scheduled but still have an issue to create. */
export async function requirementsMissingIssues(): Promise<string[]> {
  const rows = await db
    .selectDistinct({ id: allocation.requirementId })
    .from(allocation)
    .innerJoin(requirement, eq(requirement.id, allocation.requirementId))
    .where(
      and(
        eq(requirement.status, "scheduled"),
        eq(allocation.active, true),
        eq(allocation.issueState, "pending"),
      ),
    );
  return rows.map((r) => r.id);
}

export async function checkDelivery(requirementId: string): Promise<boolean> {
  const [row] = await db
    .select({ status: requirement.status, releaseStatus: release.status })
    .from(requirement)
    .innerJoin(release, eq(release.id, requirement.releaseId))
    .where(eq(requirement.id, requirementId));
  if (!row || row.status !== "scheduled" || row.releaseStatus !== "released") return false;
  const [{ total, closed }] = await db
    .select({
      total: sql<number>`count(*)::int`,
      closed: sql<number>`count(*) filter (where ${allocation.issueState} = 'closed')::int`,
    })
    .from(allocation)
    .where(and(eq(allocation.requirementId, requirementId), eq(allocation.active, true)));
  if (total === 0 || closed !== total) return false;
  await transitionRequirement({ kind: "system" }, requirementId, { type: "deliver" });
  return true;
}

/** Keeps milestone titles and due dates in step with the release. */
export async function syncRelease(releaseId: string): Promise<void> {
  const [rel] = await db.select().from(release).where(eq(release.id, releaseId));
  if (!rel) return;
  const client = atomgitClient();
  const milestones = await db
    .select()
    .from(releaseMilestone)
    .where(eq(releaseMilestone.releaseId, releaseId));
  for (const m of milestones) {
    const [owner, name] = splitRepo(m.repo);
    await client.updateMilestone(owner, name, m.milestoneNumber, {
      title: rel.name,
      dueOn: rel.releaseDate,
      state: rel.status === "released" ? "closed" : "open",
    });
  }
}

/** Registers Curia's webhook on every dev-team repo (and the parent repo) once. */
export async function registerWebhooks(): Promise<{ repo: string; created: boolean }[]> {
  const secret = atomgitConfig.webhookSecret;
  if (!secret) throw new Error("ATOMGIT_WEBHOOK_SECRET 未配置");
  const url = `${siteUrl()}/api/webhooks/atomgit`;
  const teams = await db.select().from(devTeam).where(eq(devTeam.archived, false));
  const repos = new Set(teams.map((t) => `${t.repoOwner}/${t.repoName}`));
  if (atomgitConfig.parentRepo) repos.add(atomgitConfig.parentRepo);
  const client = atomgitClient();
  const out: { repo: string; created: boolean }[] = [];
  for (const repo of repos) {
    const [owner, name] = splitRepo(repo);
    const hooks = await client.listHooks(owner, name);
    if (hooks.some((h) => h.url.startsWith(url))) {
      out.push({ repo, created: false });
      continue;
    }
    await client.createHook(owner, name, { url, password: secret });
    out.push({ repo, created: true });
  }
  return out;
}

/** Ids of requirements in a release (used when the release changes). */
export async function requirementIdsInRelease(releaseId: string): Promise<string[]> {
  const rows = await db
    .select({ id: requirement.id })
    .from(requirement)
    .where(and(eq(requirement.releaseId, releaseId), inArray(requirement.status, ["scheduled"])));
  return rows.map((r) => r.id);
}
