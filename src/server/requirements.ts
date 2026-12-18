/**
 * Write side of requirements. Every status change funnels through
 * `transitionRequirement`, which runs the domain state machine, persists the
 * patch with an optimistic status check, appends history, records decisions,
 * maintains allocations, notifies people and enqueues AtomGit sync, all in
 * one transaction.
 */
import { and, eq, sql } from "drizzle-orm";
import { db, type Executor } from "@/db";
import {
  allocation,
  attachment,
  comment,
  decision,
  plusOne,
  productLine,
  release,
  requirement,
  requirementEvent,
  watcher,
} from "@/db/schema";
import { requirementCode, STATUS_LABEL, DECISION_OUTCOMES } from "@/domain/model";
import { suggestPriority } from "@/domain/priority";
import {
  canEditContent,
  confirmationBypass,
  daysLate,
  transition,
  type Action,
  type Actor,
  type AllocationInput,
  type RequirementSnapshot,
} from "@/domain/workflow";
import { actorFor, ServiceError, userCanFileForAnyTeam, type ServiceUser } from "./actor";
import { enqueueJob } from "./jobs";
import { liaisonIds, notify, usersWithRole, watcherIds } from "./notify";
import type { RequirementInput } from "./schemas";

type RequirementRow = typeof requirement.$inferSelect;

function snapshot(row: RequirementRow): RequirementSnapshot {
  return {
    id: row.id,
    status: row.status,
    submitterId: row.submitterId,
    teamId: row.teamId,
    appealUsed: row.appealUsed,
    releaseId: row.releaseId,
  };
}

async function loadForUpdate(tx: Executor, id: string): Promise<RequirementRow> {
  const [row] = await tx.select().from(requirement).where(eq(requirement.id, id)).for("update");
  if (!row) throw new ServiceError("需求不存在");
  return row;
}

/**
 * A requirement that was never submitted is private to its author (see
 * visibility() in queries.ts), so to anyone else it doesn't exist.
 */
function assertVisible(
  row: Pick<RequirementRow, "submittedAt" | "submitterId">,
  user: ServiceUser,
) {
  if (!row.submittedAt && row.submitterId !== user.id) throw new ServiceError("需求不存在");
}

async function loadVisible(tx: Executor, user: ServiceUser, id: string) {
  const [row] = await tx
    .select({ submittedAt: requirement.submittedAt, submitterId: requirement.submitterId })
    .from(requirement)
    .where(eq(requirement.id, id));
  if (!row) throw new ServiceError("需求不存在");
  assertVisible(row, user);
}

function assertTeamAllowed(user: ServiceUser, teamId: string) {
  if (!userCanFileForAnyTeam(user) && !user.teams.some((t) => t.id === teamId)) {
    throw new ServiceError("只能为自己所在的团队提交需求");
  }
}

/** A requirement may name a product line, but only one that exists. */
async function assertProductLine(tx: Executor, productLineId: string | undefined) {
  if (!productLineId) return;
  const [row] = await tx
    .select({ id: productLine.id })
    .from(productLine)
    .where(eq(productLine.id, productLineId));
  if (!row) throw new ServiceError("产品线不存在");
}

function scoreFields(input: Pick<RequirementInput, "value" | "impact" | "urgency">) {
  const { score, priority } = suggestPriority(input);
  return { suggestedScore: score, suggestedPriority: priority };
}

/** Extra decision details the state machine doesn't need but history should keep. */
export interface DecisionExtras {
  conditions?: string;
  meetingLabel?: string;
}

// ---------------------------------------------------------------------------
// Create / edit

