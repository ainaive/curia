"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { DECISION_OUTCOMES, PRIORITIES, type DecisionOutcome, type Priority } from "@/domain/model";
import { findSimilar, SUGGEST_THRESHOLD } from "@/domain/similarity";
import type { Action, AllocationInput } from "@/domain/workflow";
import { requireUser } from "@/lib/auth/session";
import { actorFor, ServiceError } from "@/server/actor";
import { findRequirementIdByCode, similarityCandidates } from "@/server/queries";
import { enqueueJob, runJobNow, type RunNowResult } from "@/server/jobs";
import "@/server/job-handlers";
import { db } from "@/db";
import { isBlobUrl } from "@/storage/blob";
import { userCanFileForAnyCommunity, userIsAdmin, userIsRat } from "@/server/actor";
import {
  addAttachment,
  addComment,
  createRequirement,
  togglePlusOne,
  toggleWatch,
  transitionRequirement,
  updateRequirement,
} from "@/server/requirements";
import { kickJobs } from "@/server/run-jobs";
import {
  fieldErrors,
  requirementFormToObject,
  requirementInputSchema,
  submittedRequirementForm,
  type FieldErrors,
  type SubmittedRequirementForm,
} from "@/server/schemas";

export interface FormState {
  ok: boolean;
  message?: string;
  errors?: FieldErrors;
  /** The submitted requirement fields, so a pre-hydration failure can be re-rendered. */
  values?: SubmittedRequirementForm;
}

function failure(error: unknown): FormState {
  if (error instanceof ServiceError) return { ok: false, message: error.message };
  console.error(error);
  return { ok: false, message: "操作失败，请稍后重试" };
}

function str(form: FormData, key: string): string {
  const v = form.get(key);
  return typeof v === "string" ? v.trim() : "";
}

/** Refreshes every page that may show the changed requirement. */
function refreshAll() {
  revalidatePath("/", "layout");
}

// ---------------------------------------------------------------------------
// Create / edit

export async function saveRequirement(_prev: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const values = submittedRequirementForm(form);
  const parsed = requirementInputSchema.safeParse(requirementFormToObject(form));
  const submit = form.get("intent") === "submit";
  if (!parsed.success) {
    return { ok: false, message: "请检查标红的字段", errors: fieldErrors(parsed.error), values };
  }
  let code: string;
  try {
    const id = str(form, "id");
    if (id) {
      await updateRequirement(user, id, parsed.data);
      code = str(form, "code");
    } else {
      const onBehalfOf = userCanFileForAnyCommunity(user)
        ? str(form, "onBehalfOf").slice(0, 60)
        : "";
      ({ code } = await createRequirement(user, parsed.data, {
        submit,
        onBehalfOf: onBehalfOf || null,
      }));
    }
  } catch (error) {
    return { ...failure(error), values };
  }
  kickJobs();
  refreshAll();
  redirect(`/requirements/${code}`);
}

/** Live duplicate suggestions for the submit form. */
export async function suggestSimilar(title: string, description: string) {
  await requireUser();
  if (title.trim().length < 4) return [];
  const candidates = await similarityCandidates();
  return findSimilar({ title, description }, candidates, {
    threshold: SUGGEST_THRESHOLD,
    limit: 3,
  }).map(({ item, score }) => ({
    id: item.id,
    code: item.code,
    title: item.title,
    status: item.status,
    plusOneCount: item.plusOneCount,
    score: Math.round(score * 100),
  }));
}

// ---------------------------------------------------------------------------
// Transitions

function parseAllocations(form: FormData): AllocationInput[] {
  const primary = str(form, "primaryTeam");
  return form
    .getAll("devTeams")
    .map(String)
    .map((devTeamId) => ({
      devTeamId,
      isPrimary: devTeamId === primary,
      effort: Number(str(form, `effort:${devTeamId}`)),
    }));
}

