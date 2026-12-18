// A workbook shaped like the design's import example: renamed headers, a
// team alias (支付组), a vague date (下季度), an empty title, an unknown
// impact value (部分), a likely duplicate of an existing requirement and a
// row duplicated within the file. Used by unit tests and the e2e suite.
import ExcelJS from "exceljs";

export const SAMPLE_HEADERS = [
  "需求名称",
  "详细说明",
  "提出部门",
  "期望上线时间",
  "价值评分",
  "影响面",
  "紧急度",
  "负责人",
  "备注",
];

export const SAMPLE_ROWS: (string | number | Date)[][] = [
  [
    "交易流水导出支持 CSV 分片",
    "对账系统每日需导出 200 万行",
    "支付组",
    new Date(Date.UTC(2027, 1, 28)),
    4,
    "多团队",
    "高",
    "王磊",
    "",
  ],
  ["支付回调签名校验工具", "", "支付中台", "下季度", 3, "本团队", "中", "", ""],
  ["合并请求多人会签", "资金类变更需两人审批", "支付中台", "2027/1/15", 5, "多团队", "高", "", ""],
  ["流水线定时任务支持时区设置", "", "支付中台", "2027-03-10", 2, "本团队", "低", "", ""],
  ["", "", "支付中台", "2027-03-31", 3, "本团队", "中", "", ""],
  ["制品库清理策略可视化", "", "支付中台", "2027-04-15", 3, "本团队", "低", "", "Q4 遗留"],
  ["分支命名规范自动校验", "", "支付中台", "2027-02-20", 3, "部分", "中", "", ""],
  ["仓库 README 模板库", "", "支付中台", "2027-03-31", 2, "本团队", "低", "", ""],
  ["退款工单关联 MR 自动回填", "", "支付中台", "2027-02-10", 3, "本团队", "中", "", ""],
  ["仓库 README 模板库", "希望支持组织级模板", "支付中台", "2027-03-31", 2, "本团队", "低", "", ""],
];

export async function buildSampleWorkbook(): Promise<ArrayBuffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("需求清单");
  ws.addRow(SAMPLE_HEADERS);
  for (const row of SAMPLE_ROWS) ws.addRow(row);
  wb.addWorksheet("说明").addRow(["本表由支付中台汇总"]);
  return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}

/** A small sheet in the shape of the AtomGit/CodeArts tracker. */
export const HISTORY_HEADERS = [
  "驺吾编号",
  "驺吾需求名称",
  "提出社区",
  "邮件名称",
  "AtomGit需求状态",
  "RR单",
  "用户issue",
];

export const HISTORY_ROWS: string[][] = [
  [
    "G-1",
    "内部：汇总需求",
    "支付中台",
    "交易流水导出支持 CSV 分片",
    "已完成",
    "RR-1",
    "https://gitcode.example/issues/1",
  ],
  ["", "", "支付中台", "支付回调签名校验工具", "", "", ""],
  ["", "驺吾标题备用", "支付中台", "", "已完成", "", ""],
];

export async function buildHistoryWorkbook(rows = HISTORY_ROWS): Promise<ArrayBuffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("需求表");
  ws.addRow(HISTORY_HEADERS);
  rows.forEach((row, index) => {
    ws.addRow(row);
    if (row[5]) {
      ws.getCell(index + 2, 6).value = {
        text: { richText: [{ text: row[5] }] },
        hyperlink: `https://example.com/rr/${index + 1}`,
      } as unknown as ExcelJS.CellValue;
    }
  });
  return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}

export async function buildProductLineWorkbook({
  title = "产品线导入能力",
  team = "支付中台",
  productLine = "计算产品线",
}: { title?: string; team?: string; productLine?: string } = {}): Promise<ArrayBuffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("需求表");
  ws.addRow(["邮件名称", "提出社区", "产品线"]);
  ws.addRow([title, team, productLine]);
  return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}
