import { describe, expect, test } from "bun:test";
import ExcelJS from "exceljs";
import {
  buildTemplate,
  TEMPLATE_HEADERS,
  TEMPLATE_HELP_SHEET,
  TEMPLATE_OPTIONS_SHEET,
} from "./excel";
import { parseWorkbook } from "./import";

describe("buildTemplate", () => {
  test("includes the product-line column, example and dropdown", async () => {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await buildTemplate(["支付中台"], ["计算产品线"]));
    const sheet = workbook.getWorksheet("需求清单")!;
    expect(TEMPLATE_HEADERS).toContain("产品线");
    expect(sheet.getRow(1).getCell(4).value).toBe("产品线");
    expect(sheet.getRow(2).getCell(4).value).toBe("计算产品线");
    const options = workbook.getWorksheet("选项")!;
    expect(options.getCell("A2").value).toBe("支付中台");
    expect(options.getCell("B2").value).toBe("计算产品线");
    expect(options.state).toBe("hidden");
    expect(sheet.getRow(2).getCell(3).dataValidation?.formulae?.[0]).toBe("'选项'!$A$2:$A$2");
    expect(sheet.getRow(2).getCell(4).dataValidation?.formulae?.[0]).toBe("'选项'!$B$2:$B$2");
  });
});

describe("buildTemplate options", () => {
  test("commas and quotes stay in cells, not in validation formulas", async () => {
    const team = "支付,中台";
    const productLine = '计算"产品线,一期';
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await buildTemplate([team], [productLine]));
    const sheet = workbook.getWorksheet("需求清单")!;
    const options = workbook.getWorksheet("选项")!;
    expect(options.getCell("A2").value).toBe(team);
    expect(options.getCell("B2").value).toBe(productLine);
    expect(sheet.getRow(2).getCell(3).dataValidation?.formulae?.[0]).toBe("'选项'!$A$2:$A$2");
    expect(sheet.getRow(2).getCell(4).dataValidation?.formulae?.[0]).toBe("'选项'!$B$2:$B$2");
  });
});

describe("parseWorkbook", () => {
  test("ignores the generated template's hidden options and help sheets", async () => {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await buildTemplate(["支付中台"], ["计算产品线"]));
    workbook.getWorksheet("需求清单")!.spliceRows(2, 1);
    const buffer = await workbook.xlsx.writeBuffer();
    await expect(parseWorkbook(buffer as ArrayBuffer)).rejects.toThrow(
      "没有找到包含表头和数据的工作表",
    );
  });
});
