import { describe, expect, test } from "bun:test";
import { formatDate, formatEffort, formatRelative } from "./format";

describe("formatDate", () => {
  test("uses Beijing time", () => {
    // 2026-12-11T17:00Z is already Dec 12 in Beijing.
    expect(formatDate(new Date("2026-12-11T17:00:00Z"))).toBe("2026-12-12");
  });
});

describe("formatRelative", () => {
  const now = new Date("2026-12-12T06:00:00Z"); // 14:00 Beijing
  test("recent times", () => {
    expect(formatRelative(new Date("2026-12-12T05:59:30Z"), now)).toBe("刚刚");
    expect(formatRelative(new Date("2026-12-12T05:55:00Z"), now)).toBe("5 分钟前");
    expect(formatRelative(new Date("2026-12-12T04:00:00Z"), now)).toBe("2 小时前");
  });
  test("yesterday and older", () => {
    expect(formatRelative(new Date("2026-12-11T06:00:00Z"), now)).toBe("昨天");
    expect(formatRelative(new Date("2026-12-10T06:00:00Z"), now)).toBe("12-10");
    expect(formatRelative(new Date("2025-12-10T06:00:00Z"), now)).toBe("2025-12-10");
  });
});

describe("formatEffort", () => {
  test("trims trailing zeros", () => {
    expect(formatEffort(3)).toBe("3");
    expect(formatEffort(1.5)).toBe("1.5");
    expect(formatEffort(2.25)).toBe("2.3");
  });
});
