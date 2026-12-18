import ExcelJS from "exceljs";
import type { ValidatedRow, RowInput } from "@/domain/import";
import {
  IMPACT_LABEL,
  IMPACTS,
  REQUIREMENT_TYPE_LABEL,
  REQUIREMENT_TYPES,
  STATUS_LABEL,
  URGENCIES,
  URGENCY_LABEL,
} from "@/domain/model";
import type { ListRow } from "./queries";

export const TEMPLATE_HELP_SHEET = "说明";
export const TEMPLATE_OPTIONS_SHEET = "选项";

/**
 * A sheet that shares a helper sheet's name is ours only when its header row
 * is exactly the generated structure; a team's own sheet still imports.
 */
export function isGeneratedTemplateHelperSheet(name: string, header: string[]): boolean {
  const matches =
    (name === TEMPLATE_OPTIONS_SHEET && header[0] === "团队" && header[1] === "产品线") ||
    (name === TEMPLATE_HELP_SHEET && header[0] === "字段" && header[1] === "说明");
  // The generated helpers have exactly two columns; any further non-empty
  // header means a team's own worksheet that merely shares the name.
  return Boolean(matches) && header.every((cell, i) => i < 2 || cell === "");
}

const HEADER_FILL: ExcelJS.Fill = {
  type: "pattern",
  pattern: "solid",
  fgColor: { argb: "FFEEF1FB" },
};

function styleHeader(ws: ExcelJS.Worksheet) {
  const header = ws.getRow(1);
  header.font = { bold: true };
  header.fill = HEADER_FILL;
  ws.views = [{ state: "frozen", ySplit: 1 }];
}

export const TEMPLATE_HEADERS = [
  "需求标题",
  "需求描述",
  "提出团队",
  "产品线",
  "期望交付日期",
  "业务价值",
  "影响范围",
  "紧急程度",
  "需求类型",
  "提交人",
];

export async function buildTemplate(teams: string[], productLines: string[]): Promise<ArrayBuffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("需求清单");
  ws.columns = TEMPLATE_HEADERS.map((h, i) => ({
    header: h,
    width: [32, 48, 14, 16, 14, 10, 12, 10, 12, 10][i],
  }));
  ws.addRow([
    "MR 支持多人会签审批",
    "【背景】…\n【期望】…\n【验收标准】…",
    teams[0] ?? "支付中台",
    productLines[0] ?? "",
    "2027-02-28",
    4,
    "多个团队",
    "高",
    "合规与安全",
    "王磊",
  ]);
  styleHeader(ws);
  const list = (values: string[]) => ({
    type: "list" as const,
    allowBlank: true,
    formulae: [`"${values.join(",")}"`],
  });
  // Reference cells instead of embedding labels in a formula: names can
  // contain commas or quotes, and the quoted list is also length-limited.
  const options = wb.addWorksheet(TEMPLATE_OPTIONS_SHEET);
  options.state = "hidden";
  options.getRow(1).values = ["团队", "产品线"];
  teams.forEach((name, i) => {
    options.getCell(i + 2, 1).value = name;
  });
  productLines.forEach((name, i) => {
    options.getCell(i + 2, 2).value = name;
  });
  const fromOptions = (column: "A" | "B", count: number) => ({
    type: "list" as const,
    allowBlank: true,
    formulae: [`'选项'!$${column}$2:$${column}$${count + 1}`],
  });
  for (let r = 2; r <= 500; r++) {
    if (teams.length) ws.getCell(r, 3).dataValidation = fromOptions("A", teams.length);
    if (productLines.length) {
      ws.getCell(r, 4).dataValidation = fromOptions("B", productLines.length);
    }
    ws.getCell(r, 5).numFmt = "yyyy-mm-dd";
    ws.getCell(r, 6).dataValidation = list(["1", "2", "3", "4", "5"]);
    ws.getCell(r, 7).dataValidation = list(IMPACTS.map((i) => IMPACT_LABEL[i]));
    ws.getCell(r, 8).dataValidation = list(URGENCIES.map((u) => URGENCY_LABEL[u]));
    ws.getCell(r, 9).dataValidation = list(REQUIREMENT_TYPES.map((t) => REQUIREMENT_TYPE_LABEL[t]));
  }

  const help = wb.addWorksheet(TEMPLATE_HELP_SHEET);
  help.columns = [{ width: 16 }, { width: 70 }];
  [
    ["字段", "说明"],
    ["需求标题", "必填，一句话说清要解决的问题，60 字以内"],
    ["需求描述", "建议按「背景 / 期望 / 验收标准」填写"],
    ["提出团队", "可留空，留空时使用导入时选择的团队"],
    ["产品线", "可选；填写「产品线」管理中已有名称"],
    ["期望交付日期", "可选，具体日期，如 2027-02-28；「下季度」之类无法识别"],
    ["业务价值", "1 很低 · 2 较低 · 3 中等 · 4 较高 · 5 关键；留空按 3"],
    ["影响范围", "本团队 / 多个团队 / 全平台；留空按本团队"],
    ["紧急程度", "低 / 中 / 高 / 紧急；留空按中"],
    ["需求类型", "新功能 / 体验优化 / 缺陷修复 / 合规与安全；留空按新功能"],
    ["提交人", "姓名或 AtomGit 用户名；找不到时记为代提交"],
  ].forEach((row) => help.addRow(row));
  styleHeader(help);
  return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}