export async function createRequirement(
  user: ServiceUser,
  input: RequirementInput,
  { submit, onBehalfOf }: { submit: boolean; onBehalfOf?: string | null },
): Promise<{ id: string; code: string; status: RequirementRow["status"] }> {
  assertTeamAllowed(user, input.teamId);
  return db.transaction(async (tx) => {
    await assertProductLine(tx, input.productLineId);
    const [row] = await tx
      .insert(requirement)
      .values({
        title: input.title,
        descriptionMd: input.descriptionMd,
        type: input.type,
        modules: input.modules,
        value: input.value,
        impact: input.impact,
        urgency: input.urgency,
        urgencyReason: input.urgencyReason ?? null,
        ...scoreFields(input),
        status: "draft",
        submitterId: user.id,
        onBehalfOf: onBehalfOf ?? null,
        teamId: input.teamId,
        productLineId: input.productLineId ?? null,
        expectedDate: input.expectedDate ?? null,
      })
      .returning();
    await tx.insert(requirementEvent).values({
      requirementId: row.id,
      actorId: user.id,
      action: "create",
      toStatus: "draft",
    });
    const watchers = [...new Set([user.id, ...input.watcherIds])];
    await tx
      .insert(watcher)
      .values(watchers.map((userId) => ({ requirementId: row.id, userId })))
      .onConflictDoNothing();

    let status = row.status;
    if (submit) {
      status = await applyTransition(tx, row, { type: "submit" }, actorFor(user), user.id);
    }
    return { id: row.id, code: requirementCode(row.seq), status };
  });
}

export async function updateRequirement(user: ServiceUser, id: string, input: RequirementInput) {
  await db.transaction(async (tx) => {
    const row = await loadForUpdate(tx, id);
    assertVisible(row, user);
    if (!canEditContent(snapshot(row), actorFor(user))) {
      throw new ServiceError("当前状态下你不能编辑此需求");
    }
    if (input.teamId !== row.teamId) assertTeamAllowed(user, input.teamId);
    await assertProductLine(tx, input.productLineId);
    const changed = (
      [
        "title",
        "descriptionMd",
        "type",
        "productLineId",
        "expectedDate",
        "value",
        "impact",
        "urgency",
      ] as const
    ).filter((k) => String(row[k] ?? "") !== String(input[k] ?? ""));
    await tx
      .update(requirement)
      .set({
        title: input.title,
        descriptionMd: input.descriptionMd,
        type: input.type,
        modules: input.modules,
        value: input.value,
        impact: input.impact,
        urgency: input.urgency,
        urgencyReason: input.urgencyReason ?? null,
        ...scoreFields(input),
        teamId: input.teamId,
        productLineId: input.productLineId ?? null,
        expectedDate: input.expectedDate ?? null,
      })
      .where(eq(requirement.id, id));
    await tx.insert(requirementEvent).values({
      requirementId: id,
      actorId: user.id,
      action: "edit",
      data: { fields: changed },
    });
    if (row.status === "scheduled") {
      await enqueueJob(tx, "atomgit.sync", { requirementId: id }, `atomgit.sync:${id}`);
    }
    // Confirmation belongs to the current team, so a requirement moved while
    // awaiting it would otherwise sit unseen by the team that now owns it.
    if (row.status === "submitted" && input.teamId !== row.teamId) {
      await notify(
        tx,
        await liaisonIds(tx, input.teamId),
        {
          requirementId: id,
          kind: "needs_confirmation",
          title: `需求已转到你的团队，待你确认：${requirementCode(row.seq)} ${input.title}`,
        },
        { exclude: user.id },
      );
    }
  });
}

// ---------------------------------------------------------------------------
// Transitions

export async function transitionRequirement(
  actor: Actor,
  id: string,
  action: Action,
  extras: DecisionExtras = {},
): Promise<RequirementRow["status"]> {
  return db.transaction(async (tx) => {
    const row = await loadForUpdate(tx, id);
    return applyTransition(tx, row, action, actor, actor.kind === "user" ? actor.id : null, extras);
  });
}

