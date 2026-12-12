import { describe, expect, test } from "bun:test";
import {
  IMPORT_DUPLICATE_THRESHOLD,
  SUGGEST_THRESHOLD,
  dice,
  findSimilar,
  normalize,
  similarity,
  tokens,
} from "./similarity";

describe("tokens", () => {
  test("splits Chinese into bigrams and keeps Latin words whole", () => {
    expect([...tokens("MR 会签审批")].sort()).toEqual(["mr", "会签", "审批", "签审"].sort());
  });

  test("normalises full-width characters and case", () => {
    expect(normalize("ＡＰＩ")).toBe("api");
    expect(tokens("Token")).toEqual(tokens("ｔｏｋｅｎ"));
  });

  test("folds platform aliases into one token", () => {
    expect(tokens("合并请求模板")).toEqual(tokens("MR 模板"));
    expect(tokens("Pull Request 模板")).toEqual(tokens("MR 模板"));
  });

  test("ignores punctuation", () => {
    expect(tokens("「建议修改」一键应用！")).toEqual(tokens("建议修改 一键应用"));
  });
});

describe("similarity", () => {
  test("identical titles score 1", () => {
    expect(similarity({ title: "MR 支持多人会签审批" }, { title: "MR 支持多人会签审批" })).toBe(1);
  });

  test("flags the design's import example as a duplicate (合并请求多人会签 ~ CUR-0401)", () => {
    const score = similarity({ title: "合并请求多人会签" }, { title: "MR 支持多人会签审批" });
    expect(score).toBeGreaterThanOrEqual(IMPORT_DUPLICATE_THRESHOLD);
  });

  test("suggests the rate-limit requirement when submitting a near-duplicate", () => {
    const score = similarity(
      { title: "API 调用按 Token 限流" },
      { title: "API 速率限制按 Token 配置" },
    );
    expect(score).toBeGreaterThanOrEqual(SUGGEST_THRESHOLD);
  });

  test("unrelated requirements score low", () => {
    const score = similarity(
      { title: "仓库内嵌 Jupyter 预览" },
      { title: "SSO 对接企业 LDAP 组同步" },
    );
    expect(score).toBeLessThan(SUGGEST_THRESHOLD);
  });

  test("a different description never hides a matching title", () => {
    const score = similarity(
      { title: "合并请求多人会签", description: "资金类变更需两人审批" },
      { title: "MR 支持多人会签审批", description: "【背景】合规要求两人以上评审。" },
    );
    expect(score).toBeGreaterThanOrEqual(IMPORT_DUPLICATE_THRESHOLD);
  });

  test("empty inputs score 0", () => {
    expect(dice(new Set(), new Set(["a"]))).toBe(0);
    expect(similarity({ title: "" }, { title: "MR 模板" })).toBe(0);
  });
});

describe("findSimilar", () => {
  const candidates = [
    { id: 1, title: "MR 自动生成变更说明" },
    { id: 2, title: "MR 评论支持「建议修改」一键应用" },
    { id: 3, title: "流水线支持 ARM64 构建节点" },
  ];

  test("returns matches above the threshold, best first", () => {
    const matches = findSimilar({ title: "合并请求自动生成改动摘要和变更说明" }, candidates);
    expect(matches.map((m) => m.item.id)).toEqual([1]);
  });

  test("respects the limit", () => {
    const matches = findSimilar({ title: "MR" }, candidates, { threshold: 0, limit: 2 });
    expect(matches).toHaveLength(2);
  });
});
