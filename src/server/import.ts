/**
 * Excel import: parse a workbook, keep the wizard's state in an import_job
 * row (so a refresh loses nothing), and commit valid rows as requirements.
 *
 * Ordinary imports land as 已提交 (待接口人确认) even when a liaison imports
 * them, as the design specifies: a spreadsheet collected from many people
 * still deserves the liaison's row-by-row look, which the list's bulk
 * confirm makes cheap. An admin may instead map a source-status column and
 * initialize historical rows in the mapped status (ADR 0022).
 */
import ExcelJS from "exceljs";
import { and, desc, eq, notInArray } from "drizzle-orm";
import { db, type Executor } from "@/db";
import {
  comment,
  importJob,
  mappingTemplate,
  plusOne,
  community,
  communityAlias,
  requirement,
  requirementEvent,
  user,
  watcher,
} from "@/db/schema";
import {
  autoMapColumns,
  IMPORT_FIELDS,
  orphanedMerges,
  communitySourceNames,
  validateRows,
  withoutResolvableCommunityMappings,
  type ImportContext,
  type ImportField,
  type ImportMappingInput,
  type RowInput,
  type ValidatedRow,
} from "@/domain/import";
import { requirementCode, type ExternalRef } from "@/domain/model";
import { suggestPriority } from "@/domain/priority";
import { addCommunityAliasesInTransaction, lockCommunityNames } from "./admin";
import { isGeneratedTemplateHelperSheet } from "./excel";
import { ServiceError, userIsAdmin, type ServiceUser } from "./actor";
import { liaisonIds, notify } from "./notify";

export const MAX_IMPORT_ROWS = 1000;
export const MAX_IMPORT_BYTES = 4 * 1024 * 1024;

export interface ParsedSheet {
  name: string;
  header: string[];
  rows: RowInput[];
}

/* eslint-disable @typescript-eslint/no-explicit-any */
function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) {
    // Excel dates have no zone; exceljs returns them as UTC midnight.
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === "object") {
    const v = value as any;
    if (Array.isArray(v.richText)) return v.richText.map((r: any) => r.text).join("");
    if (v.result !== undefined) return cellText(v.result);
    if (v.text !== undefined) return cellText(v.text);
    if (v.error) return "";
  }
  return String(value).trim();
}
/* eslint-enable @typescript-eslint/no-explicit-any */

function cellLink(cell: ExcelJS.Cell): string | undefined {
  const direct = cell.hyperlink;
  if (typeof direct === "string" && direct) return direct;
  const value = cell.value;
  if (value && typeof value === "object" && "hyperlink" in value) {
    const link = (value as { hyperlink?: unknown }).hyperlink;
    if (typeof link === "string" && link) return link;
  }
  return undefined;
}

