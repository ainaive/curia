import { describe, expect, test } from "bun:test";
import { priorityForScore, suggestPriority, suggestedScore } from "./priority";

describe("suggestedScore", () => {
  test("matches the submit-page example in the design (4 / 多个团队 / 中 → 3.8, P1)", () => {
    expect(suggestPriority({ value: 4, impact: "multi_team", urgency: "medium" })).toEqual({
      score: 3.8,
      priority: "P1",
    });
  });

  test("matches the meeting example (CUR-0430 → 4.4, P0)", () => {
    expect(suggestPriority({ value: 5, impact: "multi_team", urgency: "high" })).toEqual({
      score: 4.4,
      priority: "P0",
    });
  });

  test("spans the full 1–5 range", () => {
    expect(suggestedScore({ value: 1, impact: "team", urgency: "low" })).toBe(1.6);
    expect(suggestedScore({ value: 5, impact: "platform", urgency: "critical" })).toBe(5);
  });

  test("rejects out-of-range values", () => {
    expect(() => suggestedScore({ value: 0, impact: "team", urgency: "low" })).toThrow(RangeError);
    expect(() => suggestedScore({ value: 3.5, impact: "team", urgency: "low" })).toThrow(
      RangeError,
    );
  });
});

describe("priorityForScore", () => {
  test("uses inclusive lower bounds", () => {
    expect(priorityForScore(4.2)).toBe("P0");
    expect(priorityForScore(4.1)).toBe("P1");
    expect(priorityForScore(3.4)).toBe("P1");
    expect(priorityForScore(3.3)).toBe("P2");
    expect(priorityForScore(2.5)).toBe("P2");
    expect(priorityForScore(2.4)).toBe("P3");
  });
});
