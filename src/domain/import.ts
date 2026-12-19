/**
 * Excel import rules: recognise columns, normalise messy cell values
 * (dates like "2027/2/28" or Excel serials, "多团队" vs "多个团队"), and
 * validate each row, including duplicates against existing requirements and
 * within the file. Pure, so the whole wizard's behaviour is unit-testable.
 */
import {
  type ExternalRef,
  IMPACTS,
  REQUIREMENT_TYPES,
  type Status,
  URGENCIES,
  type Impact,
  type RequirementType,
  type Urgency,
} from "./model";
import { IMPORT_DUPLICATE_THRESHOLD, similarity, type Comparable } from "./similarity";

export const IMPORT_FIELDS = [
  "title",
  "titleFallback",
  "description",
  "team",
  "expectedDate",
  "value",
  "impact",
  "urgency",
  "type",
  "submitter",
  "status",
  "externalRefs",
] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];

export const IMPORT_FIELD_LABEL: Record<ImportField, string> = {
  title: "标题",
  titleFallback: "标题备用列",
  description: "描述",
  team: "提出社区",
  expectedDate: "期望交付日期",
  value: "业务价值",
  impact: "影响范围",
  urgency: "紧急程度",
  type: "需求类型",
  submitter: "提交人",
  status: "按原状态导入",
  externalRefs: "外部引用",
};

/** The target statuses a historical import may set at creation. */
export const IMPORT_TARGET_STATUSES = [
  "submitted",
  "pending_review",
  "accepted",
  "scheduled",
  "delivered",
  "rejected",
] as const satisfies readonly Status[];
export type ImportTargetStatus = (typeof IMPORT_TARGET_STATUSES)[number];

const IMPORT_TARGET_STATUS_SET = new Set<string>(IMPORT_TARGET_STATUSES);

/** One Excel column may feed several of these fields. */
const MULTI_COLUMN_FIELDS = new Set<ImportField>(["externalRefs"]);

// Substring matches would mistake 开发团队 and 社区优先级 for the requesting community.
const EXACT_ONLY_HEADERS = new Set(["社区", "团队", "部门"]);

export const REQUIRED_FIELDS: readonly ImportField[] = ["title"];

/** Header aliases, matched after removing spaces/punctuation and lower-casing. */
const HEADER_SYNONYMS: Record<ImportField, string[]> = {
  title: ["需求标题", "需求名称", "邮件名称", "标题", "名称", "需求", "title", "summary"],
  titleFallback: ["驺吾需求名称", "备用标题", "标题备用"],
  description: ["需求描述", "详细说明", "描述", "说明", "详情", "背景", "description"],
  // The community is matched by rank, not by this list: see communityColumn.
  team: [],
  expectedDate: [
    "期望交付日期",
    "期望交付",
    "期望上线时间",
    "期望上线",
    "上线时间",
    "交付日期",
    "截止日期",
    "duedate",
  ],
  value: ["业务价值", "价值评分", "价值", "value"],
  impact: ["影响范围", "影响面", "影响", "impact"],
  urgency: ["紧急程度", "紧急度", "紧急", "优先级", "urgency"],
  type: ["需求类型", "类型", "type"],
  // Submitters are matched by rank, not by this list: see submitterColumn.
  submitter: [],
  status: ["AtomGit需求状态", "需求状态", "状态"],
  externalRefs: ["驺吾编号", "RR单", "用户issue", "外部引用", "外部编号", "关联单号"],
};

/**
 * Which column names the submitter, by rank. A flat "first header that
 * matches" pass kept mis-assigning person columns: 提交人部门 took the
 * submitter, 提交人邮箱 beat 负责人, and a developer's contact beat the
 * community's. So the columns an explicit person column may have are ranked,
 * and a lower rank is consulted only when no higher one exists.
 *
 * Details about a person (department, email, phone) never name them, and a
 * contact is only a fallback for the submitter, never a preference over one.
 */
// Each rank is matched exactly, then by substring, like every other field, so
// every previously supported header keeps working (需求提交人, Submitter,
// 提交人（AtomGit 用户名）). A lower rank is consulted only when no higher
// one matched, which is what keeps a contact from beating a real submitter.
// How to reach a person or a community, not which one it is. Excluded from
// the community and submitter ranks alike, so 负责人邮箱 or 提出社区电话 can
// never be taken for either.
const CONTACT_DETAIL = /电话|邮箱|手机|地址|微信|邮编/;

