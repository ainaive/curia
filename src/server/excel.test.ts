import { describe, expect, test } from "bun:test";
import ExcelJS from "exceljs";
import { buildTemplate, TEMPLATE_HEADERS } from "./excel";
import { parseWorkbook } from "./import";

describe("buildTemplate", () => {
  test("has a community column with a dropdown and no product-line column", async () => {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await buildTemplate(["支付中台"]));
    const sheet = workbook.getWorksheet("需求清单")!;
    expect(TEMPLATE_HEADERS).toContain("提出社区");
    // A requirement's product line comes from its community, so it is not a column.
    expect(TEMPLATE_HEADERS).not.toContain("产品线");
    expect(sheet.getRow(1).getCell(3).value).toBe("提出社区");
    expect(sheet.getRow(2).getCell(3).value).toBe("支付中台");
    const options = workbook.getWorksheet("选项")!;
    expect(options.getCell("A1").value).toBe("社区");
    expect(options.getCell("A2").value).toBe("支付中台");
    expect(options.state).toBe("hidden");
    expect(sheet.getRow(2).getCell(3).dataValidation?.formulae?.[0]).toBe("'选项'!$A$2:$A$2");
    expect(sheet.getRow(2).getCell(4).dataValidation?.formulae?.[0]).toBeUndefined();
  });
});

describe("buildTemplate options", () => {
  test("commas and quotes stay in cells, not in validation formulas", async () => {
    const community = '支付,中台"一期';
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await buildTemplate([community]));
    const sheet = workbook.getWorksheet("需求清单")!;
    expect(workbook.getWorksheet("选项")!.getCell("A2").value).toBe(community);
    expect(sheet.getRow(2).getCell(3).dataValidation?.formulae?.[0]).toBe("'选项'!$A$2:$A$2");
  });
});

describe("parseWorkbook", () => {
  test("ignores the generated template's hidden options and help sheets", async () => {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await buildTemplate(["支付中台"]));
    workbook.getWorksheet("需求清单")!.spliceRows(2, 1);
    const buffer = await workbook.xlsx.writeBuffer();
    await expect(parseWorkbook(buffer as ArrayBuffer)).rejects.toThrow(
      "没有找到包含表头和数据的工作表",
    );
  });

  test("a visible sheet named 说明 with requirement headers still imports", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("说明");
    sheet.addRow(["需求标题", "提出社区"]);
    sheet.addRow(["说明表需求", "支付中台"]);
    const buffer = await workbook.xlsx.writeBuffer();
    const parsed = await parseWorkbook(buffer as ArrayBuffer);
    expect(parsed.sheet.name).toBe("说明");
    expect(parsed.sheet.rows).toHaveLength(1);
  });

  test.each([
    { header: ["社区"], values: ["支付中台"] },
    { header: ["团队", "产品线"], values: ["支付中台", "计算产品线"] },
  ])("skips a visible 选项 helper with headers $header", async ({ header, values }) => {
    const workbook = new ExcelJS.Workbook();
    const options = workbook.addWorksheet("选项");
    options.addRow(header);
    options.addRow(values);
    const archives = workbook.addWorksheet("Archives");
    archives.addRow(["需求标题", "提出社区"]);
    archives.addRow(["归档需求", "支付中台"]);
    const buffer = await workbook.xlsx.writeBuffer();
    const parsed = await parseWorkbook(buffer as ArrayBuffer);
    expect(parsed.sheet.name).toBe("Archives");
  });

  test("a sheet named 选项 with extra headers wins over a later sheet", async () => {
    const workbook = new ExcelJS.Workbook();
    const options = workbook.addWorksheet("选项");
    options.addRow(["社区", "需求标题"]);
    options.addRow(["支付中台", "选项表需求"]);
    const archives = workbook.addWorksheet("Archives");
    archives.addRow(["需求标题", "提出社区"]);
    archives.addRow(["归档需求", "支付中台"]);
    const buffer = await workbook.xlsx.writeBuffer();
    const parsed = await parseWorkbook(buffer as ArrayBuffer);
    expect(parsed.sheet.name).toBe("选项");
  });
});
