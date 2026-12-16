import { beforeEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { mappingTemplate, plusOne, requirement, requirementEvent } from "@/db/schema";
import { buildSampleWorkbook } from "../../test/sample-import";
import { buildErrorReport } from "./excel";
import { requirementInput, resetData, seedWorld, type World } from "../../test/fixtures";
import {
  createImportJob,
  commitImport,
  getImportReview,
  parseWorkbook,
  updateMapping,
  updateRow,
} from "./import";
import { createRequirement } from "./requirements";

let w: World;
beforeEach(async () => {
  await resetData();
  w = await seedWorld();
  // The requirement the sheet's "合并请求多人会签" row duplicates.
  await createRequirement(w.liaison, requirementInput(w.pay), { submit: true });
});

async function startJob() {
  const { sheet } = await parseWorkbook(await buildSampleWorkbook());
  return createImportJob(w.liaison, {
    teamId: w.pay,
    fileName: "2027Q1_支付中台需求汇总.xlsx",
    sheet,
  });
}

describe("parseWorkbook", () => {
  test("reads the first sheet with data, with dates as ISO strings", async () => {
    const { sheet, sheetNames } = await parseWorkbook(await buildSampleWorkbook());
    expect(sheetNames).toEqual(["需求清单", "说明"]);
    expect(sheet.header[0]).toBe("需求名称");
    expect(sheet.rows).toHaveLength(10);
    expect(sheet.rows[0]).toMatchObject({ rowNumber: 2 });
    expect(sheet.rows[0].cells[3]).toBe("2027-02-28");
  });

  test("rejects files that are not xlsx", async () => {
    await expect(
      parseWorkbook(new TextEncoder().encode("a,b\n1,2").buffer as ArrayBuffer),
    ).rejects.toThrow("无法读取文件");
  });
});

describe("import flow", () => {
  test("only liaisons of the team (or admins) can import", async () => {
    const { sheet } = await parseWorkbook(await buildSampleWorkbook());
    await expect(
      createImportJob(w.submitter, { teamId: w.pay, fileName: "x.xlsx", sheet }),
    ).rejects.toThrow("接口人或管理员");
  });

  test("auto-maps, flags problems, then imports the resolved rows", async () => {
    const id = await startJob();
    let review = await getImportReview(w.liaison, id);
    expect(review.job.mapping.columns).toMatchObject({ 0: "title", 2: "team", 3: "expectedDate" });
    // 支付组 (unknown team), 下季度, the empty title and 部分 are errors until fixed.
    expect(review.summary).toMatchObject({ total: 10, ok: 4, error: 4, duplicate: 2 });

    // Value mapping (支付组 → 支付中台, 部分 → 多个团队), saved as the team template.
    await updateMapping(
      w.liaison,
      id,
      {
        ...review.job.mapping,
        values: { team: { 支付组: w.pay }, impact: { 部分: "multi_team" } },
      },
      true,
    );
    review = await getImportReview(w.liaison, id);
    expect(review.summary).toMatchObject({ ok: 6, error: 2, duplicate: 2 });

    // Fix the vague date, +1 the duplicate, merge the in-file duplicate, skip the empty row.
    await updateRow(w.liaison, id, 3, { overrides: { expectedDate: "2027-04-01" } });
    await updateRow(w.liaison, id, 4, { resolution: "plus_one" });
    await updateRow(w.liaison, id, 11, { resolution: "merge" });
    await updateRow(w.liaison, id, 6, { resolution: "skip" });
    review = await getImportReview(w.liaison, id);
    expect(review.summary).toMatchObject({ ok: 7, error: 0, duplicate: 0 });

    const result = await commitImport(w.liaison, id);
    expect(result).toEqual({ imported: 7, skipped: 2, plusOnes: 1 });

    const rows = await db.select().from(requirement).where(eq(requirement.status, "submitted"));
    expect(rows).toHaveLength(7);
    const readme = rows.find((r) => r.title === "仓库 README 模板库")!;
    expect(readme.descriptionMd).toContain("合并自导入文件第 11 行");
    const tx = rows.find((r) => r.title === "交易流水导出支持 CSV 分片")!;
    expect(tx).toMatchObject({
      submitterId: "sub",
      impact: "multi_team",
      urgency: "high",
      value: 4,
    });
    const helper = rows.find((r) => r.title === "支付回调签名校验工具")!;
    expect(helper.expectedDate).toBe("2027-04-01");

    const events = await db
      .select()
      .from(requirementEvent)
      .where(eq(requirementEvent.action, "import"));
    expect(events).toHaveLength(7);
    expect(await db.select().from(plusOne)).toHaveLength(1);
    expect(await db.select().from(mappingTemplate)).toHaveLength(1);

    await expect(commitImport(w.liaison, id)).rejects.toThrow("该导入已完成");
  });

  test("blocks commit while duplicates are unresolved", async () => {
    const id = await startJob();
    await expect(commitImport(w.liaison, id)).rejects.toThrow("疑似重复需先处理");
  });

  test("blocks commit when a row is merged into a row that won't be imported", async () => {
    const id = await startJob();
    await updateRow(w.liaison, id, 4, { resolution: "plus_one" });
    await updateRow(w.liaison, id, 11, { resolution: "merge" });
    await updateRow(w.liaison, id, 9, { resolution: "skip" });
    await expect(commitImport(w.liaison, id)).rejects.toThrow("第 11 行要并入的第 9 行不会导入");
    expect(
      await db.select().from(requirementEvent).where(eq(requirementEvent.action, "import")),
    ).toEqual([]);
  });

  test("remapping columns clears merge and +1 decisions, which may now point elsewhere", async () => {
    const id = await startJob();
    await updateRow(w.liaison, id, 4, { resolution: "plus_one" });
    await updateRow(w.liaison, id, 11, { resolution: "merge" });
    await updateRow(w.liaison, id, 6, { resolution: "skip" });
    const { job } = await getImportReview(w.liaison, id);

    // Value mappings alone don't move duplicates, so decisions stay.
    await updateMapping(
      w.liaison,
      id,
      { ...job.mapping, values: { team: { 支付组: w.pay } } },
      false,
    );
    let rows = (await getImportReview(w.liaison, id)).job.rows;
    expect(rows.filter((r) => r.resolution).map((r) => r.rowNumber)).toEqual([4, 6, 11]);

    // A different column layout can change which rows match.
    const columns = { ...job.mapping.columns, 1: "title" as const, 0: "description" as const };
    await updateMapping(w.liaison, id, { ...job.mapping, columns }, false);
    rows = (await getImportReview(w.liaison, id)).job.rows;
    expect(rows.filter((r) => r.resolution).map((r) => [r.rowNumber, r.resolution])).toEqual([
      [6, "skip"],
    ]);
  });

  test("the error report explains rows held back by an orphaned merge", async () => {
    const id = await startJob();
    await updateRow(w.liaison, id, 11, { resolution: "merge" });
    await updateRow(w.liaison, id, 9, { resolution: "skip" });
    const { job, validated } = await getImportReview(w.liaison, id);
    const report = await parseWorkbook(await buildErrorReport(job.header, job.rows, validated));
    const row11 = report.sheet.rows.find((r) => r.cells[0] === "11");
    expect(row11?.cells.at(-1)).toBe("要并入的第 9 行不会导入");
  });

  test("concurrent row edits and mapping saves don't overwrite each other", async () => {
    const id = await startJob();
    const { job } = await getImportReview(w.liaison, id);
    const edits = [2, 3, 5, 7, 8, 10].map((n) =>
      updateRow(w.liaison, id, n, { overrides: { description: `改过第 ${n} 行` } }),
    );
    const mapping = updateMapping(
      w.liaison,
      id,
      { ...job.mapping, values: { team: { 支付组: w.pay } } },
      false,
    );
    await Promise.all([...edits, mapping]);

    const after = (await getImportReview(w.liaison, id)).job;
    expect(after.mapping.values).toEqual({ team: { 支付组: w.pay } });
    for (const n of [2, 3, 5, 7, 8, 10]) {
      expect(after.rows.find((r) => r.rowNumber === n)?.overrides?.description).toBe(
        `改过第 ${n} 行`,
      );
    }
  });

  test("a saved template is applied to the next upload", async () => {
    const first = await startJob();
    const review = await getImportReview(w.liaison, first);
    const columns = { ...review.job.mapping.columns, 7: "submitter" as const };
    await updateMapping(w.liaison, first, { columns, values: { team: { 支付组: w.pay } } }, true);
    const second = await startJob();
    const next = await getImportReview(w.liaison, second);
    expect(next.job.mapping.values).toEqual({ team: { 支付组: w.pay } });
  });
});