// Something about the submitter that is not the submitter: a department, a
// team, an account, an email address. Excluded from every rank before
// candidates are ranked. Headers arrive normalised, so 提交人（姓名/部门） is
// 提交人姓名部门: an explicit submitter whose annotation mentions a department
// is still the person, which is why 姓名 anywhere in the header clears it.
// An AtomGit account is different: 提交人（AtomGit 账号） and 提交人（AtomGit
// 用户名） hold the login of the submitter, so they are identity, not metadata.
const SUBMITTER_METADATA = (header: string) =>
  !header.includes("姓名") &&
  !/atomgit(?:账号|用户名|账户)$/.test(header) &&
  (/部门|团队|单位|账号/.test(header) || /^submitter\s*email$/.test(header));

const SUBMITTER_RANKS: readonly { aliases: string[]; exclude?: RegExp }[] = [
  // An explicit submitter column, possibly annotated: 提交人（姓名）.
  { aliases: ["提交人", "提出人", "submitter"] },
  // A person responsible for the requirement. 开发团队负责人 is a developer's
  // contact, not the requester's.
  { aliases: ["负责人"], exclude: /^开发团队/ },
  // A community contact, when the sheet has nobody more explicit. Contact
  // details (电话, 邮箱, 地址) describe how to reach a person, not who they are.
  {
    aliases: ["联系人", "社区负责人", "社区联系人"],
    exclude: /^开发团队/,
  },
];

/**
 * Which column names the community, by rank. Decided by rank rather than by
 * column order: an explicit 提出社区 must win over a legacy 所属部门 or 申请团队
 * whichever comes first in the sheet, and those legacy headers still serve
 * when the sheet has nothing more explicit. Bare 社区 / 团队 / 部门 match a
 * whole header only, so a person column such as 社区负责人 is never a community.
 */
const COMMUNITY_RANKS: readonly { aliases: string[]; exactOnly?: boolean }[] = [
  { aliases: ["提出社区", "所属社区", "社区", "提出团队", "所属团队", "team"] },
  // These name a department or team as a whole header. Matching them as
  // substrings would read 提交人所属部门, which describes the submitter, as
  // the community.
  { aliases: ["提出部门", "所属部门", "申请团队", "申请部门"], exactOnly: true },
  // Legacy sheets record the community as the submitter's department or team.
  { aliases: ["提交人部门", "提交人团队", "提出人部门", "提出人团队"], exactOnly: true },
  { aliases: ["团队", "部门"], exactOnly: true },
];

/** A header that names a person; it is never the community column. */
const PERSON_HEADER = /负责人|联系人/;

/** The column that names the community, or -1. Saved mappings come first and are not considered here. */
function communityColumn(headers: string[], unmapped: (index: number) => boolean): number {
  // A bare 社区 / 团队 / 部门 matches a whole header only, whatever rank it
  // is in: matching it as a substring would read 社区优先级, a priority, as
  // the community.
  const matches = (alias: string, header: string, exact: boolean) =>
    exact || EXACT_ONLY_HEADERS.has(alias) ? key(alias) === header : header.includes(key(alias));
  // A header about the submitter (提交人所属团队) is not the community even
  // though it contains a community alias. Only exact legacy headers such as
  // 提交人部门 and 提交人团队 name the community, and those are matched above.
  // Derived from the explicit submitter aliases so the two rules cannot
  // drift: 需求提交人所属团队 is about the submitter even though it starts
  // with 需求, and must not be read as a community through 所属团队.
  const SUBMITTER_PREFIXED = new RegExp(`(?:${SUBMITTER_RANKS[0].aliases.map(key).join("|")})`);
  for (const { aliases, exactOnly } of COMMUNITY_RANKS) {
    for (const exact of exactOnly ? [true] : [true, false]) {
      const index = headers.findIndex(
        (h, i) =>
          unmapped(i) &&
          !CONTACT_DETAIL.test(h) &&
          !PERSON_HEADER.test(h) &&
          !(exact === false && SUBMITTER_PREFIXED.test(h) && SUBMITTER_METADATA(h)) &&
          aliases.some((alias) => matches(alias, h, exact)),
      );
      if (index !== -1) return index;
    }
  }
  return -1;
}

