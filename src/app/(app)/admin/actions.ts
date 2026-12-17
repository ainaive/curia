"use server";

import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/components/curia/action-form";
import { ROLES, type Role } from "@/domain/model";
import { registerWebhooks } from "@/integrations/atomgit/sync";
import { requireAdmin } from "@/lib/auth/session";
import { ServiceError } from "@/server/actor";
import {
  addTeamAlias,
  addTeamMember,
  createProductLine,
  createRequestingTeam,
  removeTeamAlias,
  removeTeamMember,
  renameProductLine,
  renameRequestingTeam,
  saveDevTeam,
  setDevTeamArchived,
  setLiaison,
  setUserRoles,
} from "@/server/admin";
import { db } from "@/db";
import { job } from "@/db/schema";
import { eq, sql } from "drizzle-orm";
import { clearDemoData, seedDemoData } from "@/server/demo";
import { drainJobs } from "@/server/jobs";
import "@/server/job-handlers";

function str(form: FormData, key: string) {
  const v = form.get(key);
  return typeof v === "string" ? v.trim() : "";
}

async function run(fn: () => Promise<unknown>, message: string): Promise<ActionResult> {
  try {
    await fn();
  } catch (error) {
    if (error instanceof ServiceError) return { ok: false, message: error.message };
    console.error(error);
    return { ok: false, message: error instanceof Error ? error.message : "操作失败" };
  }
  revalidatePath("/", "layout");
  return { ok: true, message };
}

export async function createTeamAction(_: ActionResult, form: FormData) {
  const user = await requireAdmin();
  return run(() => createRequestingTeam(user, str(form, "name")), "已创建团队");
}

export async function renameTeamAction(_: ActionResult, form: FormData) {
  const user = await requireAdmin();
  return run(() => renameRequestingTeam(user, str(form, "id"), str(form, "name")), "已重命名");
}

export async function addTeamAliasAction(_: ActionResult, form: FormData) {
  const user = await requireAdmin();
  return run(() => addTeamAlias(user, str(form, "teamId"), str(form, "alias")), "已添加团队别名");
}

export async function removeTeamAliasAction(_: ActionResult, form: FormData) {
  const user = await requireAdmin();
  return run(() => removeTeamAlias(user, str(form, "id")), "已删除团队别名");
}

export async function createProductLineAction(_: ActionResult, form: FormData) {
  const user = await requireAdmin();
  return run(() => createProductLine(user, str(form, "name")), "已创建产品线");
}

export async function renameProductLineAction(_: ActionResult, form: FormData) {
  const user = await requireAdmin();
  return run(() => renameProductLine(user, str(form, "id"), str(form, "name")), "已重命名");
}

export async function addMemberAction(_: ActionResult, form: FormData) {
  const user = await requireAdmin();
  return run(
    () =>
      addTeamMember(user, str(form, "teamId"), str(form, "login"), form.get("isLiaison") === "on"),
    "已添加成员",
  );
}

export async function toggleLiaisonAction(form: FormData) {
  const user = await requireAdmin();
  await setLiaison(user, str(form, "teamId"), str(form, "userId"), str(form, "value") === "true");
  revalidatePath("/", "layout");
}

export async function removeMemberAction(form: FormData) {
  const user = await requireAdmin();
  await removeTeamMember(user, str(form, "teamId"), str(form, "userId"));
  revalidatePath("/", "layout");
}

export async function saveDevTeamAction(_: ActionResult, form: FormData) {
  const user = await requireAdmin();
  return run(
    () =>
      saveDevTeam(user, str(form, "id") || null, {
        name: str(form, "name"),
        repo: str(form, "repo"),
        capacityPerRelease: Number(str(form, "capacity")),
      }),
    "已保存开发团队",
  );
}

export async function archiveDevTeamAction(form: FormData) {
  const user = await requireAdmin();
  await setDevTeamArchived(user, str(form, "id"), str(form, "archived") === "true");
  revalidatePath("/", "layout");
}

export async function setRolesAction(_: ActionResult, form: FormData) {
  const user = await requireAdmin();
  const roles = form
    .getAll("roles")
    .map(String)
    .filter((r): r is Role => ROLES.includes(r as Role));
  return run(() => setUserRoles(user, str(form, "userId"), roles), "已更新角色");
}

export async function registerWebhooksAction(): Promise<ActionResult> {
  await requireAdmin();
  try {
    const result = await registerWebhooks();
    const created = result.filter((r) => r.created).length;
    return { ok: true, message: `已检查 ${result.length} 个仓库，新注册 ${created} 个 Webhook` };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "注册失败" };
  }
}

export async function retryJobsAction(): Promise<ActionResult> {
  await requireAdmin();
  await db
    .update(job)
    .set({ status: "pending", attempts: 0, runAfter: sql`now()` })
    .where(eq(job.status, "failed"));
  const { done, failed } = await drainJobs(50);
  revalidatePath("/", "layout");
  return failed > 0
    ? { ok: false, message: `完成 ${done} 个，仍有 ${failed} 个失败` }
    : { ok: true, message: `已处理 ${done} 个任务` };
}

export async function seedDemoAction(): Promise<ActionResult> {
  const user = await requireAdmin();
  let created = 0;
  const result = await run(async () => {
    ({ requirements: created } = await seedDemoData(user));
  }, "");
  return result.ok ? { ok: true, message: `已生成 ${created} 条演示需求` } : result;
}

export async function clearDemoAction(_: ActionResult, form: FormData): Promise<ActionResult> {
  const user = await requireAdmin();
  if (form.get("confirm") !== "on") {
    return { ok: false, message: "请先勾选确认，清除后无法恢复" };
  }
  let removed = 0;
  const result = await run(async () => {
    ({ requirements: removed } = await clearDemoData(user));
  }, "");
  return result.ok ? { ok: true, message: `已清除演示数据（${removed} 条需求）` } : result;
}
