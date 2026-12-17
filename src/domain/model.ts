/**
 * Shared vocabulary of the Curia domain: statuses, priorities, scoring inputs
 * and their Chinese labels. Pure data — safe to import from client and server.
 */

export const STATUSES = [
  "draft",
  "submitted",
  "returned",
  "pending_review",
  "needs_info",
  "deferred",
  "accepted",
  "rejected",
  "scheduled",
  "delivered",
  "withdrawn",
  "duplicate",
] as const;
export type Status = (typeof STATUSES)[number];

export const STATUS_LABEL: Record<Status, string> = {
  draft: "草稿",
  submitted: "待接口人确认",
  returned: "已退回",
  pending_review: "待评审",
  needs_info: "待澄清",
  deferred: "暂缓",
  accepted: "已接受",
  rejected: "已拒绝",
  scheduled: "已排期",
  delivered: "已交付",
  withdrawn: "已撤回",
  duplicate: "重复",
};

/** Statuses after which a requirement no longer counts as open work. */
export const CLOSED_STATUSES: readonly Status[] = [
  "delivered",
  "rejected",
  "withdrawn",
  "duplicate",
];

/** Outcomes the RAT can record for a requirement under review. */
export const DECISION_OUTCOMES = [
  "accepted",
  "needs_info",
  "deferred",
  "rejected",
  "duplicate",
] as const;
export type DecisionOutcome = (typeof DECISION_OUTCOMES)[number];

export const PRIORITIES = ["P0", "P1", "P2", "P3"] as const;
export type Priority = (typeof PRIORITIES)[number];

export const PRIORITY_LABEL: Record<Priority, string> = {
  P0: "必须 · 合规、安全或阻塞多个团队",
  P1: "重要 · 本季度内交付",
  P2: "一般 · 视容量排期",
  P3: "可选 · 有空余容量再做",
};

export const IMPACTS = ["team", "multi_team", "platform"] as const;
export type Impact = (typeof IMPACTS)[number];
export const IMPACT_LABEL: Record<Impact, string> = {
  team: "本团队",
  multi_team: "多个团队",
  platform: "全平台",
};

export const URGENCIES = ["low", "medium", "high", "critical"] as const;
export type Urgency = (typeof URGENCIES)[number];
export const URGENCY_LABEL: Record<Urgency, string> = {
  low: "低",
  medium: "中",
  high: "高",
  critical: "紧急",
};

export const VALUE_LABEL: Record<number, string> = {
  1: "很低",
  2: "较低",
  3: "中等",
  4: "较高",
  5: "关键",
};

export const REQUIREMENT_TYPES = ["feature", "improvement", "bug", "compliance"] as const;
export type RequirementType = (typeof REQUIREMENT_TYPES)[number];
export const REQUIREMENT_TYPE_LABEL: Record<RequirementType, string> = {
  feature: "新功能",
  improvement: "体验优化",
  bug: "缺陷修复",
  compliance: "合规与安全",
};

/** A reference kept from the system that supplied an imported requirement. */
export interface ExternalRef {
  label: string;
  value: string;
  url: string | null;
}

export const MODULES = ["mr", "repo", "pipeline", "artifact", "issue", "other"] as const;
export type PlatformModule = (typeof MODULES)[number];
export const MODULE_LABEL: Record<PlatformModule, string> = {
  mr: "合并请求（MR）",
  repo: "代码托管",
  pipeline: "流水线",
  artifact: "制品库",
  issue: "Issue",
  other: "其他",
};

export const ROLES = ["admin", "rat", "rat_chair"] as const;
export type Role = (typeof ROLES)[number];
export const ROLE_LABEL: Record<Role, string> = {
  admin: "管理员",
  rat: "RAT 成员",
  rat_chair: "RAT 主持人",
};

export const RELEASE_STATUSES = ["planning", "frozen", "released"] as const;
export type ReleaseStatus = (typeof RELEASE_STATUSES)[number];
export const RELEASE_STATUS_LABEL: Record<ReleaseStatus, string> = {
  planning: "规划中",
  frozen: "已冻结",
  released: "已发布",
};

/** Formats a requirement's sequence number as its public code, e.g. CUR-0042. */
export function requirementCode(seq: number): string {
  return `CUR-${String(seq).padStart(4, "0")}`;
}

/** Parses "CUR-0042" (case-insensitive) back to 42; null when it isn't a code. */
export function parseRequirementCode(code: string): number | null {
  const m = /^cur-(\d+)$/i.exec(code.trim());
  return m ? Number(m[1]) : null;
}