/** The column that names the submitter, or -1. Saved mappings come first and are not considered here. */
function submitterColumn(headers: string[], unmapped: (index: number) => boolean): number {
  // Headers arrive already normalised (lower-cased, punctuation stripped).
  const matches = (alias: string, header: string, exact: boolean) =>
    exact ? key(alias) === header : header.includes(key(alias));
  for (const { aliases, exclude } of SUBMITTER_RANKS) {
    // Within a rank an exact header wins over one that merely contains the
    // alias. Ranks are consulted in order, so the rank decides precedence
    // and the sheet's column order never does.
    for (const exact of [true, false]) {
      const index = headers.findIndex(
        (h, i) =>
          unmapped(i) &&
          !SUBMITTER_METADATA(h) &&
          !CONTACT_DETAIL.test(h) &&
          !(exclude && exclude.test(h)) &&
          aliases.some((alias) => matches(alias, h, exact)),
      );
      if (index !== -1) return index;
    }
  }
  return -1;
}

/** Raw cell text → normalised value, for the fields with a fixed vocabulary. */
const VALUE_SYNONYMS = {
  impact: {
    team: ["本团队", "团队内", "单团队", "单个团队", "本部门"],
    multi_team: ["多团队", "多个团队", "跨团队", "多部门"],
    platform: ["全平台", "全部", "全公司", "所有团队", "平台级"],
  },
  urgency: {
    low: ["低", "不急", "low"],
    medium: ["中", "一般", "普通", "medium"],
    high: ["高", "high"],
    critical: ["紧急", "非常紧急", "特急", "critical", "urgent"],
  },
  type: {
    feature: ["新功能", "功能", "新需求", "feature"],
    improvement: ["体验优化", "优化", "改进", "improvement"],
    bug: ["缺陷修复", "缺陷", "bug", "修复"],
    compliance: ["合规与安全", "合规", "安全", "compliance", "security"],
  },
} satisfies Record<"impact" | "urgency" | "type", Record<string, string[]>>;

const VALUE_WORDS: Record<string, number> = {
  很低: 1,
  较低: 2,
  中等: 3,
  较高: 4,
  关键: 5,
  低: 2,
  中: 3,
  高: 4,
};

function key(s: string): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]/gu, "");
}

/** Exact team-name matching ignores case and Unicode width, but not punctuation. */
export function communityExactKey(name: string): string {
  return name.trim().normalize("NFKC").toLowerCase();
}

type NameResolution = {
  id: string | null;
  reason: "mapped" | "exact" | "fuzzy" | "missing" | "ambiguous";
};

export interface NamedOption {
  id: string;
  name: string;
  aliases?: string[];
}

function makeNameResolver(options: NamedOption[], sourceNames: Iterable<string> = []) {
  const ids = new Set(options.map((t) => t.id));
  const exact = new Map<string, Set<string>>();
  const fuzzy = new Map<string, Set<string>>();
  const add = (map: Map<string, Set<string>>, name: string, id: string) => {
    const set = map.get(name) ?? new Set<string>();
    set.add(id);
    map.set(name, set);
  };
  for (const t of options) {
    add(exact, communityExactKey(t.name), t.id);
    add(fuzzy, key(t.name), t.id);
    for (const alias of t.aliases ?? []) {
      add(exact, communityExactKey(alias), t.id);
      add(fuzzy, key(alias), t.id);
    }
  }
  // If two different source names fold to one key (C++ and C# both become
  // "c"), a single remaining team is not evidence that either belongs to it.
  const sourceKeys = new Map<string, Set<string>>();
  for (const raw of sourceNames) {
    const name = raw.trim();
    if (!name) continue;
    const folded = key(name);
    const keys = sourceKeys.get(folded) ?? new Set<string>();
    keys.add(communityExactKey(name));
    sourceKeys.set(folded, keys);
  }
  const fuzzyIsAmbiguous = (raw: string) => (sourceKeys.get(key(raw))?.size ?? 0) > 1;
  const byName = (raw: string): NameResolution => {
    const exactIds = exact.get(communityExactKey(raw));
    if (exactIds) {
      const [id] = exactIds;
      return exactIds.size === 1 ? { id, reason: "exact" } : { id: null, reason: "ambiguous" };
    }
    const folded = key(raw);
    // Punctuation-only values all fold to "", so they must never match each
    // other through the fuzzy path. An exact alias (e.g. "-") still resolves.
    if (folded === "") return { id: null, reason: "missing" };
    if (fuzzyIsAmbiguous(raw)) return { id: null, reason: "ambiguous" };
    const fuzzyIds = fuzzy.get(folded);
    if (fuzzyIds) {
      const [id] = fuzzyIds;
      return fuzzyIds.size === 1 ? { id, reason: "fuzzy" } : { id: null, reason: "ambiguous" };
    }
    return { id: null, reason: "missing" };
  };
  return (raw: string, mappedValue?: string): NameResolution => {
    if (mappedValue !== undefined) {
      if (ids.has(mappedValue)) return { id: mappedValue, reason: "mapped" };
      const resolved = byName(mappedValue);
      return resolved.id ? { id: resolved.id, reason: "mapped" } : { id: null, reason: "missing" };
    }
    return byName(raw);
  };
}

