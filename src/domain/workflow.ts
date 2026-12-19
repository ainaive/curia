/**
 * The requirement lifecycle as a pure state machine.
 *
 * Every status change in Curia goes through `transition()`: it checks who may
 * act, validates the payload each action requires (a reason for every RAT
 * decision, a review date for 暂缓, …) and returns the target status plus the
 * field changes to persist. Services apply the result inside a transaction
 * and append it to the requirement's history, so the rules live in one place
 * and can be tested without a database.
 */
import type { DecisionOutcome, Priority, Role, Status } from "./model";
import { CLOSED_STATUSES, PRIORITIES } from "./model";

export interface UserActor {
  kind: "user";
  id: string;
  roles: readonly Role[];
  /** Requesting teams this user is a liaison (接口人) for. */
  liaisonCommunityIds: readonly string[];
}
export interface SystemActor {
  kind: "system";
}
export type Actor = UserActor | SystemActor;

/** The slice of a requirement the rules depend on. */
export interface RequirementSnapshot {
  id: string;
  status: Status;
  submitterId: string;
  communityId: string;
  appealUsed: boolean;
  releaseId: string | null;
}

export interface AllocationInput {
  devTeamId: string;
  isPrimary: boolean;
  /** Estimated effort in person-weeks. */
  effort: number;
}

export type Action =
  | { type: "submit" }
  | { type: "confirm" }
  | { type: "return"; reason: string }
  | { type: "resubmit" }
  | { type: "supplement"; note: string }
  | {
      type: "decide";
      outcome: DecisionOutcome;
      reason: string;
      confirmedPriority?: Priority;
      deferredUntil?: string;
      infoRequest?: string;
      duplicateOfId?: string;
    }
  | { type: "resume" }
  | { type: "appeal"; reason: string }
  | { type: "schedule"; releaseId: string; allocations: AllocationInput[] }
  | { type: "reschedule"; releaseId: string; reason: string; allocations?: AllocationInput[] }
  | { type: "unschedule"; reason: string }
  | { type: "deliver" }
  | { type: "reopen"; reason: string }
  | { type: "withdraw"; reason?: string };

export type ActionType = Action["type"];

/** Field updates to persist alongside the status change. */
export interface RequirementPatch {
  confirmedPriority?: Priority;
  deferredUntil?: string | null;
  duplicateOfId?: string | null;
  appealUsed?: boolean;
  releaseId?: string | null;
}

export type TransitionResult =
  | {
      ok: true;
      from: Status;
      to: Status;
      patch: RequirementPatch;
      /** Human-readable reason stored on the history entry, if any. */
      reason: string | null;
    }
  | { ok: false; error: string };

const OPEN_FOR_WITHDRAWAL: readonly Status[] = [
  "draft",
  "submitted",
  "returned",
  "pending_review",
  "needs_info",
  "deferred",
];

/** Statuses in which the submitter may still edit the requirement's content. */
const SUBMITTER_EDITABLE: readonly Status[] = ["draft", "submitted", "returned", "needs_info"];

/** Source status (or statuses) for each action. */
const FROM: Record<ActionType, readonly Status[]> = {
  submit: ["draft"],
  confirm: ["submitted"],
  return: ["submitted"],
  resubmit: ["returned"],
  supplement: ["needs_info"],
  decide: ["pending_review"],
  resume: ["deferred"],
  appeal: ["rejected"],
  schedule: ["accepted"],
  reschedule: ["scheduled"],
  unschedule: ["scheduled"],
  deliver: ["scheduled"],
  reopen: ["delivered"],
  withdraw: OPEN_FOR_WITHDRAWAL,
};

const MAX_REASON = 2000;

export function isUser(actor: Actor): actor is UserActor {
  return actor.kind === "user";
}
export function hasRole(actor: Actor, role: Role): boolean {
  return isUser(actor) && actor.roles.includes(role);
}
export function isAdmin(actor: Actor): boolean {
  return hasRole(actor, "admin");
}
/** RAT members and the RAT chair both review and decide. */
export function isRat(actor: Actor): boolean {
  return hasRole(actor, "rat") || hasRole(actor, "rat_chair");
}
export function isSubmitter(actor: Actor, req: RequirementSnapshot): boolean {
  return isUser(actor) && actor.id === req.submitterId;
}
export function isLiaisonOfCommunity(actor: Actor, communityId: string): boolean {
  return isUser(actor) && actor.liaisonCommunityIds.includes(communityId);
}