async function applyTransition(
  tx: Executor,
  row: RequirementRow,
  action: Action,
  actor: Actor,
  actorId: string | null,
  extras: DecisionExtras = {},
): Promise<RequirementRow["status"]> {
  const result = transition(snapshot(row), action, actor);
  if (!result.ok) throw new ServiceError(result.error);

  if (action.type === "decide" && action.outcome === "duplicate") {
    const [target] = await tx
      .select({
        id: requirement.id,
        status: requirement.status,
        submittedAt: requirement.submittedAt,
      })
      .from(requirement)
      .where(eq(requirement.id, action.duplicateOfId!));
    // A never-submitted target is private; its title would show on this page.
    if (!target?.submittedAt) throw new ServiceError("所选的重复需求不存在");
    if (target.status === "duplicate") throw new ServiceError("不能标记为另一个重复需求的重复");
  }
  if (action.type === "schedule" || action.type === "reschedule") {
    const [rel] = await tx.select().from(release).where(eq(release.id, action.releaseId));
    if (!rel) throw new ServiceError("发布版本不存在");
    if (rel.status === "released") throw new ServiceError("该版本已发布，不能再排入需求");
  }

  const isSubmission = action.type === "submit" || action.type === "resubmit";
  const updated = await tx
    .update(requirement)
    .set({
      status: result.to,
      ...result.patch,
      ...(isSubmission && !row.submittedAt ? { submittedAt: new Date() } : {}),
    })
    .where(and(eq(requirement.id, row.id), eq(requirement.status, result.from)))
    .returning({ id: requirement.id });
  if (updated.length === 0) throw new ServiceError("需求状态已被他人更新，请刷新后重试");

  await tx.insert(requirementEvent).values({
    requirementId: row.id,
    actorId,
    action: action.type,
    fromStatus: result.from,
    toStatus: result.to,
    reason: result.reason,
    data: eventData(action, extras, actor, row),
  });

  if (action.type === "decide") {
    await tx.insert(decision).values({
      requirementId: row.id,
      outcome: action.outcome,
      reason: result.reason!,
      confirmedPriority: action.outcome === "accepted" ? action.confirmedPriority : null,
      infoRequest: action.outcome === "needs_info" ? action.infoRequest?.trim() : null,
      conditions: extras.conditions?.trim() || null,
      meetingLabel: extras.meetingLabel?.trim() || null,
      decidedById: actorId,
    });
    if (action.outcome === "duplicate") {
      await transferPlusOnes(tx, row, action.duplicateOfId!);
    }
  }

  if (action.type === "schedule" || (action.type === "reschedule" && action.allocations)) {
    await replaceAllocations(tx, row.id, action.allocations!);
  }
  if (action.type === "unschedule") {
    await tx.update(allocation).set({ active: false }).where(eq(allocation.requirementId, row.id));
  }
  if (["schedule", "reschedule", "unschedule"].includes(action.type)) {
    await enqueueJob(tx, "atomgit.sync", { requirementId: row.id }, `atomgit.sync:${row.id}`);
  }

  await notifyTransition(tx, row, action, actor, result.to, result.reason, actorId);
  return result.to;
}

function eventData(
  action: Action,
  extras: DecisionExtras,
  actor: Actor,
  row: RequirementRow,
): Record<string, unknown> | null {
  switch (action.type) {
    case "submit":
    case "resubmit":
      switch (confirmationBypass(row.teamId, actor)) {
        case "liaison":
          return { selfConfirmed: true };
        case "privileged":
          return { privilegedSubmit: true };
        default:
          return null;
      }
    case "decide":
      return {
        outcome: action.outcome,
        confirmedPriority: action.confirmedPriority ?? null,
        deferredUntil: action.deferredUntil ?? null,
        infoRequest: action.infoRequest ?? null,
        duplicateOfId: action.duplicateOfId ?? null,
        meetingLabel: extras.meetingLabel ?? null,
      };
    case "schedule":
    case "reschedule":
      return { releaseId: action.releaseId, allocations: action.allocations ?? null };
    default:
      return null;
  }
}

/** Upserts the plan: listed teams become active, others are deactivated (issues closed by sync). */
async function replaceAllocations(tx: Executor, requirementId: string, plan: AllocationInput[]) {
  const existing = await tx
    .select()
    .from(allocation)
    .where(eq(allocation.requirementId, requirementId));
  const planned = new Map(plan.map((a) => [a.devTeamId, a]));
  for (const row of existing) {
    const next = planned.get(row.devTeamId);
    await tx
      .update(allocation)
      .set(
        next
          ? { active: true, isPrimary: next.isPrimary, effort: next.effort }
          : { active: false, isPrimary: false },
      )
      .where(eq(allocation.id, row.id));
    planned.delete(row.devTeamId);
  }
  if (planned.size > 0) {
    await tx.insert(allocation).values(
      [...planned.values()].map((a) => ({
        requirementId,
        devTeamId: a.devTeamId,
        isPrimary: a.isPrimary,
        effort: a.effort,
      })),
    );
  }
}