export async function buildErrorReport(
  header: string[],
  rows: RowInput[],
  validated: ValidatedRow[],
): Promise<ArrayBuffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("错误报告");
  ws.addRow(["行号", ...header, "问题"]);
  const byRow = new Map(rows.map((r) => [r.rowNumber, r]));
  for (const v of validated) {
    // A merge held back because its twin won't be imported (or is gone).
    const orphaned = v.resolution === "merge" && v.outcome === "duplicate";
    const problems = orphaned
      ? [
          v.fileDuplicateOf
            ? `要并入的第 ${v.fileDuplicateOf} 行不会导入`
            : "已选择合并，但已不再与其他行重复",
        ]
      : [
          ...v.errors.map((e) => e.message),
          ...(v.outcome === "duplicate" && v.duplicate
            ? [`与 ${v.duplicate.code} ${v.duplicate.title} 相似 ${v.duplicate.score}%`]
            : []),
          ...(v.outcome === "duplicate" && v.fileDuplicateOf
            ? [`与本文件第 ${v.fileDuplicateOf} 行重复`]
            : []),
        ];
    if (problems.length === 0) continue;
    ws.addRow([v.rowNumber, ...(byRow.get(v.rowNumber)?.cells ?? []), problems.join("；")]);
  }
  styleHeader(ws);
  ws.getColumn(header.length + 2).width = 60;
  return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}

export async function buildListExport(rows: ListRow[]): Promise<ArrayBuffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("需求列表");
  ws.columns = [
    { header: "编号", width: 11 },
    { header: "需求标题", width: 40 },
    { header: "提出团队", width: 14 },
    { header: "产品线", width: 16 },
    { header: "提交人", width: 10 },
    { header: "状态", width: 12 },
    { header: "优先级", width: 8 },
    { header: "期望交付", width: 12 },
    { header: "排期版本", width: 10 },
    { header: "+1", width: 6 },
    { header: "最后更新", width: 18 },
  ];
  for (const r of rows) {
    ws.addRow([
      r.code,
      r.title,
      r.teamName,
      r.productLineName ?? "",
      r.submitterName,
      STATUS_LABEL[r.status],
      r.priority,
      r.expectedDate ?? "",
      r.releaseName ?? "",
      r.plusOneCount,
      r.updatedAt,
    ]);
  }
  ws.getColumn(11).numFmt = "yyyy-mm-dd hh:mm";
  styleHeader(ws);
  return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}

export function xlsxResponse(buffer: ArrayBuffer, fileName: string): Response {
  return new Response(buffer, {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      "cache-control": "no-store",
    },
  });
}