/** Whether `actor` is allowed to attempt `type` on `req` (ignores payload). */
export function can(req: RequirementSnapshot, type: ActionType, actor: Actor): boolean {
  if (!FROM[type].includes(req.status)) return false;
  switch (type) {
    case "submit":
    case "resubmit":
    case "withdraw":
      return isSubmitter(actor, req);
    case "confirm":
    case "return":
      return isLiaisonOfCommunity(actor, req.communityId) || isAdmin(actor);
    case "supplement":
      return isSubmitter(actor, req) || isLiaisonOfCommunity(actor, req.communityId);
    case "decide":
      return isRat(actor);
    case "resume":
      return actor.kind === "system" || isRat(actor);
    case "appeal":
      return isSubmitter(actor, req) && !req.appealUsed;
    case "schedule":
    case "reschedule":
    case "unschedule":
      return isRat(actor) || isAdmin(actor);
    case "deliver":
      return actor.kind === "system";
    case "reopen":
      return isAdmin(actor);
  }
}

/** Every action the actor could take right now — drives the detail page's buttons. */
export function availableActions(req: RequirementSnapshot, actor: Actor): ActionType[] {
  return (Object.keys(FROM) as ActionType[]).filter((type) => can(req, type, actor));
}

export function canEditContent(req: RequirementSnapshot, actor: Actor): boolean {
  if (req.status === "withdrawn" || req.status === "duplicate") return false;
  // Only its submitter can see a draft, so only they may change it.
  if (req.status === "draft") return isSubmitter(actor, req);
  if (isRat(actor) || isAdmin(actor)) return true;
  return isSubmitter(actor, req) && SUBMITTER_EDITABLE.includes(req.status);
}

export function isClosed(status: Status): boolean {
  return CLOSED_STATUSES.includes(status);
}

/** A requirement is overdue when its expected date has passed while it is still open. */
export function isOverdue(
  expectedDate: string | null,
  status: Status,
  today: string = new Date().toISOString().slice(0, 10),
): boolean {
  if (!expectedDate || isClosed(status)) return false;
  return expectedDate < today;
}

/** Whole days `date` is later than `expected` (positive = late). ISO yyyy-mm-dd inputs. */
export function daysLate(expected: string, date: string): number {
  const ms = Date.parse(`${date}T00:00:00Z`) - Date.parse(`${expected}T00:00:00Z`);
  return Math.round(ms / 86_400_000);
}

function fail(error: string): TransitionResult {
  return { ok: false, error };
}