/**
 * Column index → field, best header match first. Each field is used once,
 * except external references, which may collect several columns.
 */
export function autoMapColumns(
  headers: string[],
  template?: Record<string, ImportField>,
): Record<number, ImportField> {
  const out: Record<number, ImportField> = {};
  const used = new Set<ImportField>();
  const templateByKey = new Map(Object.entries(template ?? {}).map(([h, f]) => [key(h), f]));
  headers.forEach((h, i) => {
    const fromTemplate = templateByKey.get(key(h));
    if (fromTemplate && (MULTI_COLUMN_FIELDS.has(fromTemplate) || !used.has(fromTemplate))) {
      out[i] = fromTemplate;
      if (!MULTI_COLUMN_FIELDS.has(fromTemplate)) used.add(fromTemplate);
    }
  });
  // Exact alias matches first, then "header contains alias".
  // Strip annotations such as 团队（必填） only for automatic matches.
  const keys = headers.map((h) => key(h).replace(/(?:必填|选填)$/, ""));
  for (const pass of ["exact", "contains"] as const) {
    keys.forEach((k, i) => {
      if (!k || out[i] !== undefined) return;
      for (const field of IMPORT_FIELDS) {
        if (!MULTI_COLUMN_FIELDS.has(field) && used.has(field)) continue;
        // Even a specific community alias can appear in a person column
        // such as 提出社区联系人.
        if (field === "team" && /负责人|联系人/.test(k)) continue;
        const hit = HEADER_SYNONYMS[field].some((alias) =>
          pass === "exact"
            ? key(alias) === k
            : !EXACT_ONLY_HEADERS.has(alias) && k.includes(key(alias)),
        );
        if (hit) {
          out[i] = field;
          if (!MULTI_COLUMN_FIELDS.has(field)) used.add(field);
          return;
        }
      }
    });
    // A fallback without a primary is just the title column of a file that
    // uses another naming convention. Promote it before weak "contains"
    // matches get a chance to take the primary title slot.
    if (pass === "exact" && !Object.values(out).includes("title")) {
      const fallback = Object.entries(out).find(([, field]) => field === "titleFallback");
      if (fallback) {
        out[Number(fallback[0])] = "title";
        used.delete("titleFallback");
        used.add("title");
      }
    }
  }
  // The submitter is chosen by rank, after every other field has been placed,
  // so a 提交人 column always beats a contact and a contact never beats a
  // responsible person. Saved mappings are left alone.
  if (!used.has("submitter")) {
    const column = submitterColumn(keys, (i) => out[i] === undefined);
    if (column !== -1) out[column] = "submitter";
  }
  // The community is chosen by rank after every other field has been placed,
  // so an explicit 提出社区 beats a legacy department whichever comes first.
  if (!used.has("team")) {
    const column = communityColumn(keys, (i) => out[i] === undefined);
    if (column !== -1) out[column] = "team";
  }
  return out;
}

// ---------------------------------------------------------------------------
// Cell normalisation

const EXCEL_EPOCH = Date.UTC(1899, 11, 30);

