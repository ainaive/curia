import { describe, expect, test } from "bun:test";
import {
  autoMapColumns,
  orphanedMerges,
  parseDate,
  parseValue,
  parseVocab,
  unrecognisedValues,
  valueMappingRows,
  validateRows,
  withoutResolvableCommunityMappings,
  communityValueMatchesAlias,
  staleCommunityMappings,
  type ImportContext,
  type ImportMappingInput,
  type NamedOption,
} from "./import";

describe("autoMapColumns", () => {
  test("a community contact does not supply the requesting community", () => {
    expect(autoMapColumns(["需求标题", "社区负责人"])).toEqual({ 0: "title", 1: "submitter" });
  });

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

  test("recognises the history tracker headers", () => {
    const headers = [
      "驺吾编号",
      "驺吾需求名称",
      "需求来源",
      "管道优先级",
      "邮件名称",
      "RR单",
      "发布计划",
      "AtomGit创建时间",
      "用户issue",
      "提出社区",
      "AtomGit需求状态",
      "codearts归属",
      "codearts需求状态",
      "社区优先级",
      "社区优先级排序",
      "社区期望上线时间",
      "期望版本",
      "预排期",
      "备注",
      "客户沟通结论",
      "负责人",
    ];
    expect(autoMapColumns(headers)).toMatchObject({
      0: "externalRefs",
      1: "titleFallback",
      3: "urgency",
      4: "title",
      5: "externalRefs",
      8: "externalRefs",
      9: "team",
      10: "status",
      15: "expectedDate",
      20: "submitter",
    });
    expect(autoMapColumns(["驺吾需求名称"])).toEqual({ 0: "title" });
  });

  test("an exact fallback wins before a weak title alias", () => {
    const mapped = autoMapColumns(["驺吾需求名称", "需求名称说明"]);
    expect(mapped[0]).toBe("title");
    expect(mapped[1]).not.toBe("title");
  });

  test("an explicit 提交人 column wins over a contact column regardless of order", () => {
    // The contact column comes first, but the real submitter column is the
    // one that names the person who raised the requirement.
    const contactFirst = autoMapColumns(["需求标题", "社区负责人", "提交人", "提出社区"]);
    expect(contactFirst[1]).toBeUndefined();
    expect(contactFirst[2]).toBe("submitter");
  });

  test("a contact column is never read as a community", () => {
    // 社区负责人 contains 社区; with the submitter taken it must not fall
    // through to the community field and turn the contact into a community.
    const mapped = autoMapColumns(["需求标题", "提交人", "社区负责人"]);
    expect(mapped[1]).toBe("submitter");
    expect(mapped[2]).toBeUndefined();
    expect(Object.values(mapped)).not.toContain("team");
  });

  test("a contact column stands in for the submitter when there is no 提交人", () => {
    expect(autoMapColumns(["需求标题", "社区联系人", "提出社区"])[1]).toBe("submitter");
    expect(autoMapColumns(["需求标题", "社区负责人", "提出社区"])[1]).toBe("submitter");
    expect(autoMapColumns(["社区联系人", "负责人"])).toEqual({ 1: "submitter" });
  });

  test("contact fallback skips columns claimed by the template", () => {
    const template = { 社区负责人: "externalRefs", 联系人: "description" } as const;
    expect(autoMapColumns(["需求标题", "社区负责人", "联系人"], template)).toEqual({
      0: "title",
      1: "externalRefs",
      2: "description",
    });
    expect(autoMapColumns(["社区负责人", "社区联系人"], template)).toEqual({
      0: "externalRefs",
      1: "submitter",
    });
  });

  test("annotated submitters take priority over contacts in either order", () => {
    for (const contact of ["社区负责人", "负责人", "提出社区联系人", "部门负责人", "团队联系人"]) {
      expect(autoMapColumns([contact, "提交人（姓名）"])).toEqual({ 1: "submitter" });
      expect(autoMapColumns(["提交人（姓名）", contact])).toEqual({ 0: "submitter" });
    }
    expect(autoMapColumns(["部门负责人", "提交人（姓名/部门）"])).toEqual({ 1: "submitter" });
    expect(autoMapColumns(["所属部门联系人电话"])).toEqual({});
  });

  test("person details and developer contacts never name the submitter", () => {
    // A department is not a person, so it is never the submitter.
    expect(autoMapColumns(["需求标题", "提交人部门", "提出社区"])).toEqual({
      0: "title",
      2: "team",
    });
    // Contact details about the submitter do not outrank a responsible person.
    expect(autoMapColumns(["需求标题", "负责人", "提交人邮箱", "提出社区"])).toEqual({
      0: "title",
      1: "submitter",
      3: "team",
    });
    // A developer's contact is not the requester; the community contact is.
    expect(autoMapColumns(["需求标题", "开发团队联系人", "社区负责人", "提出社区"])).toEqual({
      0: "title",
      2: "submitter",
      3: "team",
    });
  });

  test("every previously supported submitter header still names the submitter", () => {
    // Checked with a community contact also present, so a lost alias would
    // show up as the contact being chosen instead. The title column is there
    // because a real sheet always has one.
    for (const header of [
      "Submitter",
      "需求提交人",
      "提交人（AtomGit 用户名）",
      "提交人",
      "提出人",
    ]) {
      expect(autoMapColumns(["需求标题", header, "社区负责人"])).toEqual({
        0: "title",
        1: "submitter",
      });
      expect(autoMapColumns(["需求标题", "社区负责人", header])).toEqual({
        0: "title",
        2: "submitter",
      });
    }
  });

  test("a legacy department or team column is the community, not the submitter", () => {
    // Older sheets record the community as the submitter's department or
    // team. Alone, that column is the community; rows must not silently fall
    // back to the community chosen on upload.
    for (const header of ["提交人部门", "提交人团队"]) {
      expect(autoMapColumns(["需求标题", header])).toEqual({ 0: "title", 1: "team" });
    }
  });

  test("an explicit community column beats a legacy department in either order", () => {
    // 提交人部门 is only a fallback for the community. When the sheet also
    // names the community explicitly, that column decides regardless of
    // which of the two comes first.
    expect(autoMapColumns(["需求标题", "提交人部门", "提出社区", "提交人"])).toEqual({
      0: "title",
      2: "team",
      3: "submitter",
    });
    expect(autoMapColumns(["需求标题", "提出社区", "提交人部门", "提交人"])).toEqual({
      0: "title",
      1: "team",
      3: "submitter",
    });
  });

  test("contact details never become the submitter, whatever rank they resemble", () => {
    // 邮箱 and 电话 columns describe how to reach a person, not who raised
    // the requirement, so they are excluded from every submitter rank.
    expect(autoMapColumns(["需求标题", "负责人邮箱", "社区联系人"])).toEqual({
      0: "title",
      2: "submitter",
    });
    expect(autoMapColumns(["需求标题", "社区负责人电话", "社区联系人"])).toEqual({
      0: "title",
      2: "submitter",
    });
    expect(autoMapColumns(["需求标题", "需求提交人邮箱", "负责人"])).toEqual({
      0: "title",
      2: "submitter",
    });
  });

  test("an explicit community beats every legacy community header in either order", () => {
    // 所属部门, 申请团队 and the like are fallbacks for the community. When
    // the sheet names the community explicitly, that column decides no matter
    // which of the two comes first; the result must never depend on order.
    for (const legacy of ["所属部门", "申请团队", "申请部门", "团队（必填）", "提交人部门"]) {
      expect(autoMapColumns(["需求标题", legacy, "提出社区"])).toEqual({
        0: "title",
        2: "team",
      });
      expect(autoMapColumns(["需求标题", "提出社区", legacy])).toEqual({
        0: "title",
        1: "team",
      });
    }
  });

  test("submitter metadata never outranks a real person", () => {
    // A department or email address describes the submitter; it is not them.
    for (const metadata of ["提交人所属部门", "需求提交人部门", "Submitter Email"]) {
      expect(autoMapColumns(["需求标题", metadata, "负责人"])).toEqual({
        0: "title",
        2: "submitter",
      });
    }
  });

  test("a bare community alias matches a whole header only, in every rank", () => {
    // 社区优先级 is a priority and 社区期望上线时间 a date; neither is the
    // community. A real community column elsewhere in the sheet still wins.
    expect(autoMapColumns(["需求标题", "所属部门", "紧急程度", "社区优先级"])).toEqual({
      0: "title",
      1: "team",
      2: "urgency",
    });
    // 社区优先级 itself is a priority, so it is the urgency column.
    expect(autoMapColumns(["需求标题", "社区优先级"])).toEqual({ 0: "title", 1: "urgency" });
  });

  test("an AtomGit account column is the submitter, not metadata", () => {
    // 提交人（AtomGit 账号） holds the submitter's login, so it names the
    // person and outranks a responsible person listed separately.
    for (const header of [
      "提交人（AtomGit 账号）",
      "提交人（AtomGit 用户名）",
      "提交人（AtomGit 账户）",
    ]) {
      expect(autoMapColumns(["需求标题", header, "负责人"])).toEqual({
        0: "title",
        1: "submitter",
      });
    }
  });

  test("a contact-detail header is never the community", () => {
    // 提出社区电话 holds a phone number for the community, not its name.
    // It must not take the community slot ahead of a real community column.
    expect(autoMapColumns(["需求标题", "提交人部门", "提出社区电话"])).toEqual({
      0: "title",
      1: "team",
    });
    expect(autoMapColumns(["需求标题", "提出社区电话"])).toEqual({ 0: "title" });
  });

  test("annotated submitter metadata is not the submitter", () => {
    // 提交人部门（全称） normalises to 提交人部门全称, which no longer ends
    // in 部门, so a suffix check misses it. It still describes the submitter.
    expect(autoMapColumns(["需求标题", "提交人部门（全称）", "负责人"])).toEqual({
      0: "title",
      2: "submitter",
    });
  });

  test("submitter-prefixed metadata is not the community by substring", () => {
    // 提交人所属团队 contains 所属团队, a community alias, but it describes
    // the submitter. The whole 所属部门 header is the community. The prefix
    // is every spelling of the submitter, including 需求提交人.
    for (const header of ["提交人所属团队", "需求提交人所属团队", "需求提出人所属团队"]) {
      expect(autoMapColumns(["需求标题", "所属部门", header])).toEqual({
        0: "title",
        1: "team",
      });
    }
  });

  test("legacy community headers still match alongside contacts and other community fields", () => {
    for (const header of ["所属部门", "申请团队", "团队（必填）"]) {
      expect(
        autoMapColumns(["社区期望上线时间", "开发团队", "所属部门联系人", header, "提交人"]),
      ).toEqual({
        0: "expectedDate",
        3: "team",
        4: "submitter",
      });
    }
    expect(autoMapColumns(["开发团队", "团队优先级"])).toEqual({ 1: "urgency" });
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
  defaultCommunityId: "t-pay",
  teams: [
    { id: "t-pay", name: "支付中台" },
    { id: "t-fe", name: "前端研发部" },
  ],
  allowedCommunityIds: new Set(["t-pay"]),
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
      communityId: "t-pay",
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
    expect(v[0].errors.map((e) => e.message)).toContain("你无权为该社区导入需求");
  });

  test("title fallback, optional date, source status and external refs", () => {
    const history: ImportMappingInput = {
      columns: {
        0: "title",
        1: "titleFallback",
        2: "team",
        3: "expectedDate",
        4: "status",
        5: "externalRefs",
        6: "externalRefs",
      },
      values: { status: { 已完成: "delivered" } },
    };
    const headers = ["标题", "备用标题", "团队", "期望交付", "状态", "RR单", "用户issue"];
    const v = validateRows(
      [
        {
          rowNumber: 2,
          cells: ["", "备用标题", "支付中台", "", "已完成", "RR-1", "https://example.com/1"],
          links: { 5: "https://example.com/rr/1" },
        },
      ],
      history,
      ctx,
      headers,
    )[0];
    expect(v.errors).toEqual([]);
    expect(v.values).toMatchObject({
      title: "备用标题",
      expectedDate: null,
      status: "delivered",
      sourceStatus: "已完成",
    });
    expect(v.values.externalRefs).toEqual([
      { label: "RR单", value: "RR-1", url: "https://example.com/rr/1" },
      {
        label: "用户issue",
        value: "https://example.com/1",
        url: "https://example.com/1",
      },
    ]);
  });

  test("an unmapped source status blocks the row", () => {
    const history: ImportMappingInput = {
      columns: { 0: "title", 1: "team", 2: "status" },
      values: {},
    };
    const v = validateRows(
      [{ rowNumber: 2, cells: ["一个新需求", "支付中台", "已完成"] }],
      history,
      ctx,
      ["标题", "团队", "状态"],
    )[0];
    expect(v.errors.map((e) => e.field)).toContain("status");
    expect(
      unrecognisedValues(
        [{ rowNumber: 2, cells: ["一个新需求", "支付中台", "已完成"] }],
        history,
        ctx,
      ),
    ).toEqual({
      status: ["已完成"],
    });
  });

  test("a target-looking source status still needs an explicit mapping", () => {
    const mapping: ImportMappingInput = {
      columns: { 0: "title", 1: "team", 2: "status" },
      values: {},
    };
    const rows = [{ rowNumber: 2, cells: ["一个新需求", "支付中台", "delivered"] }];
    const v = validateRows(rows, mapping, ctx, ["标题", "团队", "状态"])[0];
    expect(v.errors.map((e) => e.field)).toContain("status");
    expect(unrecognisedValues(rows, mapping, ctx)).toEqual({ status: ["delivered"] });
  });

  test("saved value mappings stay visible for the next save", () => {
    const mapping: ImportMappingInput = {
      columns: { 0: "title", 1: "team", 2: "status" },
      values: { status: { 已完成: "delivered" } },
    };
    const rows = [
      { rowNumber: 2, cells: ["一个新需求", "支付中台", "已完成"] },
      { rowNumber: 3, cells: ["另一个新需求", "支付中台", "开发中"] },
    ];
    expect(valueMappingRows(rows, mapping, ctx)).toEqual(
      expect.arrayContaining([
        { field: "status", raw: "已完成", value: "delivered" },
        { field: "status", raw: "开发中", value: "" },
      ]),
    );
  });

  test("external reference links keep only http(s) urls", () => {
    const v = validateRows(
      [
        {
          rowNumber: 2,
          cells: ["一个新需求", "支付中台", "javascript:alert(1)"],
          links: { 2: "javascript:alert(1)" },
        },
      ],
      { columns: { 0: "title", 1: "team", 2: "externalRefs" }, values: {} },
      ctx,
      ["标题", "团队", "用户issue"],
    )[0];
    expect(v.values.externalRefs).toEqual([
      { label: "用户issue", value: "javascript:alert(1)", url: null },
    ]);
  });

  test("team names match exactly before punctuation is folded", () => {
    const teams = [
      { id: "t-plus", name: "C++" },
      { id: "t-sharp", name: "C#" },
    ];
    const teamCtx: ImportContext = {
      ...ctx,
      teams,
      allowedCommunityIds: new Set(teams.map((t) => t.id)),
    };
    const v = validateRows(
      [
        { rowNumber: 2, cells: ["一个新需求", "C++"] },
        { rowNumber: 3, cells: ["另一个新需求", "C#"] },
      ],
      { columns: { 0: "title", 1: "team" }, values: {} },
      teamCtx,
    );
    expect(v.map((row) => row.values.communityId)).toEqual(["t-plus", "t-sharp"]);
  });

  test("ambiguous punctuation-folded teams need a value mapping", () => {
    const teams = [
      { id: "t-space", name: "Open Harmony" },
      { id: "t-plain", name: "OpenHarmony" },
    ];
    const teamCtx: ImportContext = {
      ...ctx,
      teams,
      allowedCommunityIds: new Set(teams.map((t) => t.id)),
    };
    const rows = [{ rowNumber: 2, cells: ["一个新需求", "Open-Harmony"] }];
    const mapping: ImportMappingInput = { columns: { 0: "title", 1: "team" }, values: {} };
    const v = validateRows(rows, mapping, teamCtx);
    expect(v[0].errors[0].message).toContain("无法唯一匹配");
    expect(unrecognisedValues(rows, mapping, teamCtx)).toEqual({ team: ["Open-Harmony"] });
    const mapped = validateRows(
      rows,
      { ...mapping, values: { team: { "Open-Harmony": "t-space" } } },
      teamCtx,
    );
    expect(mapped[0].values.communityId).toBe("t-space");
  });

  test("team aliases resolve to the same canonical team", () => {
    const teamCtx: ImportContext = {
      ...ctx,
      teams: [{ id: "t-jiuwen", name: "openJiuwen", aliases: ["openjiuwen社区"] }],
      allowedCommunityIds: new Set(["t-jiuwen"]),
    };
    const v = validateRows(
      [
        { rowNumber: 2, cells: ["一个团队别名需求", "openjiuwen"] },
        { rowNumber: 3, cells: ["另一个团队别名需求", "openJiuwen"] },
        { rowNumber: 4, cells: ["第三个团队别名需求", "openjiuwen社区"] },
      ],
      { columns: { 0: "title", 1: "team" }, values: {} },
      teamCtx,
    );
    expect(v.map((row) => row.values.communityId)).toEqual(["t-jiuwen", "t-jiuwen", "t-jiuwen"]);
  });

  test("name and alias spellings for the same team do not create ambiguity", () => {
    const teamCtx: ImportContext = {
      ...ctx,
      teams: [{ id: "t-jiuwen", name: "OpenJiuwen", aliases: ["Open-Jiuwen"] }],
      allowedCommunityIds: new Set(["t-jiuwen"]),
    };
    const [row] = validateRows(
      [{ rowNumber: 2, cells: ["一个团队别名需求", "Open Jiuwen"] }],
      { columns: { 0: "title", 1: "team" }, values: {} },
      teamCtx,
    );
    expect(row.values.communityId).toBe("t-jiuwen");
  });

  test("punctuation-only aliases match exactly but never fold to other values", () => {
    const teamCtx: ImportContext = {
      ...ctx,
      teams: [{ id: "t-dash", name: "Dash", aliases: ["-"] }],
      allowedCommunityIds: new Set(["t-dash"]),
    };
    const rows = validateRows(
      [
        { rowNumber: 2, cells: ["一个团队别名需求", "/"] },
        { rowNumber: 3, cells: ["另一个团队别名需求", "-"] },
      ],
      { columns: { 0: "title", 1: "team" }, values: {} },
      teamCtx,
    );
    expect(rows[0].values.communityId).toBeNull();
    expect(rows[1].values.communityId).toBe("t-dash");
  });

  test("a collapsed pair stays unresolved when only one of them was created", () => {
    const teams = [{ id: "t-plus", name: "C++" }];
    const teamCtx: ImportContext = {
      ...ctx,
      teams,
      allowedCommunityIds: new Set(["t-plus"]),
    };
    const rows = [
      { rowNumber: 2, cells: ["一个新需求", "C++"] },
      { rowNumber: 3, cells: ["另一个新需求", "C#"] },
    ];
    const mapping: ImportMappingInput = { columns: { 0: "title", 1: "team" }, values: {} };
    const v = validateRows(rows, mapping, teamCtx);
    expect(v[0].values.communityId).toBe("t-plus");
    expect(v[1].values.communityId).toBeNull();
    expect(v[1].errors[0].message).toContain("无法唯一匹配");
    expect(unrecognisedValues(rows, mapping, teamCtx)).toEqual({ team: ["C#"] });
    const mapped = validateRows(
      rows,
      { ...mapping, values: { team: { "C#": "t-plus" } } },
      teamCtx,
    );
    expect(mapped[1].values.communityId).toBe("t-plus");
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

describe("withoutResolvableCommunityMappings", () => {
  test("drops a restated mapping: the value resolves to the team it names", () => {
    const teams = [{ id: "t-old", name: "Other", aliases: ["Old-Team"] }];
    expect(
      withoutResolvableCommunityMappings({ team: { "Old Team": "t-old" } }, teams, ["Old Team"])
        .team,
    ).toEqual({});
  });

  test("keeps a manual choice the table now resolves to another team", () => {
    // The admin mapped this value elsewhere on purpose; after an alias is
    // deleted the value may resolve uniquely to a different team, and the
    // worksheet that made it ambiguous is gone. The choice still stands.
    const teams = [{ id: "t-a", name: "A_B" }];
    const values = { team: { "A B": "t-c" } };
    expect(withoutResolvableCommunityMappings(values, teams, ["A B"]).team).toEqual(values.team);
  });

  test("keeps manual choices for genuinely ambiguous source names", () => {
    const teams = [
      { id: "t-a", name: "Alpha" },
      { id: "t-b", name: "Beta" },
    ];
    const values = { team: { "C++": "t-a", "C#": "t-b" } };
    expect(withoutResolvableCommunityMappings(values, teams, ["C++", "C#"]).team).toEqual(
      values.team,
    );
  });
});

describe("communityValueMatchesAlias", () => {
  test("matches exact and folded spellings, but never punctuation-only folds", () => {
    expect(communityValueMatchesAlias("Old Team", "Old-Team")).toBe(true);
    expect(communityValueMatchesAlias("old team", "OLD-TEAM")).toBe(true);
    expect(communityValueMatchesAlias("C#", "无关别名")).toBe(false);
    expect(communityValueMatchesAlias("/", "-")).toBe(false);
    expect(communityValueMatchesAlias("-", "-")).toBe(true);
  });
});

describe("staleCommunityMappings", () => {
  const ab = { id: "t-a", name: "A_B" };
  const b = (aliases: string[]) => ({ id: "t-b", name: "B", aliases });
  const stale = (
    stored: Record<string, string>,
    teamsWithoutChanged: NamedOption[],
    teamsAfter: NamedOption[],
    changed: string[],
  ) => staleCommunityMappings(stored, teamsWithoutChanged, teamsAfter, changed);

  test("flags a value the new alias now routes to another team", () => {
    expect(stale({ "Old Team": "t-stale" }, [b([])], [b(["Old-Team"])], ["Old-Team"])).toEqual([
      "Old Team",
    ]);
  });

  test("keeps a value that resolves to the team it already names", () => {
    expect(stale({ "Old Team": "t-b" }, [b([])], [b(["Old-Team"])], ["Old-Team"])).toEqual([]);
  });

  test("keeps a value that stays ambiguous across the change", () => {
    expect(stale({ "A B": "t-c" }, [ab, b(["A-B"])], [ab, b(["A-B", "A.B"])], ["A.B"])).toEqual([]);
  });

  test("keeps a value the sheet kept ambiguous, which the table alone cannot see", () => {
    // QA-Test and QA Test fold alike; the worksheet held both, so QA Test
    // needed a manual mapping. Another spelling of QA-Test changes nothing
    // for that import, although the stored value alone looks unique.
    const qa = (aliases: string[]) => [{ id: "t-qa", name: "QA-Test", aliases }];
    expect(stale({ "QA Test": "t-other" }, qa([]), qa(["QA_Test"]), ["QA_Test"])).toEqual([]);
  });

  test("keeps a value that already resolved without the changed alias", () => {
    expect(stale({ B: "t-stale" }, [ab, b([])], [ab, b(["Old-Team"])], ["Old-Team"])).toEqual([]);
  });

  test("keeps a value that resolves to nothing afterwards", () => {
    expect(stale({ "Old-Team": "t-stale" }, [b([])], [b([])], ["Old-Team"])).toEqual([]);
  });

  test("leaves values the changed alias does not spell", () => {
    expect(stale({ Other: "t-x" }, [ab, b(["A-B"])], [ab, b(["A-B", "A.B"])], ["A.B"])).toEqual([]);
  });
});