function requireText(value: string | undefined, label: string): string | TransitionResult {
  const text = value?.trim() ?? "";
  if (!text) return fail(`请填写${label}`);
  if (text.length > MAX_REASON) return fail(`${label}不能超过 ${MAX_REASON} 字`);
  return text;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function validateAllocations(allocations: AllocationInput[] | undefined): string | null {
  if (!allocations || allocations.length === 0) return "请至少选择一个开发团队";
  const ids = new Set(allocations.map((a) => a.devTeamId));
  if (ids.size !== allocations.length) return "开发团队不能重复";
  if (allocations.filter((a) => a.isPrimary).length !== 1) return "请指定且只指定一个主责团队";
  if (allocations.some((a) => !Number.isFinite(a.effort) || a.effort <= 0 || a.effort > 100)) {
    return "各团队工作量需为 0–100 之间的人周数";
  }
  return null;
}

/**
 * Why a submission for `communityId` may skip the liaison's confirmation, or null
 * when it may not: the team's own liaison confirms by submitting, and RAT
 * members and admins (who may file for any team) vouch for what they file.
 */
export function confirmationBypass(
  communityId: string,
  actor: Actor,
): "liaison" | "privileged" | null {
  if (isLiaisonOfCommunity(actor, communityId)) return "liaison";
  if (isRat(actor) || isAdmin(actor)) return "privileged";
  return null;
}

/** The status a submission lands in; the history records any bypass. */
function submissionTarget(req: RequirementSnapshot, actor: Actor): Status {
  return confirmationBypass(req.communityId, actor) ? "pending_review" : "submitted";
}

export function transition(
  req: RequirementSnapshot,
  action: Action,
  actor: Actor,
): TransitionResult {
  if (!FROM[action.type].includes(req.status)) {
    return fail(`当前状态不允许此操作`);
  }
  if (!can(req, action.type, actor)) {
    return fail(
      action.type === "appeal" && req.appealUsed
        ? "每个需求只能申诉一次"
        : "你没有执行此操作的权限",
    );
  }

  const from = req.status;
  const ok = (to: Status, patch: RequirementPatch = {}, reason: string | null = null) =>
    ({ ok: true, from, to, patch, reason }) as const;

  switch (action.type) {
    case "submit":
    case "resubmit":
      return ok(submissionTarget(req, actor));

    case "confirm":
      return ok("pending_review");

    case "return": {
      const reason = requireText(action.reason, "退回理由");
      if (typeof reason !== "string") return reason;
      return ok("returned", {}, reason);
    }

    case "supplement": {
      const note = requireText(action.note, "补充说明");
      if (typeof note !== "string") return note;
      return ok("pending_review", {}, note);
    }

    case "decide": {
      const reason = requireText(action.reason, "决议理由");
      if (typeof reason !== "string") return reason;
      switch (action.outcome) {
        case "accepted":
          if (!action.confirmedPriority || !PRIORITIES.includes(action.confirmedPriority)) {
            return fail("接受需求时需确认优先级");
          }
          return ok("accepted", { confirmedPriority: action.confirmedPriority }, reason);
        case "needs_info": {
          const request = requireText(action.infoRequest, "需要提交人补充的内容");
          if (typeof request !== "string") return request;
          return ok("needs_info", {}, reason);
        }
        case "deferred":
          if (!action.deferredUntil || !ISO_DATE.test(action.deferredUntil)) {
            return fail("暂缓需填写复审日期");
          }
          return ok("deferred", { deferredUntil: action.deferredUntil }, reason);
        case "rejected":
          return ok("rejected", {}, reason);
        case "duplicate":
          if (!action.duplicateOfId) return fail("请选择与之重复的需求");
          if (action.duplicateOfId === req.id) return fail("需求不能与自身重复");
          return ok("duplicate", { duplicateOfId: action.duplicateOfId }, reason);
      }
      return fail("未知的决议结果");
    }

    case "resume":
      return ok("pending_review", { deferredUntil: null });

    case "appeal": {
      const reason = requireText(action.reason, "申诉理由");
      if (typeof reason !== "string") return reason;
      return ok("pending_review", { appealUsed: true }, reason);
    }

    case "schedule": {
      if (!action.releaseId) return fail("请选择发布版本");
      const error = validateAllocations(action.allocations);
      if (error) return fail(error);
      return ok("scheduled", { releaseId: action.releaseId });
    }

    case "reschedule": {
      if (!action.releaseId) return fail("请选择发布版本");
      if (action.releaseId === req.releaseId && !action.allocations) {
        return fail("新版本与当前版本相同");
      }
      const reason = requireText(action.reason, "调整理由");
      if (typeof reason !== "string") return reason;
      if (action.allocations) {
        const error = validateAllocations(action.allocations);
        if (error) return fail(error);
      }
      return ok("scheduled", { releaseId: action.releaseId }, reason);
    }

    case "unschedule": {
      const reason = requireText(action.reason, "取消排期理由");
      if (typeof reason !== "string") return reason;
      return ok("accepted", { releaseId: null }, reason);
    }

    case "deliver":
      return ok("delivered");

    case "reopen": {
      const reason = requireText(action.reason, "重新打开理由");
      if (typeof reason !== "string") return reason;
      return ok("scheduled", {}, reason);
    }

    case "withdraw":
      return ok("withdrawn", {}, action.reason?.trim() || null);
  }
}

/** Short Chinese verb phrase for each action, used in the status history. */
export const ACTION_LABEL: Record<ActionType, string> = {
  submit: "提交需求",
  confirm: "接口人确认",
  return: "接口人退回",
  resubmit: "重新提交",
  supplement: "补充说明",
  decide: "RAT 决议",
  resume: "恢复评审",
  appeal: "申诉",
  schedule: "排期",
  reschedule: "调整排期",
  unschedule: "取消排期",
  deliver: "交付",
  reopen: "重新打开",
  withdraw: "撤回",
};
