"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionResult } from "@/components/curia/action-form";
import { IMPORT_FIELDS, type ImportField, type ImportMappingInput } from "@/domain/import";
import { requireAdmin, requireUser } from "@/lib/auth/session";
import { ServiceError, userIsAdmin } from "@/server/actor";
import { addTeamAliases, createRequestingTeams } from "@/server/admin";
import { commitImport, updateMapping, updateRow } from "@/server/import";

function fail(error: unknown): ActionResult {
  if (error instanceof ServiceError) return { ok: false, message: error.message };
  console.error(error);
  return { ok: false, message: "操作失败，请稍后重试" };
}

const isField = (v: string): v is ImportField => (IMPORT_FIELDS as readonly string[]).includes(v);

/** Reads `col:<index>` selects and `val:<field>:<encoded raw>` value mappings. */
export async function saveMappingAction(_: ActionResult, form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const id = String(form.get("id"));
  const mapping: ImportMappingInput = { columns: {}, values: {} };
  const used = new Set<ImportField>();
  const aliasValues: string[] = [];
  for (const [name, raw] of form.entries()) {
    const value = String(raw);
    if (name.startsWith("alias:") && value) {
      aliasValues.push(decodeURIComponent(name.slice(6)));
    }
    if (name.startsWith("col:") && isField(value)) {
      if (value !== "externalRefs") {
        if (used.has(value)) return { ok: false, message: "每个 Curia 字段只能对应一列" };
        used.add(value);
      }
      mapping.columns[Number(name.slice(4))] = value;
    }
    if (name.startsWith("val:") && value) {
      const [, field, encoded] = name.split(":");
      if (isField(field)) {
        (mapping.values[field] ??= {})[decodeURIComponent(encoded)] = value;
      }
    }
  }
  if (!used.has("title")) return { ok: false, message: "请为「标题」选择一列" };
  if (aliasValues.length > 0 && !userIsAdmin(user)) {
    return { ok: false, message: "只有管理员可以保存团队别名" };
  }
  let aliasEntries: { teamId: string; alias: string }[] = [];
  let createdAliases = 0;
  try {
    aliasEntries = aliasValues.map((alias) => {
      const teamId = mapping.values.team?.[alias];
      if (!teamId) throw new ServiceError(`请先为团队值「${alias}」选择团队`);
      return { teamId, alias };
    });
    await updateMapping(user, id, mapping, form.get("saveTemplate") === "on");
    if (aliasEntries.length > 0) {
      createdAliases = (await addTeamAliases(user, aliasEntries)).created.length;
    }
  } catch (error) {
    return fail(error);
  }
  revalidatePath(`/import/${id}`);
  revalidatePath("/", "layout");
  return {
    ok: true,
    message:
      createdAliases > 0 ? `已应用字段映射，并记住 ${createdAliases} 个团队别名` : "已应用字段映射",
  };
}

export async function createImportTeamsAction(
  _: ActionResult,
  form: FormData,
): Promise<ActionResult> {
  const user = await requireAdmin();
  const id = String(form.get("id"));
  const names = form.getAll("team").map(String);
  try {
    const result = await createRequestingTeams(user, names);
    revalidatePath(`/import/${id}`);
    revalidatePath("/", "layout");
    return {
      ok: true,
      message: result.created.length
        ? `已创建 ${result.created.length} 个团队`
        : "没有新的团队需要创建",
    };
  } catch (error) {
    return fail(error);
  }
}

export async function updateRowAction(_: ActionResult, form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const id = String(form.get("id"));
  const rowNumber = Number(form.get("rowNumber"));
  const overrides: Partial<Record<ImportField, string>> = {};
  for (const [name, raw] of form.entries()) {
    const field = name.startsWith("fix:") ? name.slice(4) : "";
    if (isField(field) && String(raw).trim()) overrides[field] = String(raw).trim();
  }
  const r = String(form.get("resolution") ?? "");
  const resolution =
    r === "reset"
      ? null
      : r === "import" || r === "skip" || r === "plus_one" || r === "merge"
        ? r
        : undefined;
  try {
    await updateRow(user, id, rowNumber, { overrides, resolution });
  } catch (error) {
    return fail(error);
  }
  revalidatePath(`/import/${id}`);
  return { ok: true };
}

export async function commitImportAction(_: ActionResult, form: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const id = String(form.get("id"));
  try {
    await commitImport(user, id);
  } catch (error) {
    return fail(error);
  }
  revalidatePath("/", "layout");
  redirect(`/import/${id}`);
}
