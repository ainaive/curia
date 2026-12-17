import { describe, expect, test } from "bun:test";
import ExcelJS from "exceljs";
import { buildTemplate, TEMPLATE_HEADERS } from "./excel";

describe("buildTemplate", () => {
  test("includes the product-line column, example and dropdown", async () => {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await buildTemplate(["支付中台"], ["计算产品线"]));
    const sheet = workbook.getWorksheet("需求清单")!;
    expect(TEMPLATE_HEADERS).toContain("产品线");
    expect(sheet.getRow(1).getCell(4).value).toBe("产品线");
    expect(sheet.getRow(2).getCell(4).value).toBe("计算产品线");
    expect(sheet.getRow(2).getCell(4).dataValidation?.formulae?.[0]).toContain("计算产品线");
  });
});
