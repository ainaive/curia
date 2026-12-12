"use server";

import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/components/curia/action-form";
import { RELEASE_STATUSES, type ReleaseStatus } from "@/domain/model";
import { requireUser } from "@/lib/auth/session";
import { ServiceError } from "@/server/actor";
import { createRelease, updateRelease } from "@/server/admin";
import { kickJobs } from "@/server/run-jobs";

function fail(error: unknown): ActionResult {
  if (error instanceof ServiceError) return { ok: false, message: error.message };
  console.error(error);
  return { ok: false, message: "操作失败，请稍后重试" };
}

export async function createReleaseAction(_: ActionResult, form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  try {
    await createRelease(
      user,
      String(form.get("name") ?? ""),
      String(form.get("releaseDate") ?? ""),
    );
  } catch (error) {
    return fail(error);
  }
  revalidatePath("/", "layout");
  return { ok: true, message: "已创建版本" };
}

export async function updateReleaseAction(_: ActionResult, form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const status = String(form.get("status") ?? "");
  const releaseDate = String(form.get("releaseDate") ?? "");
  try {
    await updateRelease(user, String(form.get("id")), {
      ...(RELEASE_STATUSES.includes(status as ReleaseStatus)
        ? { status: status as ReleaseStatus }
        : {}),
      ...(releaseDate ? { releaseDate } : {}),
    });
  } catch (error) {
    return fail(error);
  }
  kickJobs();
  revalidatePath("/", "layout");
  return { ok: true, message: "已更新版本" };
}