function iso(y: number, m: number, d: number): string | null {
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) {
    return null;
  }
  return date.toISOString().slice(0, 10);
}

/** "2027-02-28", "2027/2/28", "2027.2.28", "2027年2月28日", or an Excel serial → ISO date. */
export function parseDate(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  let m = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?(?:[ T].*)?$/.exec(s);
  if (m) return iso(Number(m[1]), Number(m[2]), Number(m[3]));
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const days = Math.floor(Number(s));
    if (days > 20_000 && days < 80_000) {
      return new Date(EXCEL_EPOCH + days * 86_400_000).toISOString().slice(0, 10);
    }
  }
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s); // US-style 2/28/2027
  if (m) return iso(Number(m[3]), Number(m[1]), Number(m[2]));
  return null;
}

export function parseValue(raw: string): number | null {
  const s = raw.trim();
  const n = /^([1-5])(\.0+)?\s*分?$/.exec(s);
  if (n) return Number(n[1]);
  return VALUE_WORDS[s] ?? null;
}

type Vocab = "impact" | "urgency" | "type";
type VocabValue = { impact: Impact; urgency: Urgency; type: RequirementType };
export type ValueMappingField = "team" | "status" | "impact" | "urgency" | "type" | "value";
const CANONICAL: Record<Vocab, readonly string[]> = {
  impact: IMPACTS,
  urgency: URGENCIES,
  type: REQUIREMENT_TYPES,
};

export function parseVocab<F extends Vocab>(field: F, raw: string): VocabValue[F] | null {
  const k = key(raw);
  if (!k) return null;
  if (CANONICAL[field].includes(raw.trim())) return raw.trim() as VocabValue[F];
  for (const [value, aliases] of Object.entries(VALUE_SYNONYMS[field])) {
    if (aliases.some((a) => key(a) === k)) return value as VocabValue[F];
  }
  return null;
}

// ---------------------------------------------------------------------------
// Rows

export interface ImportContext {
  /** Team used when the sheet has no team column (the team chosen on upload). */
  defaultCommunityId: string;
  teams: NamedOption[];
  /** Teams the importer may import for (liaisons: their own; admins: all). */
  allowedCommunityIds: ReadonlySet<string>;
  users: { id: string; name: string; login: string | null }[];
  existing: (Comparable & { id: string; code: string })[];
}

export interface ImportMappingInput {
  columns: Record<number, ImportField>;
  /** Per-field raw text → value chosen in the value-mapping step. */
  values: Partial<Record<ImportField, Record<string, string>>>;
}

export interface RowInput {
  rowNumber: number;
  cells: string[];
  /** Cell index → the hyperlink Excel attached to that cell. */
  links?: Record<number, string>;
  overrides?: Partial<Record<ImportField, string>>;
  resolution?: "import" | "skip" | "plus_one" | "merge";
  target?: string;
}

export interface ValidatedRow {
  rowNumber: number;
  values: {
    title: string;
    description: string;
    communityId: string | null;
    expectedDate: string | null;
    value: number;
    impact: Impact;
    urgency: Urgency;
    type: RequirementType;
    status: Status;
    sourceStatus: string | null;
    submitterId: string | null;
    submitterText: string | null;
    externalRefs: ExternalRef[];
  };
  errors: { field: ImportField; message: string }[];
  duplicate: { id: string; code: string; title: string; score: number } | null;
  fileDuplicateOf: number | null;
  resolution: RowInput["resolution"];
  target?: string;
  /** "error" blocks import, "duplicate" needs a decision, "skip" is excluded, "ok" imports. */
  outcome: "ok" | "error" | "duplicate" | "skip";
}

const DEFAULTS = { value: 3, impact: "team", urgency: "medium", type: "feature" } as const;

function cell(row: RowInput, mapping: ImportMappingInput, field: ImportField): string | null {
  if (row.overrides?.[field] !== undefined) return row.overrides[field]!;
  const entry = Object.entries(mapping.columns).find(([, f]) => f === field);
  if (!entry) return null;
  return (row.cells[Number(entry[0])] ?? "").trim();
}

export function communitySourceNames(rows: RowInput[], mapping: ImportMappingInput): string[] {
  return rows
    .map((row) => cell(row, mapping, "team"))
    .filter((name): name is string => Boolean(name));
}