/** A duplicate's supporters (and its submitter) count towards the original. */
async function transferPlusOnes(tx: Executor, dup: RequirementRow, targetId: string) {
  await tx.execute(sql`
    insert into plus_one (requirement_id, user_id, note)
    select ${targetId}, user_id, note from plus_one where requirement_id = ${dup.id}
    union
    select ${targetId}, ${dup.submitterId}, ${`来自重复需求 ${requirementCode(dup.seq)}`}
    on conflict do nothing`);
  await recountPlusOnes(tx, targetId);
  await tx
    .insert(watcher)
    .values({ requirementId: targetId, userId: dup.submitterId })
    .onConflictDoNothing();
}

/** Call inside the transaction that changed the +1 rows. */
export async function recountPlusOnes(tx: Executor, requirementId: string) {
  // Lock first, in its own statement. A lone UPDATE that waits on this row
  // keeps the snapshot it started with, so it misses +1s committed by whoever
  // held the lock and stores a count that is short. Once the lock is held,
  // the next statement reads everything committed before it. NO KEY UPDATE is
  // what the UPDATE takes anyway; FOR UPDATE would deadlock against the key
  // share each concurrent plus_one insert holds on this row.
  await tx
    .select({ id: requirement.id })
    .from(requirement)
    .where(eq(requirement.id, requirementId))
    .for("no key update");
  await tx
    .update(requirement)
    .set({
      plusOneCount: sql`(select count(*) from ${plusOne} where ${plusOne.requirementId} = ${requirementId})`,
    })
    .where(eq(requirement.id, requirementId));
}

const OUTCOME_TITLE: Record<(typeof DECISION_OUTCOMES)[number], string> = {
  accepted: "RAT 已接受",
  needs_info: "RAT 要求补充说明",
  deferred: "RAT 决定暂缓",
  rejected: "RAT 未通过",
  duplicate: "被标记为重复需求",
};

async function notifyTransition(
  tx: Executor,
  row: RequirementRow,
  action: Action,
  actor: Actor,
  to: RequirementRow["status"],
  reason: string | null,
  actorId: string | null,
) {
  const code = requirementCode(row.seq);
  const subject = `${code} ${row.title}`;
  const base = { requirementId: row.id };
  const opts = { exclude: actorId };
  const audience = async () => [
    row.submitterId,
    ...(await watcherIds(tx, row.id)),
    ...(await liaisonIds(tx, row.teamId)),
  ];

  switch (action.type) {
    case "submit":
    case "resubmit":
      if (to === "submitted") {
        await notify(
          tx,
          await liaisonIds(tx, row.teamId),
          {
            ...base,
            kind: "needs_confirmation",
            title: `新需求待你确认：${subject}`,
          },
          opts,
        );
      } else if (confirmationBypass(row.teamId, actor) === "privileged") {
        // Nobody on the team confirmed it, so tell its liaisons it was filed in their name.
        await notify(
          tx,
          await liaisonIds(tx, row.teamId),
          {
            ...base,
            kind: "filed_for_team",
            title: `RAT/管理员为你的团队提交了需求，已进入待评审：${subject}`,
          },
          opts,
        );
      }
      return;
    case "confirm":
      await notify(
        tx,
        [row.submitterId],
        {
          ...base,
          kind: "confirmed",
          title: `接口人已确认，进入 RAT 待评审：${subject}`,
        },
        opts,
      );
      return;
    case "return":
      await notify(
        tx,
        [row.submitterId],
        {
          ...base,
          kind: "returned",
          title: `需求被接口人退回：${subject}`,
          body: reason,
        },
        opts,
      );
      return;
    case "decide":
      await notify(
        tx,
        await audience(),
        {
          ...base,
          kind: `decision.${action.outcome}`,
          title: `${OUTCOME_TITLE[action.outcome]}：${subject}`,
          body: reason,
        },
        opts,
      );
      return;
    case "appeal":
      await notify(
        tx,
        await usersWithRole(tx, ["rat_chair"]),
        {
          ...base,
          kind: "appeal",
          title: `提交人对拒绝决议提出申诉：${subject}`,
          body: reason,
        },
        opts,
      );
      return;
    case "schedule":
    case "reschedule": {
      const [rel] = await tx.select().from(release).where(eq(release.id, action.releaseId));
      const late = row.expectedDate && rel ? daysLate(row.expectedDate, rel.releaseDate) : 0;
      await notify(
        tx,
        await audience(),
        {
          ...base,
          kind: "scheduled",
          title: `${action.type === "schedule" ? "已排期" : "排期调整"}到 ${rel?.name}：${subject}`,
          body:
            late > 0
              ? `计划随 ${rel?.name}（${rel?.releaseDate}）发布，晚于期望日期 ${late} 天。${reason ?? ""}`
              : reason,
        },
        opts,
      );
      return;
    }
    case "unschedule":
    case "deliver":
    case "reopen":
    case "resume":
      await notify(
        tx,
        await audience(),
        {
          ...base,
          kind: action.type,
          title: `状态更新为「${STATUS_LABEL[to]}」：${subject}`,
          body: reason,
        },
        opts,
      );
      return;
    default:
      return;
  }
}