/** Builds a domain Action from the detail page's forms (one `kind` per dialog). */
function actionFromForm(form: FormData): Action {
  const kind = str(form, "kind");
  switch (kind) {
    case "submit":
    case "confirm":
    case "resubmit":
    case "resume":
      return { type: kind };
    case "withdraw":
      return { type: "withdraw", reason: str(form, "reason") };
    case "return":
      return { type: "return", reason: str(form, "reason") };
    case "supplement":
      return { type: "supplement", note: str(form, "note") };
    case "appeal":
      return { type: "appeal", reason: str(form, "reason") };
    case "decide": {
      const outcome = str(form, "outcome") as DecisionOutcome;
      if (!DECISION_OUTCOMES.includes(outcome)) throw new ServiceError("请选择决议结果");
      const p = str(form, "confirmedPriority");
      return {
        type: "decide",
        outcome,
        reason: str(form, "reason"),
        confirmedPriority: PRIORITIES.includes(p as Priority) ? (p as Priority) : undefined,
        deferredUntil: str(form, "deferredUntil") || undefined,
        infoRequest: str(form, "infoRequest") || undefined,
        duplicateOfId: str(form, "duplicateOfId") || undefined,
      };
    }
    case "schedule":
      return {
        type: "schedule",
        releaseId: str(form, "releaseId"),
        allocations: parseAllocations(form),
      };
    case "reschedule":
      return {
        type: "reschedule",
        releaseId: str(form, "releaseId"),
        reason: str(form, "reason"),
        allocations: parseAllocations(form),
      };
    case "unschedule":
      return { type: "unschedule", reason: str(form, "reason") };
    case "reopen":
      return { type: "reopen", reason: str(form, "reason") };
    default:
      throw new ServiceError("未知操作");
  }
}

export async function runTransition(_prev: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  try {
    const dupCode = str(form, "duplicateOfCode");
    if (dupCode) {
      const dupId = await findRequirementIdByCode(dupCode);
      if (!dupId) return { ok: false, message: `找不到需求 ${dupCode}` };
      form.set("duplicateOfId", dupId);
    }
    const action = actionFromForm(form);
    await transitionRequirement(actorFor(user), str(form, "id"), action, {
      conditions: str(form, "conditions"),
      meetingLabel: str(form, "meetingLabel"),
    });
  } catch (error) {
    return failure(error);
  }
  kickJobs();
  refreshAll();
  return { ok: true, message: "已更新" };
}

export async function bulkConfirm(form: FormData) {
  const user = await requireUser();
  const ids = form.getAll("ids").map(String);
  for (const id of ids) {
    try {
      await transitionRequirement(actorFor(user), id, { type: "confirm" });
    } catch (error) {
      if (!(error instanceof ServiceError)) throw error;
    }
  }
  kickJobs();
  refreshAll();
}

// ---------------------------------------------------------------------------
// Engagement

export async function plusOneAction(form: FormData) {
  const user = await requireUser();
  await togglePlusOne(user, str(form, "id"));
  refreshAll();
}

export async function watchAction(form: FormData) {
  const user = await requireUser();
  await toggleWatch(user, str(form, "id"));
  refreshAll();
}

export async function commentAction(_prev: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  try {
    await addComment(user, str(form, "id"), str(form, "body"));
  } catch (error) {
    return failure(error);
  }
  kickJobs();
  refreshAll();
  return { ok: true };
}

export async function plusOneFromSuggestion(requirementId: string) {
  const user = await requireUser();
  const added = await togglePlusOne(user, requirementId);
  if (!added) await togglePlusOne(user, requirementId); // keep it +1'd, never toggle off here
  refreshAll();
  return { ok: true };
}

export async function addAttachmentAction(input: {
  requirementId: string;
  url: string;
  pathname: string;
  name: string;
  size: number;
  contentType: string | null;
}): Promise<FormState> {
  const user = await requireUser();
  if (!isBlobUrl(input.url)) return { ok: false, message: "附件地址无效" };
  try {
    await addAttachment(user, input);
  } catch (error) {
    return failure(error);
  }
  refreshAll();
  return { ok: true };
}

const SYNC_NOW_RESULT: Record<RunNowResult, FormState> = {
  done: { ok: true, message: "已与 AtomGit 同步" },
  busy: { ok: true, message: "已有同步正在进行，你的改动会包含在内，请稍后刷新查看结果" },
  queued: { ok: true, message: "已加入同步队列，稍后会自动同步" },
  retrying: { ok: false, message: "同步失败，已加入重试队列" },
  failed: { ok: false, message: "同步失败，已停止重试，请管理员在「系统设置」中查看错误" },
};

/** RAT/admin: run this requirement's AtomGit sync now, ahead of the queue. */
export async function syncNowAction(requirementId: string): Promise<FormState> {
  const user = await requireUser();
  if (!userIsRat(user) && !userIsAdmin(user)) return { ok: false, message: "没有权限" };
  const key = `atomgit.sync:${requirementId}`;
  await enqueueJob(db, "atomgit.sync", { requirementId }, key);
  const result = await runJobNow(key);
  refreshAll();
  return SYNC_NOW_RESULT[result];
}