/**
 * Drop stored team mappings the current names/aliases now resolve to the
 * same team the entry names; those restate what the table already says. An
 * entry that resolves to a different team is a manual choice and is kept:
 * the alias table must not quietly reroute it. So is one that stays
 * ambiguous. `sourceNames` must be the sheet's real team values: the
 * ambiguity guard (C++ vs C#) only exists with the full source set.
 *
 * Comparing with the stored team matters after an alias is deleted. The
 * value may then resolve uniquely to another team (A B against A_B once the
 * alias A-B is gone), but the admin mapped it elsewhere on purpose, and the
 * worksheet that made it ambiguous is no longer available to prove it.
 */
export function withoutResolvableCommunityMappings(
  values: ImportMappingInput["values"],
  teams: NamedOption[],
  sourceNames: Iterable<string>,
): ImportMappingInput["values"] {
  if (!values.team) return values;
  const resolve = makeNameResolver(teams, sourceNames);
  const team = Object.fromEntries(
    Object.entries(values.team).filter(
      ([raw, communityId]) => resolve(raw).id === null || resolve(raw).id !== communityId,
    ),
  );
  return { ...values, team };
}

/** True when a stored team value is spelled by this alias (exact or punctuation-folded). */
export function communityValueMatchesAlias(raw: string, alias: string): boolean {
  if (communityExactKey(raw) === communityExactKey(alias)) return true;
  // Punctuation-only values fold to "" and never match through folding.
  const folded = key(raw);
  return folded !== "" && folded === key(alias);
}

/**
 * The stored team mappings an alias change makes stale. A mapping goes only
 * when the change is what made its value resolvable: the raw value is spelled
 * like a changed alias, does not resolve to one team without the changed
 * aliases, and afterwards resolves to one team other than the stored one.
 *
 * Resolving a stored value alone cannot see the other spellings in the real
 * worksheet, so a value the sheet keeps ambiguous (QA-Test and QA Test fold
 * alike) may look unique against the table. A value that only resolves thanks
 * to a changed alias, or that resolves without them, is therefore kept: the
 * first was ambiguous for the sheet all along, the second never needed the
 * alias. So are ones that stay ambiguous or resolve to nothing afterwards.
 */
export function staleCommunityMappings(
  stored: Record<string, string>,
  teamsWithoutChanged: NamedOption[],
  teamsAfter: NamedOption[],
  changedAliases: string[],
): string[] {
  const resolveWithoutChanged = makeNameResolver(teamsWithoutChanged);
  const resolveAfter = makeNameResolver(teamsAfter);
  return Object.entries(stored)
    .filter(
      ([raw, communityId]) =>
        changedAliases.some((alias) => communityValueMatchesAlias(raw, alias)) &&
        resolveWithoutChanged(raw).id === null &&
        resolveAfter(raw).id !== null &&
        resolveAfter(raw).id !== communityId,
    )
    .map(([raw]) => raw);
}

function titleOf(row: RowInput, mapping: ImportMappingInput): string {
  return cell(row, mapping, "title") || cell(row, mapping, "titleFallback") || "";
}

function safeExternalUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "http:" || url.protocol === "https:" ? raw : null;
  } catch {
    return null;
  }
}

/** Applies a value-mapping choice ("部分" → multi_team) before parsing. */
function mapped(mapping: ImportMappingInput, field: ImportField, raw: string): string {
  return mapping.values[field]?.[raw] ?? raw;
}