// ---------------------------------------------------------------------------
// Engagement: +1, watch, comments, related

export async function togglePlusOne(user: ServiceUser, id: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    await loadVisible(tx, user, id);
    const deleted = await tx
      .delete(plusOne)
      .where(and(eq(plusOne.requirementId, id), eq(plusOne.userId, user.id)))
      .returning();
    if (deleted.length === 0) {
      await tx.insert(plusOne).values({ requirementId: id, userId: user.id });
    }
    await recountPlusOnes(tx, id);
    return deleted.length === 0;
  });
}

export async function toggleWatch(user: ServiceUser, id: string): Promise<boolean> {
  await loadVisible(db, user, id);
  const deleted = await db
    .delete(watcher)
    .where(and(eq(watcher.requirementId, id), eq(watcher.userId, user.id)))
    .returning();
  if (deleted.length > 0) return false;
  await db.insert(watcher).values({ requirementId: id, userId: user.id }).onConflictDoNothing();
  return true;
}

export async function addComment(user: ServiceUser, id: string, body: string) {
  const text = body.trim();
  if (!text) throw new ServiceError("评论不能为空");
  if (text.length > 10_000) throw new ServiceError("评论过长");
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(requirement).where(eq(requirement.id, id));
    if (!row) throw new ServiceError("需求不存在");
    assertVisible(row, user);
    await tx.insert(comment).values({ requirementId: id, authorId: user.id, bodyMd: text });
    // Until it is submitted, only its author can see it, watchers included.
    if (!row.submittedAt) return;
    await notify(
      tx,
      [row.submitterId, ...(await watcherIds(tx, id))],
      {
        requirementId: id,
        kind: "comment",
        title: `${user.name ?? "有人"} 评论了 ${requirementCode(row.seq)} ${row.title}`,
        body: text.slice(0, 200),
      },
      { exclude: user.id },
    );
  });
}

export interface AttachmentInput {
  requirementId: string;
  url: string;
  pathname: string;
  name: string;
  size: number;
  contentType: string | null;
}

export async function addAttachment(user: ServiceUser, input: AttachmentInput) {
  const [row] = await db.select().from(requirement).where(eq(requirement.id, input.requirementId));
  if (!row) throw new ServiceError("需求不存在");
  assertVisible(row, user);
  if (!canEditContent(snapshot(row), actorFor(user))) {
    throw new ServiceError("当前状态下你不能为此需求上传附件");
  }
  await db.insert(attachment).values({
    requirementId: input.requirementId,
    url: input.url,
    pathname: input.pathname,
    name: input.name.slice(0, 200),
    size: Math.max(0, Math.round(input.size)),
    contentType: input.contentType,
    uploadedById: user.id,
  });
}