function markdownText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/[\\[\]`*_{}]/g, "\\$&");
}

function markdownUrl(url: string): string {
  return url
    .replace(/&/g, "&amp;")
    .replace(/</g, "%3C")
    .replace(/>/g, "%3E")
    .replace(/"/g, "%22")
    .replace(/\\/g, "%5C")
    .replace(/ /g, "%20")
    .replace(/\t/g, "%09")
    .replace(/\r/g, "%0D")
    .replace(/\n/g, "%0A");
}

/** A plus-one comment keeps a reference's display text and its destination. */
function externalRefComment(ref: ExternalRef): string {
  const text = markdownText(`${ref.label}：${ref.value}`);
  return ref.url ? `[${text}](<${markdownUrl(ref.url)}>)` : text;
}

/** First sheet with a header row and at least one data row. */
export async function parseWorkbook(
  buffer: ArrayBuffer,
): Promise<{ sheet: ParsedSheet; sheetNames: string[] }> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer);
  } catch {
    throw new ServiceError("无法读取文件，请上传 .xlsx 格式的 Excel 文件");
  }
  const sheetNames = wb.worksheets.map((ws) => ws.name);
  for (const ws of wb.worksheets) {
    if (ws.state !== "visible") continue;
    const lines: RowInput[] = [];
    ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      const cells: string[] = [];
      const links: Record<number, string> = {};
      for (let c = 1; c <= Math.min(ws.columnCount, 30); c++) {
        const cell = row.getCell(c);
        cells.push(cellText(cell.value));
        const link = cellLink(cell);
        if (link) links[c - 1] = link;
      }
      if (cells.some((x) => x !== ""))
        lines.push({ rowNumber, cells, ...(Object.keys(links).length ? { links } : {}) });
    });
    if (lines.length < 2) continue;
    const [head, ...data] = lines;
    // A sheet sharing a helper's name is skipped only with the generated
    // structure, so third-party sheets named 说明 or 选项 still import.
    if (isGeneratedTemplateHelperSheet(ws.name, head.cells)) continue;
    if (data.length > MAX_IMPORT_ROWS) {
      throw new ServiceError(`单次最多导入 ${MAX_IMPORT_ROWS} 行，当前 ${data.length} 行`);
    }
    return {
      sheet: { name: ws.name, header: head.cells, rows: data },
      sheetNames,
    };
  }
  throw new ServiceError("文件中没有找到包含表头和数据的工作表");
}

function allowedCommunityIds(u: ServiceUser, allCommunityIds: string[]): Set<string> {
  return new Set(
    userIsAdmin(u) ? allCommunityIds : u.teams.filter((t) => t.isLiaison).map((t) => t.id),
  );
}

function hasStatusMapping(mapping: ImportMappingInput): boolean {
  return Object.values(mapping.columns).includes("status");
}

function assertHistoricalImport(u: ServiceUser, mapping: ImportMappingInput) {
  const hasStatusValues = Object.keys(mapping.values.status ?? {}).length > 0;
  if ((hasStatusMapping(mapping) || hasStatusValues) && !userIsAdmin(u)) {
    throw new ServiceError("只有管理员可以按原状态导入");
  }
}

/** The status column and its value mapping are deliberately not saved in a template. */
function withoutStatus(mapping: ImportMappingInput): ImportMappingInput {
  const columns = Object.fromEntries(
    Object.entries(mapping.columns).filter(([, field]) => field !== "status"),
  ) as Record<number, ImportField>;
  const values = { ...mapping.values };
  delete values.status;
  return { columns, values };
}

// Old jobs and templates can still contain the retired productLine key.
// Filter only on read so a rollback can continue using the original JSON.
function currentMapping(mapping: ImportMappingInput): ImportMappingInput {
  return {
    columns: Object.fromEntries(
      Object.entries(mapping.columns).filter(([, field]) => IMPORT_FIELDS.includes(field)),
    ),
    values: Object.fromEntries(
      Object.entries(mapping.values).filter(([field]) =>
        IMPORT_FIELDS.includes(field as ImportField),
      ),
    ),
  };
}

async function loadJob(u: ServiceUser, id: string, tx: Executor = db, lock = false) {
  const query = tx.select().from(importJob).where(eq(importJob.id, id));
  const [job] = await (lock ? query.for("update") : query);
  if (!job) throw new ServiceError("导入任务不存在");
  if (!userIsAdmin(u) && job.createdById !== u.id)
    throw new ServiceError("只能查看自己创建的导入任务");
  return { ...job, mapping: currentMapping(job.mapping) };
}

export async function createImportJob(
  u: ServiceUser,
  { communityId, fileName, sheet }: { communityId: string; fileName: string; sheet: ParsedSheet },
) {
  const [teams, aliases, [template]] = await Promise.all([
    db.select({ id: community.id, name: community.name }).from(community),
    db
      .select({ communityId: communityAlias.communityId, alias: communityAlias.alias })
      .from(communityAlias),
    db.select().from(mappingTemplate).where(eq(mappingTemplate.communityId, communityId)),
  ]);
  if (
    !allowedCommunityIds(
      u,
      teams.map((t) => t.id),
    ).has(communityId)
  ) {
    throw new ServiceError("只有该社区的接口人或管理员可以导入");
  }
  const communityOptions = teams.map((t) => ({
    ...t,
    aliases: aliases.filter((a) => a.communityId === t.id).map((a) => a.alias),
  }));
  const columns = autoMapColumns(sheet.header, template?.headers);
  const initial = currentMapping({
    columns,
    values: withoutResolvableCommunityMappings(
      template?.values ?? {},
      communityOptions,
      communitySourceNames(sheet.rows, { columns, values: {} }),
    ),
  });
  const mapping = userIsAdmin(u) ? initial : withoutStatus(initial);
  const [job] = await db
    .insert(importJob)
    .values({
      communityId,
      createdById: u.id,
      fileName: fileName.slice(0, 200),
      sheetName: sheet.name,
      header: sheet.header,
      mapping,
      rows: sheet.rows,
      status: "mapping",
    })
    .returning({ id: importJob.id });
  return job.id;
}

async function context(u: ServiceUser, defaultCommunityId: string): Promise<ImportContext> {
  const [teams, aliases, users, existing] = await Promise.all([
    db.select({ id: community.id, name: community.name }).from(community),
    db
      .select({ communityId: communityAlias.communityId, alias: communityAlias.alias })
      .from(communityAlias),
    db.select({ id: user.id, name: user.name, login: user.login }).from(user),
    db
      .select({
        id: requirement.id,
        seq: requirement.seq,
        title: requirement.title,
        description: requirement.descriptionMd,
      })
      .from(requirement)
      .where(notInArray(requirement.status, ["withdrawn", "duplicate", "draft"])),
  ]);
  return {
    defaultCommunityId,
    teams: teams.map((t) => ({
      ...t,
      aliases: aliases.filter((a) => a.communityId === t.id).map((a) => a.alias),
    })),
    allowedCommunityIds: allowedCommunityIds(
      u,
      teams.map((t) => t.id),
    ),
    users,
    existing: existing.map((e) => ({
      id: e.id,
      code: requirementCode(e.seq),
      title: e.title,
      description: e.description.slice(0, 200),
    })),
  };
}

export async function getImportReview(u: ServiceUser, id: string) {
  const job = await loadJob(u, id);
  const ctx = await context(u, job.communityId);
  const validated = validateRows(job.rows, job.mapping, ctx, job.header);
  const summary = {
    total: validated.length,
    ok: validated.filter((v) => v.outcome === "ok").length,
    error: validated.filter((v) => v.outcome === "error").length,
    duplicate: validated.filter((v) => v.outcome === "duplicate").length,
    skip: validated.filter((v) => v.outcome === "skip").length,
  };
  return { job, ctx, validated, summary };
}

export async function updateMapping(
  u: ServiceUser,
  id: string,
  mapping: ImportMappingInput,
  saveTemplate: boolean,
  aliases: { communityId: string; alias: string }[] = [],
) {
  assertHistoricalImport(u, mapping);
  if (aliases.length > 0 && !userIsAdmin(u)) {
    throw new ServiceError("只有管理员可以保存社区别名");
  }
  // Locked, like updateRow: both rewrite the job's JSON, and without the lock
  // one save could overwrite the other's change with an older copy.
  return db.transaction(async (tx) => {
    const job = await loadJob(u, id, tx, true);
    if (job.status === "done") throw new ServiceError("该导入已完成");
    if (saveTemplate) await lockCommunityNames(tx);
    // A different column layout can change which rows are duplicates of
    // which, so a saved merge or +1 could silently apply to another row or
    // requirement. Those rows go back to needing a decision.
    const remapped = JSON.stringify(mapping.columns) !== JSON.stringify(job.mapping.columns);
    const rows = job.rows.map((r) =>
      r.resolution === "merge" || r.resolution === "plus_one" ? { ...r, resolution: undefined } : r,
    );
    await tx
      .update(importJob)
      .set({ mapping, status: "review", ...(remapped ? { rows } : {}) })
      .where(eq(importJob.id, id));
    const created =
      aliases.length > 0 ? (await addCommunityAliasesInTransaction(tx, aliases)).created.length : 0;
    if (saveTemplate) {
      const templateMapping = withoutStatus(mapping);
      // A transaction has one connection: read sequentially rather than
      // racing two queries on the same client.
      const teamRows = await tx.select({ id: community.id, name: community.name }).from(community);
      const aliasRows = await tx
        .select({ communityId: communityAlias.communityId, alias: communityAlias.alias })
        .from(communityAlias);
      const communityOptions = teamRows.map((t) => ({
        ...t,
        aliases: aliasRows.filter((a) => a.communityId === t.id).map((a) => a.alias),
      }));
      const values = withoutResolvableCommunityMappings(
        templateMapping.values,
        communityOptions,
        communitySourceNames(job.rows, mapping),
      );
      const headers: Record<string, ImportField> = {};
      for (const [i, field] of Object.entries(templateMapping.columns)) {
        const h = job.header[Number(i)];
        if (h) headers[h] = field;
      }
      await tx
        .insert(mappingTemplate)
        .values({ communityId: job.communityId, headers, values, updatedById: u.id })
        .onConflictDoUpdate({
          target: mappingTemplate.communityId,
          set: { headers, values, updatedById: u.id },
        });
    }
    return created;
  });
}

export async function updateRow(
  u: ServiceUser,
  id: string,
  rowNumber: number,
  patch: { overrides?: RowInput["overrides"]; resolution?: RowInput["resolution"] | null },
) {
  if (patch.overrides?.status !== undefined && !userIsAdmin(u)) {
    throw new ServiceError("只有管理员可以按原状态导入");
  }
  await db.transaction(async (tx) => {
    const job = await loadJob(u, id, tx, true);
    if (job.status === "done") throw new ServiceError("该导入已完成");
    const rows = job.rows.map((r) =>
      r.rowNumber === rowNumber
        ? {
            ...r,
            overrides: { ...r.overrides, ...patch.overrides },
            // null clears an earlier choice ("撤销"); undefined keeps it.
            resolution: patch.resolution === null ? undefined : (patch.resolution ?? r.resolution),
          }
        : r,
    );
    await tx.update(importJob).set({ rows }).where(eq(importJob.id, id));
  });
}

/** Creates requirements for importable rows, +1s for rows resolved as duplicates. */
export async function commitImport(u: ServiceUser, id: string) {
  const { job, validated, summary } = await getImportReview(u, id);
  if (job.status === "done") throw new ServiceError("该导入已完成");
  assertHistoricalImport(u, job.mapping);
  if (!userIsAdmin(u) && validated.some((v) => v.values.status !== "submitted")) {
    throw new ServiceError("只有管理员可以按原状态导入");
  }
  const orphans = orphanedMerges(validated);
  if (orphans.length > 0) {
    const [row, target] = orphans[0];
    throw new ServiceError(
      target
        ? `第 ${row} 行要并入的第 ${target} 行不会导入，请先处理该行或撤销合并`
        : `第 ${row} 行已不再与其他行重复，无法合并，请撤销合并`,
    );
  }
  if (summary.duplicate > 0) throw new ServiceError(`还有 ${summary.duplicate} 条疑似重复需先处理`);
  if (summary.ok === 0) throw new ServiceError("没有可导入的行");

  // Rows merged into another row add their description to it.
  const mergedInto = new Map<number, ValidatedRow[]>();
  for (const v of validated) {
    if (v.resolution === "merge" && v.fileDuplicateOf) {
      const list = mergedInto.get(v.fileDuplicateOf) ?? [];
      list.push(v);
      mergedInto.set(v.fileDuplicateOf, list);
    }
  }

  const result = await db.transaction(async (tx) => {
    let imported = 0;
    let plusOnes = 0;
    const teams = new Map<string, number>();
    const byStatus: Partial<Record<ValidatedRow["values"]["status"], number>> = {};
    for (const v of validated) {
      if (v.outcome === "ok") {
        const merged = mergedInto.get(v.rowNumber) ?? [];
        const description = [
          v.values.description,
          ...merged.map(
            (m) =>
              `（合并自导入文件第 ${m.rowNumber} 行）${m.values.title}\n${m.values.description}`,
          ),
        ]
          .filter(Boolean)
          .join("\n\n");
        const externalRefs = [
          v.values.externalRefs,
          ...merged.map((m) => m.values.externalRefs),
        ].flat();
        const { score, priority } = suggestPriority(v.values);
        const submitterId = v.values.submitterId ?? u.id;
        const [row] = await tx
          .insert(requirement)
          .values({
            title: v.values.title,
            descriptionMd: description,
            type: v.values.type,
            value: v.values.value,
            impact: v.values.impact,
            urgency: v.values.urgency,
            suggestedScore: score,
            suggestedPriority: priority,
            status: v.values.status,
            submitterId,
            onBehalfOf: v.values.submitterId ? null : v.values.submitterText,
            communityId: v.values.communityId!,
            expectedDate: v.values.expectedDate,
            externalRefs,
            submittedAt: new Date(),
          })
          .returning({ id: requirement.id });
        await tx.insert(requirementEvent).values({
          requirementId: row.id,
          actorId: u.id,
          action: "import",
          toStatus: v.values.status,
          data: {
            importJobId: job.id,
            fileName: job.fileName,
            rowNumber: v.rowNumber,
            sourceStatus: v.values.sourceStatus,
          },
        });
        await tx
          .insert(watcher)
          .values(
            [...new Set([submitterId, u.id])].map((userId) => ({ requirementId: row.id, userId })),
          )
          .onConflictDoNothing();
        byStatus[v.values.status] = (byStatus[v.values.status] ?? 0) + 1;
        if (v.values.status === "submitted") {
          teams.set(v.values.communityId!, (teams.get(v.values.communityId!) ?? 0) + 1);
        }
        imported++;
      } else if (v.resolution === "plus_one" && v.duplicate) {
        const supporter = v.values.submitterId ?? u.id;
        const note = `Excel 导入（${job.fileName} 第 ${v.rowNumber} 行）：${v.values.title}`;
        const added = await tx
          .insert(plusOne)
          .values({ requirementId: v.duplicate.id, userId: supporter, note })
          .onConflictDoNothing()
          .returning();
        const refs = v.values.externalRefs.map(externalRefComment).join("\n");
        await tx.insert(comment).values({
          requirementId: v.duplicate.id,
          authorId: u.id,
          bodyMd: [note, v.values.description, refs ? `外部引用：\n${refs}` : ""]
            .filter(Boolean)
            .join("\n\n"),
        });
        if (added.length) {
          await tx
            .update(requirement)
            .set({
              plusOneCount: await tx.$count(plusOne, eq(plusOne.requirementId, v.duplicate.id)),
            })
            .where(eq(requirement.id, v.duplicate.id));
          plusOnes++;
        }
      }
    }
    for (const [communityId, n] of teams) {
      await notify(
        tx,
        await liaisonIds(tx, communityId),
        {
          kind: "needs_confirmation",
          title: `Excel 导入了 ${n} 条需求待你确认（${job.fileName}）`,
        },
        { exclude: u.id },
      );
    }
    const skipped = validated.length - imported - plusOnes;
    const outcome = { imported, skipped, plusOnes, byStatus };
    await tx
      .update(importJob)
      .set({ status: "done", result: outcome })
      .where(and(eq(importJob.id, id), eq(importJob.status, job.status)));
    return outcome;
  });
  return result;
}

export async function recentImports(u: ServiceUser) {
  return db
    .select()
    .from(importJob)
    .where(userIsAdmin(u) ? undefined : eq(importJob.createdById, u.id))
    .orderBy(desc(importJob.createdAt))
    .limit(10);
}