export function validateRows(
  rows: RowInput[],
  mapping: ImportMappingInput,
  ctx: ImportContext,
  headers: string[] = [],
): ValidatedRow[] {
  const resolveTeam = makeNameResolver(ctx.teams, communitySourceNames(rows, mapping));

  const validated = rows.map((row): ValidatedRow => {
    const errors: ValidatedRow["errors"] = [];
    const err = (field: ImportField, message: string) => errors.push({ field, message });

    const title = titleOf(row, mapping);
    if (!title) err("title", "必填字段「标题」为空");
    else if (title.length > 60) err("title", "标题超过 60 字");

    const teamRaw = cell(row, mapping, "team");
    let communityId: string | null = ctx.defaultCommunityId;
    if (teamRaw !== null && teamRaw !== "") {
      const resolved = resolveTeam(teamRaw, mapping.values.team?.[teamRaw]);
      communityId = resolved.id;
      if (!communityId) {
        err(
          "team",
          resolved.reason === "ambiguous"
            ? `社区「${teamRaw}」无法唯一匹配，请做值映射`
            : `社区「${teamRaw}」无法识别`,
        );
      }
    }
    if (communityId && !ctx.allowedCommunityIds.has(communityId))
      err("team", "你无权为该社区导入需求");

    const dateRaw = cell(row, mapping, "expectedDate") ?? "";
    const expectedDate = dateRaw ? parseDate(dateRaw) : null;
    if (dateRaw && !expectedDate)
      err("expectedDate", `期望交付日期「${dateRaw}」无法识别，请填写具体日期`);

    const valueRaw = cell(row, mapping, "value");
    const value = valueRaw ? parseValue(mapped(mapping, "value", valueRaw)) : DEFAULTS.value;
    if (value === null) err("value", `业务价值「${valueRaw}」应为 1–5`);

    const vocab = <F extends Vocab>(field: F): VocabValue[F] => {
      const raw = cell(row, mapping, field);
      if (!raw) return DEFAULTS[field] as VocabValue[F];
      const v = parseVocab(field, mapped(mapping, field, raw));
      if (!v) {
        err(field, `${IMPORT_FIELD_LABEL[field]}「${raw}」无法映射`);
        return DEFAULTS[field] as VocabValue[F];
      }
      return v;
    };
    const impact = vocab("impact");
    const urgency = vocab("urgency");
    const type = vocab("type");

    const rawStatus = cell(row, mapping, "status");
    let status: Status = "submitted";
    if (rawStatus) {
      const picked = mapping.values.status?.[rawStatus];
      if (!picked || !IMPORT_TARGET_STATUS_SET.has(picked)) {
        err("status", `状态「${rawStatus}」无法映射`);
      } else {
        status = picked as Status;
      }
    }

    const externalRefs: ExternalRef[] = [];
    for (const [index, field] of Object.entries(mapping.columns)) {
      if (field !== "externalRefs") continue;
      const column = Number(index);
      const value = (row.cells[column] ?? "").trim();
      if (!value) continue;
      const link = row.links?.[column] ?? null;
      externalRefs.push({
        label: headers[column]?.trim() || IMPORT_FIELD_LABEL.externalRefs,
        value,
        url: safeExternalUrl(link || (/^https?:\/\//.test(value) ? value : null)),
      });
    }

    const submitterText = cell(row, mapping, "submitter") || null;
    const submitter = submitterText
      ? ctx.users.find(
          (u) =>
            key(u.name) === key(submitterText) || (u.login && key(u.login) === key(submitterText)),
        )
      : undefined;

    const description = cell(row, mapping, "description") ?? "";
    let duplicate: ValidatedRow["duplicate"] = null;
    if (title) {
      let best: ValidatedRow["duplicate"] = null;
      for (const e of ctx.existing) {
        const score = similarity({ title, description }, e);
        if (score >= IMPORT_DUPLICATE_THRESHOLD && (!best || score > best.score)) {
          best = { id: e.id, code: e.code, title: e.title, score: Math.round(score * 100) };
        }
      }
      duplicate = best;
    }

    return {
      rowNumber: row.rowNumber,
      values: {
        title,
        description,
        communityId,
        expectedDate,
        value: value ?? DEFAULTS.value,
        impact,
        urgency,
        type,
        status,
        sourceStatus: rawStatus,
        submitterId: submitter?.id ?? null,
        submitterText,
        externalRefs,
      },
      errors,
      duplicate,
      fileDuplicateOf: null,
      resolution: row.resolution,
      target: row.target,
      outcome: "ok",
    };
  });

  // Duplicates within the file: a later row matching an earlier one.
  for (let i = 0; i < validated.length; i++) {
    const a = validated[i];
    if (!a.values.title) continue;
    for (let j = 0; j < i; j++) {
      const b = validated[j];
      if (!b.values.title) continue;
      if (similarity({ title: a.values.title }, { title: b.values.title }) >= 0.8) {
        a.fileDuplicateOf = b.rowNumber;
        break;
      }
    }
  }

  for (const v of validated) {
    if (v.resolution === "skip" || v.resolution === "merge") v.outcome = "skip";
    else if (v.resolution === "plus_one") v.outcome = v.duplicate ? "skip" : "error";
    else if (v.errors.length > 0) v.outcome = "error";
    else if ((v.duplicate || v.fileDuplicateOf) && v.resolution !== "import")
      v.outcome = "duplicate";
    else v.outcome = "ok";
  }
  // A merged row's content lands only in an imported twin. If its twin won't
  // be imported, or it no longer has one (a remapped column changed the
  // titles), it needs a decision again. Twins come earlier in the file, so
  // one pass also catches a merge into a row that was itself merged away.
  const byNumber = new Map(validated.map((v) => [v.rowNumber, v]));
  for (const v of validated) {
    if (v.resolution !== "merge") continue;
    const twin = v.fileDuplicateOf ? byNumber.get(v.fileDuplicateOf) : undefined;
    if (twin?.outcome !== "ok") v.outcome = "duplicate";
  }
  return validated;
}

/**
 * Rows resolved as merges whose content would be lost, as `[row, twin]`
 * pairs; the twin is null when the row no longer duplicates any row.
 */
export function orphanedMerges(validated: ValidatedRow[]): [number, number | null][] {
  return validated
    .filter((v) => v.resolution === "merge" && v.outcome === "duplicate")
    .map((v) => [v.rowNumber, v.fileDuplicateOf]);
}

/** Distinct raw values in a mapped column that can't be recognised (the value-mapping step). */
export function unrecognisedValues(
  rows: RowInput[],
  mapping: ImportMappingInput,
  ctx: Pick<ImportContext, "teams">,
): Partial<Record<ValueMappingField, string[]>> {
  const out: Partial<Record<ValueMappingField, string[]>> = {};
  const sourceCommunityNames = rows
    .map((row) => cell({ ...row, overrides: undefined }, mapping, "team"))
    .filter((name): name is string => Boolean(name));
  const resolveTeam = makeNameResolver(ctx.teams, sourceCommunityNames);
  const fields = ["team", "impact", "urgency", "type", "value", "status"] as const;
  for (const field of fields) {
    const values = new Set<string>();
    for (const row of rows) {
      const raw = cell({ ...row, overrides: undefined }, mapping, field);
      if (!raw) continue;
      if (field === "status") {
        const target = mapping.values.status?.[raw];
        if (!target || !IMPORT_TARGET_STATUS_SET.has(target)) values.add(raw);
        continue;
      }
      const v = mapped(mapping, field, raw);
      const ok =
        field === "team"
          ? resolveTeam(raw, mapping.values.team?.[raw]).id !== null
          : field === "value"
            ? parseValue(v) !== null
            : parseVocab(field, v) !== null;
      if (!ok) values.add(raw);
    }
    if (values.size) out[field] = [...values];
  }
  return out;
}

export interface ValueMappingRow {
  field: ValueMappingField;
  raw: string;
  value: string;
}

/**
 * Both the unresolved values and the choices already saved, so re-saving the
 * wizard never drops a mapping the form no longer shows as unresolved.
 */
export function valueMappingRows(
  rows: RowInput[],
  mapping: ImportMappingInput,
  ctx: Pick<ImportContext, "teams">,
): ValueMappingRow[] {
  const out: ValueMappingRow[] = [];
  const seen = new Set<string>();
  const fields = new Set<ValueMappingField>([
    "team",
    "status",
    "impact",
    "urgency",
    "type",
    "value",
  ]);
  const add = (field: ValueMappingField, raw: string) => {
    const key = `${field}\u0000${raw}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      field,
      raw,
      value: mapping.values[field]?.[raw] ?? "",
    });
  };
  for (const [field, values] of Object.entries(unrecognisedValues(rows, mapping, ctx))) {
    for (const raw of values ?? []) add(field as ValueMappingField, raw);
  }
  for (const [field, values] of Object.entries(mapping.values)) {
    if (!fields.has(field as ValueMappingField)) continue;
    for (const raw of Object.keys(values ?? {})) add(field as ValueMappingField, raw);
  }
  return out;
}
