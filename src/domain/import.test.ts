import { describe, expect, test } from "bun:test";
import {
  autoMapColumns,
  orphanedMerges,
  parseDate,
  parseValue,
  parseVocab,
  unrecognisedValues,
  validateRows,
  type ImportContext,
  type ImportMappingInput,
} from "./import";

describe("autoMapColumns", () => {
  test("recognises the design's spreadsheet headers", () => {
    const headers = [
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
    expect(autoMapColumns(headers)).toEqual({
      0: "title",
      1: "description",
      2: "team",
      3: "expectedDate",
      4: "value",
      5: "impact",
      6: "urgency",
      7: "submitter",
    });
  });

  test("a saved template wins, by header text", () => {
    expect(autoMapColumns(["负责人", "名称"], { 负责人: "submitter", 名称: "title" })).toEqual({
      0: "submitter",
      1: "title",
    });
  });
});

describe("parseDate", () => {
  test("accepts common spellings and Excel serials", () => {
    expect(parseDate("2027-02-28")).toBe("2027-02-28");
    expect(parseDate("2027/2/28")).toBe("2027-02-28");
    expect(parseDate("2027.2.8")).toBe("2027-02-08");
    expect(parseDate("2027年3月1日")).toBe("2027-03-01");
    expect(parseDate("46446")).toBe("2027-02-28");
    expect(parseDate("2027-02-28T00:00:00.000Z")).toBe("2027-02-28");
  });

  test("rejects vague or impossible dates", () => {
    expect(parseDate("下季度")).toBeNull();
    expect(parseDate("2027-02-30")).toBeNull();
    expect(parseDate("")).toBeNull();
  });
});

describe("values", () => {
  test("business value", () => {
    expect(parseValue("4")).toBe(4);
    expect(parseValue("5分")).toBe(5);
    expect(parseValue("较高")).toBe(4);
    expect(parseValue("7")).toBeNull();
  });

  test("vocabulary aliases", () => {
    expect(parseVocab("impact", "多团队")).toBe("multi_team");
    expect(parseVocab("impact", "部分")).toBeNull();
    expect(parseVocab("urgency", "高")).toBe("high");
    expect(parseVocab("type", "合规")).toBe("compliance");
  });
});

const ctx: ImportContext = {
  defaultTeamId: "t-pay",
  teams: [
    { id: "t-pay", name: "支付中台" },
    { id: "t-fe", name: "前端研发部" },
  ],
  allowedTeamIds: new Set(["t-pay"]),
  users: [{ id: "u-wl", name: "王磊", login: "wanglei" }],
  existing: [{ id: "r-401", code: "CUR-0401", title: "MR 支持多人会签审批", description: "" }],
};

const mapping: ImportMappingInput = {
  columns: {
    0: "title",
    1: "team",
    2: "expectedDate",
    3: "value",
    4: "impact",
    5: "urgency",
    6: "submitter",
  },
  values: {},
};

const row = (rowNumber: number, cells: string[]) => ({ rowNumber, cells });

describe("validateRows", () => {
  test("the design's preview cases", () => {
    const rows = [
      row(2, ["交易流水导出支持 CSV 分片", "支付中台", "2027-02-28", "4", "多团队", "高", "王磊"]),
      row(3, ["支付回调签名校验工具", "支付中台", "下季度", "3", "本团队", "中", ""]),
      row(4, ["合并请求多人会签", "支付中台", "2027-01-15", "5", "多团队", "高", ""]),
      row(6, ["", "支付中台", "2027-03-31", "3", "本团队", "中", ""]),
      row(9, ["分支命名规范自动校验", "支付中台", "2027-02-20", "3", "部分", "中", ""]),
      row(10, ["仓库 README 模板库", "支付中台", "2027-03-31", "2", "本团队", "低", ""]),
      row(27, ["仓库 README 模板库", "支付中台", "2027-03-31", "2", "本团队", "低", ""]),
    ];
    const v = validateRows(rows, mapping, ctx);
    const by = (n: number) => v.find((x) => x.rowNumber === n)!;

    expect(by(2).outcome).toBe("ok");
    expect(by(2).values).toMatchObject({
      teamId: "t-pay",
      expectedDate: "2027-02-28",
      impact: "multi_team",
      urgency: "high",
      submitterId: "u-wl",
    });

    expect(by(3).outcome).toBe("error");
    expect(by(3).errors[0].message).toContain("下季度");

    expect(by(4).outcome).toBe("duplicate");
    expect(by(4).duplicate?.code).toBe("CUR-0401");

    expect(by(6).errors[0].message).toBe("必填字段「标题」为空");
    expect(by(9).errors[0].message).toContain("部分");

    expect(by(10).outcome).toBe("ok");
    expect(by(27).fileDuplicateOf).toBe(10);
    expect(by(27).outcome).toBe("duplicate");
  });

  test("value mapping and resolutions change the outcome", () => {
    const rows = [
      { ...row(9, ["分支命名规范自动校验", "支付中台", "2027-02-20", "3", "部分", "中", ""]) },
      {
        ...row(4, ["合并请求多人会签", "支付中台", "2027-01-15", "5", "多团队", "高", ""]),
        resolution: "plus_one" as const,
      },
      {
        ...row(3, ["支付回调签名校验工具", "支付中台", "下季度", "3", "本团队", "中", ""]),
        overrides: { expectedDate: "2027-04-01" },
      },
    ];
    const v = validateRows(rows, { ...mapping, values: { impact: { 部分: "multi_team" } } }, ctx);
    expect(v.map((x) => x.outcome)).toEqual(["ok", "skip", "ok"]);
    expect(v[0].values.impact).toBe("multi_team");
  });

  test("a row merged into a row that won't be imported needs a decision again", () => {
    const readme = ["仓库 README 模板库", "支付中台", "2027-03-31", "2", "本团队", "低", ""];
    const merged = (target: object) =>
      validateRows(
        [
          { ...row(10, readme), ...target },
          { ...row(27, readme), resolution: "merge" as const },
        ],
        mapping,
        ctx,
      )[1].outcome;
    expect(merged({})).toBe("skip");
    expect(merged({ resolution: "skip" })).toBe("duplicate");
    expect(merged({ overrides: { expectedDate: "下季度" } })).toBe("duplicate");
  });

  test("a merge whose twin is no longer a duplicate needs a decision again", () => {
    // Merged, then the title column was remapped so the rows no longer match.
    const v = validateRows(
      [
        row(10, ["仓库 README 模板库", "支付中台", "2027-03-31", "2", "本团队", "低", ""]),
        {
          ...row(27, ["退款工单关联 MR", "支付中台", "2027-03-31", "2", "本团队", "低", ""]),
          resolution: "merge" as const,
        },
      ],
      mapping,
      ctx,
    );
    expect(v[1].fileDuplicateOf).toBeNull();
    expect(v[1].outcome).toBe("duplicate");
    expect(orphanedMerges(v)).toEqual([[27, null]]);
  });

  test("liaisons can't import for other teams", () => {
    const v = validateRows(
      [row(2, ["标题标题", "前端研发部", "2027-02-28", "3", "本团队", "中", ""])],
      mapping,
      ctx,
    );
    expect(v[0].errors.map((e) => e.message)).toContain("你无权为该团队导入需求");
  });
});

describe("unrecognisedValues", () => {
  test("lists the raw values that need a mapping", () => {
    const rows = [
      row(2, ["a", "支付组", "2027-01-01", "4", "部分", "中", ""]),
      row(3, ["b", "支付中台", "2027-01-01", "4", "多团队", "高", ""]),
    ];
    expect(unrecognisedValues(rows, mapping, ctx)).toEqual({ team: ["支付组"], impact: ["部分"] });
  });
});
