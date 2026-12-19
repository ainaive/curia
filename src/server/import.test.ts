import { beforeEach, describe, expect, test } from "bun:test";
import ExcelJS from "exceljs";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import {
  comment,
  community as community_table,
  importJob,
  mappingTemplate,
  notification,
  plusOne,
  communityAlias,
  productLine,
  requirement,
  requirementEvent,
} from "@/db/schema";
import {
  buildHistoryWorkbook,
  buildProductLineWorkbook,
  buildSampleWorkbook,
  HISTORY_ROWS,
} from "../../test/sample-import";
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
import {
  addCommunityAlias,
  createCommunity,
  lockCommunityNames,
  removeCommunityAlias,
} from "./admin";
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
    communityId: w.pay,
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
      createImportJob(w.submitter, { communityId: w.pay, fileName: "x.xlsx", sheet }),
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
    expect(result).toEqual({ imported: 7, skipped: 2, plusOnes: 1, byStatus: { submitted: 7 } });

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

  test("a repeated upload keeps the contact reference and uses the row's community and submitter", async () => {
    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet("需求表");
    worksheet.addRow(["需求标题", "社区负责人", "所属部门", "提交人（姓名）"]);
    worksheet.addRow(["自定义构建报告", "王磊", "前端研发部", "陈静"]);
    const { sheet } = await parseWorkbook((await workbook.xlsx.writeBuffer()) as ArrayBuffer);
    const upload = () =>
      createImportJob(w.admin, { communityId: w.pay, fileName: "导入.xlsx", sheet });
    await updateMapping(
      w.admin,
      await upload(),
      { columns: { 0: "title", 1: "externalRefs" }, values: {} },
      true,
    );

    const id = await upload();
    const review = await getImportReview(w.admin, id);
    expect(review.summary.ok).toBe(1);
    expect(review.validated[0].values).toMatchObject({
      communityId: w.fe,
      submitterId: w.liaison.id,
      externalRefs: [{ label: "社区负责人", value: "王磊", url: null }],
    });
  });

  test("a conflicting alias rolls back the mapping and template", async () => {
    await addCommunityAlias(w.admin, w.fe, "冲突别名");
    const { sheet } = await parseWorkbook(
      await buildHistoryWorkbook([["", "", "回滚团队", "E2E rollback mapping", "", "", ""]]),
    );
    const id = await createImportJob(w.admin, {
      communityId: w.pay,
      fileName: "回滚.xlsx",
      sheet,
    });
    const { job } = await getImportReview(w.admin, id);
    const mapping = {
      ...job.mapping,
      values: { ...job.mapping.values, team: { 回滚团队: w.pay } },
    };
    await expect(
      updateMapping(w.admin, id, mapping, true, [{ communityId: w.pay, alias: "冲突别名" }]),
    ).rejects.toThrow("别名");
    const [after] = await db.select().from(importJob).where(eq(importJob.id, id));
    expect(after.status).toBe("mapping");
    expect(after.mapping.values.team?.["回滚团队"]).toBeUndefined();
    const templates = await db
      .select()
      .from(mappingTemplate)
      .where(eq(mappingTemplate.communityId, w.pay));
    expect(templates).toEqual([]);
  });

  test("an alias mapping is not saved in the reusable template", async () => {
    const alias = "模板排除别名";
    const { sheet } = await parseWorkbook(
      await buildHistoryWorkbook([["", "", alias, "E2E template alias exclusion", "", "", ""]]),
    );
    const id = await createImportJob(w.admin, {
      communityId: w.pay,
      fileName: "排除.xlsx",
      sheet,
    });
    const { job } = await getImportReview(w.admin, id);
    const mapping = {
      ...job.mapping,
      values: { ...job.mapping.values, team: { [alias]: w.pay } },
    };
    expect(await updateMapping(w.admin, id, mapping, true, [{ communityId: w.pay, alias }])).toBe(
      1,
    );
    const [template] = await db
      .select()
      .from(mappingTemplate)
      .where(eq(mappingTemplate.communityId, w.pay));
    expect(template.values.team?.[alias]).toBeUndefined();

    const [aliasRow] = await db
      .select()
      .from(communityAlias)
      .where(eq(communityAlias.alias, alias));
    await removeCommunityAlias(w.admin, aliasRow.id);
    const second = await createImportJob(w.admin, {
      communityId: w.pay,
      fileName: "排除.xlsx",
      sheet,
    });
    const next = await getImportReview(w.admin, second);
    expect(next.job.mapping.values.team?.[alias]).toBeUndefined();
    expect(next.summary.error).toBe(1);
  });

  test("promoting a raw value to an alias clears its stored template mapping", async () => {
    const raw = "模板清理团队";
    await db.insert(mappingTemplate).values({
      communityId: w.pay,
      headers: {},
      values: { team: { [raw]: w.fe } },
      updatedById: w.admin.id,
    });
    await addCommunityAlias(w.admin, w.pay, raw);
    const [template] = await db
      .select()
      .from(mappingTemplate)
      .where(eq(mappingTemplate.communityId, w.pay));
    expect(template.values.team?.[raw]).toBeUndefined();
  });

  test("removing an alias keeps its stored template mapping", async () => {
    // Once the alias is gone the value resolves to nothing on its own, so
    // the manual mapping is the only thing routing it: it is not stale.
    const raw = "删除别名清理";
    const alias = await addCommunityAlias(w.admin, w.pay, raw);
    await db.insert(mappingTemplate).values({
      communityId: w.pay,
      headers: {},
      values: { team: { [raw]: w.fe } },
      updatedById: w.admin.id,
    });
    await removeCommunityAlias(w.admin, alias.id);
    const [template] = await db
      .select()
      .from(mappingTemplate)
      .where(eq(mappingTemplate.communityId, w.pay));
    expect(template.values.team?.[raw]).toBe(w.fe);
  });

  test("a current team alias wins over a stored template mapping", async () => {
    const raw = "模板冲突团队";
    await db.insert(mappingTemplate).values({
      communityId: w.pay,
      headers: {},
      values: { team: { [raw]: w.fe } },
      updatedById: w.admin.id,
    });
    // The alias is registered through the service, which is also what clears
    // a stored entry that now contradicts it.
    await addCommunityAlias(w.admin, w.pay, raw);
    const { sheet } = await parseWorkbook(
      await buildHistoryWorkbook([["", "", raw, "E2E template conflict", "", "", ""]]),
    );
    const id = await createImportJob(w.admin, {
      communityId: w.pay,
      fileName: "冲突.xlsx",
      sheet,
    });
    const review = await getImportReview(w.admin, id);
    expect(review.job.mapping.values.team?.[raw]).toBeUndefined();
    expect(review.validated[0].values.communityId).toBe(w.pay);
  });

  test("alias cleanup removes only the mappings the alias matches", async () => {
    await db.insert(mappingTemplate).values({
      communityId: w.pay,
      headers: {},
      values: { team: { Classic: w.pay, Extra: w.fe } },
      updatedById: w.admin.id,
    });
    await addCommunityAlias(w.admin, w.fe, "Classic");
    const [template] = await db
      .select()
      .from(mappingTemplate)
      .where(eq(mappingTemplate.communityId, w.pay));
    expect(template.values.team).toEqual({ Extra: w.fe });
  });

  test("a rejected duplicate alias leaves stored mappings untouched", async () => {
    await addCommunityAlias(w.admin, w.fe, "Classic");
    await db.insert(mappingTemplate).values({
      communityId: w.pay,
      headers: {},
      values: { team: { Classic: w.pay } },
      updatedById: w.admin.id,
    });
    await expect(addCommunityAlias(w.admin, w.fe, "Classic")).rejects.toThrow("别名");
    const [template] = await db
      .select()
      .from(mappingTemplate)
      .where(eq(mappingTemplate.communityId, w.pay));
    expect(template.values.team).toEqual({ Classic: w.pay });
  });

  test("an alias change keeps mappings for values that stay ambiguous", async () => {
    // A_B and the alias A-B both fold "A B", so the sheet needs a manual
    // choice; adding or removing a second spelling of the same team must not
    // take that choice away.
    await createCommunity(w.admin, "A_B", w.line);
    await addCommunityAlias(w.admin, w.fe, "A-B");
    await db.insert(mappingTemplate).values({
      communityId: w.pay,
      headers: {},
      values: { team: { "A B": w.pay } },
      updatedById: w.admin.id,
    });
    const { sheet } = await parseWorkbook(
      await buildHistoryWorkbook([["", "", "A B", "E2E ambiguous alias", "", "", ""]]),
    );
    const runImport = async () => {
      const id = await createImportJob(w.admin, {
        communityId: w.pay,
        fileName: "歧义.xlsx",
        sheet,
      });
      const review = await getImportReview(w.admin, id);
      expect(review.validated[0].values.communityId).toBe(w.pay);
      expect(review.summary.error).toBe(0);
    };

    const extra = await addCommunityAlias(w.admin, w.fe, "A.B");
    await runImport();
    await removeCommunityAlias(w.admin, extra.id);
    await runImport();
    const [template] = await db
      .select()
      .from(mappingTemplate)
      .where(eq(mappingTemplate.communityId, w.pay));
    expect(template.values.team).toEqual({ "A B": w.pay });
  });

  test("a manual choice survives template load after its alias is deleted", async () => {
    // A_B and the alias A-B both fold "A B", so the admin mapped it to a
    // third team. Deleting the alias leaves A B alone against A_B, where it
    // resolves uniquely; the stored choice must still be what routes it.
    await createCommunity(w.admin, "A_B", w.line);
    const alias = await addCommunityAlias(w.admin, w.fe, "A-B");
    await db.insert(mappingTemplate).values({
      communityId: w.pay,
      headers: {},
      values: { team: { "A B": w.pay } },
      updatedById: w.admin.id,
    });
    await removeCommunityAlias(w.admin, alias.id);
    const { sheet } = await parseWorkbook(
      await buildHistoryWorkbook([["", "", "A B", "E2E manual choice kept", "", "", ""]]),
    );
    const id = await createImportJob(w.admin, { communityId: w.pay, fileName: "A.xlsx", sheet });
    const review = await getImportReview(w.admin, id);
    expect(review.validated[0].values.communityId).toBe(w.pay);
    expect(review.summary.error).toBe(0);
  });

  test("an alias change keeps a mapping the sheet kept ambiguous", async () => {
    // The worksheet holds both QA-Test and QA Test. They fold alike, so the
    // sheet needs a manual mapping for QA Test even though only one team
    // exists. Adding or removing another spelling of that team changes
    // nothing for this import, so the manual mapping must survive.
    await createCommunity(w.admin, "QA-Test", w.line);
    await db.insert(mappingTemplate).values({
      communityId: w.pay,
      headers: {},
      values: { team: { "QA Test": w.pay } },
      updatedById: w.admin.id,
    });
    const { sheet } = await parseWorkbook(
      await buildHistoryWorkbook([
        ["", "", "QA-Test", "E2E qa exact", "", "", ""],
        ["", "", "QA Test", "E2E qa mapped", "", "", ""],
      ]),
    );
    const runImport = async () => {
      const id = await createImportJob(w.admin, { communityId: w.pay, fileName: "QA.xlsx", sheet });
      const review = await getImportReview(w.admin, id);
      expect(review.summary.error).toBe(0);
      expect(review.validated[1].values.communityId).toBe(w.pay);
    };

    const alias = await addCommunityAlias(w.admin, w.fe, "QA_Test");
    await runImport();
    await removeCommunityAlias(w.admin, alias.id);
    await runImport();
    const [template] = await db
      .select()
      .from(mappingTemplate)
      .where(eq(mappingTemplate.communityId, w.pay));
    expect(template.values.team).toEqual({ "QA Test": w.pay });
  });

  test("an unrelated alias change keeps ambiguous manual mappings", async () => {
    const [cpp] = await createCommunity(w.admin, "C++", w.line);
    await db.insert(mappingTemplate).values({
      communityId: w.pay,
      headers: {},
      values: { team: { "C#": w.fe } },
      updatedById: w.admin.id,
    });
    const alias = await addCommunityAlias(w.admin, w.pay, "无关别名");
    await removeCommunityAlias(w.admin, alias.id);

    const { sheet } = await parseWorkbook(
      await buildHistoryWorkbook([
        ["", "", "C++", "E2E cpp requirement", "", "", ""],
        ["", "", "C#", "E2E csharp requirement", "", "", ""],
      ]),
    );
    const id = await createImportJob(w.admin, {
      communityId: w.pay,
      fileName: "歧义团队.xlsx",
      sheet,
    });
    const review = await getImportReview(w.admin, id);
    expect(review.job.mapping.values.team?.["C#"]).toBe(w.fe);
    expect(review.summary.error).toBe(0);
    expect(review.validated.map((v) => v.values.communityId)).toEqual([cpp.id, w.fe]);
  });

  test("a fuzzy alias takes precedence over a stored template mapping", async () => {
    await db.insert(mappingTemplate).values({
      communityId: w.pay,
      headers: {},
      values: { team: { "Old Team": w.pay } },
      updatedById: w.admin.id,
    });
    await addCommunityAlias(w.admin, w.fe, "Old-Team");
    const { sheet } = await parseWorkbook(
      await buildHistoryWorkbook([["", "", "Old Team", "E2E fuzzy alias template", "", "", ""]]),
    );
    const id = await createImportJob(w.admin, {
      communityId: w.pay,
      fileName: "模糊别名.xlsx",
      sheet,
    });
    const review = await getImportReview(w.admin, id);
    expect(review.job.mapping.values.team?.["Old Team"]).toBeUndefined();
    expect(review.validated[0].values.communityId).toBe(w.fe);
  });

  test("registering a fuzzy alias clears the template mappings it resolves", async () => {
    await db.insert(mappingTemplate).values({
      communityId: w.pay,
      headers: {},
      values: { team: { "Old Team": w.pay } },
      updatedById: w.admin.id,
    });
    await addCommunityAlias(w.admin, w.fe, "Old-Team");
    const [template] = await db
      .select()
      .from(mappingTemplate)
      .where(eq(mappingTemplate.communityId, w.pay));
    expect(template.values.team?.["Old Team"]).toBeUndefined();
  });

  test("a template save waits for the team-name lock", async () => {
    const id = await startJob();
    const { job } = await getImportReview(w.liaison, id);
    let locked!: () => void;
    const ready = new Promise<void>((resolve) => {
      locked = resolve;
    });
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const holding = db.transaction(async (tx) => {
      await lockCommunityNames(tx);
      locked();
      await held;
    });
    await ready;
    let finished = false;
    const save = updateMapping(w.liaison, id, job.mapping, true).then(() => {
      finished = true;
    });
    await Bun.sleep(100);
    try {
      expect(finished).toBe(false);
    } finally {
      release();
    }
    await save;
    await holding;
  });

  test("historical import maps source statuses, external refs and hyperlinks", async () => {
    const { sheet } = await parseWorkbook(await buildHistoryWorkbook());
    const id = await createImportJob(w.admin, {
      communityId: w.pay,
      fileName: "历史需求表.xlsx",
      sheet,
    });
    let review = await getImportReview(w.admin, id);
    expect(review.job.mapping.columns).toMatchObject({
      0: "externalRefs",
      1: "titleFallback",
      2: "team",
      3: "title",
      4: "status",
      5: "externalRefs",
      6: "externalRefs",
    });
    expect(review.job.rows[0].links?.[5]).toBe("https://example.com/rr/1");
    expect(review.summary.error).toBe(2); // 已完成 is not a Curia status yet

    await updateMapping(
      w.admin,
      id,
      {
        ...review.job.mapping,
        values: { status: { 已完成: "delivered" } },
      },
      false,
    );
    review = await getImportReview(w.admin, id);
    expect(review.summary).toMatchObject({ ok: 3, error: 0, duplicate: 0 });

    const result = await commitImport(w.admin, id);
    expect(result).toEqual({
      imported: 3,
      skipped: 0,
      plusOnes: 0,
      byStatus: { delivered: 2, submitted: 1 },
    });

    const rows = await db.select().from(requirement);
    const done = rows.find((r) => r.title === "交易流水导出支持 CSV 分片")!;
    expect(done.status).toBe("delivered");
    expect(done.expectedDate).toBeNull();
    expect(done.externalRefs).toEqual([
      { label: "驺吾编号", value: "G-1", url: null },
      { label: "RR单", value: "RR-1", url: "https://example.com/rr/1" },
      {
        label: "用户issue",
        value: "https://gitcode.example/issues/1",
        url: "https://gitcode.example/issues/1",
      },
    ]);
    const fallback = rows.find((r) => r.title === "驺吾标题备用")!;
    expect(fallback.status).toBe("delivered");

    const event = (
      await db.select().from(requirementEvent).where(eq(requirementEvent.requirementId, done.id))
    ).find((e) => e.action === "import")!;
    expect(event.toStatus).toBe("delivered");
    expect(event.data).toMatchObject({ sourceStatus: "已完成" });
    // Only the submitted row notifies the team's liaison.
    expect(await db.select().from(notification)).toHaveLength(1);
  });

  test("completed historical rows do not notify team liaisons", async () => {
    const { sheet } = await parseWorkbook(await buildHistoryWorkbook([HISTORY_ROWS[0]]));
    const id = await createImportJob(w.admin, {
      communityId: w.pay,
      fileName: "历史需求表.xlsx",
      sheet,
    });
    const { job } = await getImportReview(w.admin, id);
    await updateMapping(
      w.admin,
      id,
      { ...job.mapping, values: { status: { 已完成: "delivered" } } },
      false,
    );
    await commitImport(w.admin, id);
    expect(await db.select().from(notification)).toEqual([]);
  });

  test("only admins may map a source status", async () => {
    const { sheet } = await parseWorkbook(await buildHistoryWorkbook());
    const id = await createImportJob(w.liaison, {
      communityId: w.pay,
      fileName: "历史需求表.xlsx",
      sheet,
    });
    const { job } = await getImportReview(w.liaison, id);
    expect(Object.values(job.mapping.columns)).not.toContain("status");
    await expect(
      updateRow(w.liaison, id, 2, { overrides: { status: "delivered" } }),
    ).rejects.toThrow("只有管理员");
    await expect(
      updateMapping(
        w.liaison,
        id,
        {
          ...job.mapping,
          columns: { ...job.mapping.columns, 4: "status" },
          values: { status: { 已完成: "delivered" } },
        },
        false,
      ),
    ).rejects.toThrow("只有管理员");
  });

  test("an imported team alias resolves to its canonical team", async () => {
    await addCommunityAlias(w.admin, w.pay, "支付中台社区");
    const { sheet } = await parseWorkbook(
      await buildHistoryWorkbook([["", "", "支付中台社区", "团队别名导入需求", "", "", ""]]),
    );
    const id = await createImportJob(w.admin, {
      communityId: w.fe,
      fileName: "团队别名.xlsx",
      sheet,
    });
    const review = await getImportReview(w.admin, id);
    expect(review.summary.error).toBe(0);
    await commitImport(w.admin, id);
    const [row] = await db
      .select()
      .from(requirement)
      .where(eq(requirement.title, "团队别名导入需求"));
    expect(row.communityId).toBe(w.pay);
  });

  test("legacy template and job mappings keep community choices and ignore productLine", async () => {
    const legacy = { team: { 旧称: w.fe }, productLine: { 旧产品线: w.line } };
    await db.insert(mappingTemplate).values({
      communityId: w.pay,
      headers: JSON.parse('{"提出团队":"team","产品线":"productLine"}'),
      values: legacy,
    });
    const id = await createImportJob(w.admin, {
      communityId: w.pay,
      fileName: "旧模板.xlsx",
      sheet: {
        name: "旧模板",
        header: ["需求标题", "提出团队", "产品线"],
        rows: [{ rowNumber: 2, cells: ["导入旧数据", "旧称", "旧产品线"] }],
      },
    });
    const review = await getImportReview(w.admin, id);
    expect(review.job.mapping).toEqual({
      columns: { 0: "title", 1: "team" },
      values: { team: legacy.team },
    });
    expect(review.validated[0].values.communityId).toBe(w.fe);
    await db
      .update(importJob)
      .set({
        mapping: {
          columns: JSON.parse('{"0":"title","1":"team","2":"productLine"}'),
          values: legacy,
        },
      })
      .where(eq(importJob.id, id));
    expect((await getImportReview(w.admin, id)).job.mapping).toEqual(review.job.mapping);
  });

  test("a product-line column is ignored; the line comes from the community", async () => {
    // A requirement's product line follows from its community, so a sheet's
    // 产品线 column is no longer imported. The workbook still has one.
    const [other] = await db.insert(productLine).values({ name: "无关产品线" }).returning();
    const { sheet } = await parseWorkbook(
      await buildProductLineWorkbook({ productLine: "无关产品线" }),
    );
    const id = await createImportJob(w.admin, {
      communityId: w.pay,
      fileName: "产品线.xlsx",
      sheet,
    });
    const review = await getImportReview(w.admin, id);
    expect(Object.values(review.job.mapping.columns)).not.toContain("productLine");
    expect(review.summary.error).toBe(0);
    await commitImport(w.admin, id);
    const [row] = await db
      .select({ communityId: requirement.communityId })
      .from(requirement)
      .where(eq(requirement.title, "产品线导入能力"));
    // The community belongs to the fixture line, not to 无关产品线.
    const [community] = await db
      .select({ productLineId: community_table.productLineId })
      .from(community_table)
      .where(eq(community_table.id, row.communityId));
    expect(community.productLineId).toBe(w.line);
    expect(community.productLineId).not.toBe(other.id);
  });

  test("an explicit 提交人 column wins over a contact column before it", async () => {
    // Four columns in the order a real sheet uses: the community contact
    // comes first, but 李四 is the person who raised the requirement.
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("需求表");
    sheet.addRow(["需求标题", "社区负责人", "提交人", "提出社区"]);
    sheet.addRow(["联系人列在前的需求", "王磊", "陈静", "支付中台"]);
    const { sheet: parsed } = await parseWorkbook(
      (await workbook.xlsx.writeBuffer()) as ArrayBuffer,
    );
    const id = await createImportJob(w.admin, {
      communityId: w.pay,
      fileName: "联系人.xlsx",
      sheet: parsed,
    });
    const review = await getImportReview(w.admin, id);
    expect(review.validated[0].values.submitterId).toBe("lia");
    expect(review.summary.error).toBe(0);
  });

  test("a contact column is not read as a community", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("需求表");
    sheet.addRow(["需求标题", "提交人", "社区负责人"]);
    sheet.addRow(["联系人列在后的需求", "陈静", "王磊"]);
    const { sheet: parsed } = await parseWorkbook(
      (await workbook.xlsx.writeBuffer()) as ArrayBuffer,
    );
    const id = await createImportJob(w.admin, {
      communityId: w.pay,
      fileName: "联系人.xlsx",
      sheet: parsed,
    });
    const review = await getImportReview(w.admin, id);
    // The community is the one chosen on upload; the contact's name was not
    // mistaken for one.
    expect(review.validated[0].values.communityId).toBe(w.pay);
    expect(review.validated[0].errors).toEqual([]);
  });

  test("plus-one comments keep reference links", async () => {
    const { sheet } = await parseWorkbook(
      await buildHistoryWorkbook([
        [
          "G-9",
          "",
          "支付中台",
          "MR 支持多人会签审批",
          "",
          "RR-9",
          "https://example.com/a>b?x=&copy;",
        ],
        ["", "", "支付中台", "支付回调签名校验工具", "", "", ""],
      ]),
    );
    const id = await createImportJob(w.admin, {
      communityId: w.pay,
      fileName: "历史需求表.xlsx",
      sheet,
    });
    const review = await getImportReview(w.admin, id);
    expect(review.summary.duplicate).toBe(1);
    await updateRow(w.admin, id, 2, { resolution: "plus_one" });
    const result = await commitImport(w.admin, id);
    expect(result.plusOnes).toBe(1);

    const [added] = await db.select().from(comment);
    expect(added.bodyMd).toContain("[RR单：RR-9](<https://example.com/rr/1>)");
    expect(added.bodyMd).toContain(
      "[用户issue：https://example.com/a&gt;b?x=&amp;copy;](<https://example.com/a%3Eb?x=&amp;copy;>)",
    );
    const [target] = await db
      .select()
      .from(requirement)
      .where(eq(requirement.title, "MR 支持多人会签审批"));
    expect(target.externalRefs).toEqual([]);
  });
});
