const TZ = "Asia/Shanghai";

const dateFmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ });
const monthDayFmt = new Intl.DateTimeFormat("zh-CN", {
  timeZone: TZ,
  month: "2-digit",
  day: "2-digit",
});
const timeFmt = new Intl.DateTimeFormat("zh-CN", {
  timeZone: TZ,
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

/** 2026-12-10 (Beijing time). */
export function formatDate(d: Date | string): string {
  return dateFmt.format(typeof d === "string" ? new Date(d) : d);
}

/** 12-10 */
export function formatMonthDay(d: Date | string): string {
  return monthDayFmt.format(typeof d === "string" ? new Date(d) : d).replace("/", "-");
}

/** 12-10 14:32 */
export function formatDateTime(d: Date | string): string {
  const date = typeof d === "string" ? new Date(d) : d;
  return `${formatMonthDay(date)} ${timeFmt.format(date)}`;
}

/** "刚刚", "5 分钟前", "2 小时前", "昨天", or "12-10" — the list's 更新 column. */
export function formatRelative(d: Date, now: Date = new Date()): string {
  const seconds = Math.round((now.getTime() - d.getTime()) / 1000);
  if (seconds < 60) return "刚刚";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分钟前`;
  if (seconds < 86_400 && formatDate(d) === formatDate(now)) {
    return `${Math.floor(seconds / 3600)} 小时前`;
  }
  const yesterday = new Date(now.getTime() - 86_400_000);
  if (formatDate(d) === formatDate(yesterday)) return "昨天";
  return formatDate(d).slice(0, 4) === formatDate(now).slice(0, 4)
    ? formatMonthDay(d)
    : formatDate(d);
}

/** "3" → "3", "1.5" → "1.5", 2.25 → "2.3" (person-weeks). */
export function formatEffort(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1).replace(/\.0$/, "");
}
