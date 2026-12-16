/**
 * Excel import rules: recognise columns, normalise messy cell values
 * (dates like "2027/2/28" or Excel serials, "多团队" vs "多个团队"), and
 * validate each row, including duplicates against existing requirements and
 * within the file. Pure, so the whole wizard's behaviour is unit-testable.
 */
import {
  IMPACTS,
  REQUIREMENT_TYPES,
  URGENCIES,
  type Impact,
  type RequirementType,
  type Urgency,
} from "./model";
import { IMPORT_DUPLICATE_THRESHOLD, similarity, type Comparable } from "./similarity";

export const IMPORT_FIELDS = [
  "title",
  "description",
  "team",
  "expectedDate",
  "value",
  "impact",
  "urgency",
  "type",
  "submitter",
] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];

export const IMPORT_FIELD_LABEL: Record<ImportField, string> = {
  title: "标题",
  description: "描述",
  team: "团队",
  expectedDate: "期望交付日期",
  value: "业务价值",
  impact: "影响范围",
  urgency: "紧急程度",
  type: "需求类型",
  submitter: "提交人",
};

export const REQUIRED_FIELDS: readonly ImportField[] = ["title", "expectedDate"];

/** Header aliases, matched after removing spaces/punctuation and lower-casing. */
const HEADER_SYNONYMS: Record<ImportField, string[]> = {
  title: ["需求标题", "需求名称", "标题", "名称", "需求", "title", "summary"],
  description: ["需求描述", "详细说明", "描述", "说明", "详情", "背景", "description"],
  team: ["提出团队", "提出部门", "所属团队", "团队", "部门", "team"],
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
  submitter: ["提交人", "负责人", "提出人", "联系人", "submitter"],
};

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

/** Column index → field, best header match first; each field is used once. */
export function autoMapColumns(
  headers: string[],
  template?: Record<string, ImportField>,
): Record<number, ImportField> {
  const out: Record<number, ImportField> = {};
  const used = new Set<ImportField>();
  const templateByKey = new Map(Object.entries(template ?? {}).map(([h, f]) => [key(h), f]));
  headers.forEach((h, i) => {
    const fromTemplate = templateByKey.get(key(h));
    if (fromTemplate && !used.has(fromTemplate)) {
      out[i] = fromTemplate;
      used.add(fromTemplate);
    }
  });
  // Exact alias matches first, then "header contains alias".
  for (const pass of ["exact", "contains"] as const) {
    headers.forEach((h, i) => {
      if (out[i] !== undefined) return;
      const k = key(h);
      if (!k) return;
      for (const field of IMPORT_FIELDS) {
        if (used.has(field)) continue;
        const hit = HEADER_SYNONYMS[field].some((alias) =>
          pass === "exact" ? key(alias) === k : k.includes(key(alias)),
        );
        if (hit) {
          out[i] = field;
          used.add(field);
          return;
        }
      }
    });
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
  defaultTeamId: string;
  teams: { id: string; name: string }[];
  /** Teams the importer may import for (liaisons: their own; admins: all). */
  allowedTeamIds: ReadonlySet<string>;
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
  overrides?: Partial<Record<ImportField, string>>;
  resolution?: "import" | "skip" | "plus_one" | "merge";
  target?: string;
}

export interface ValidatedRow {
  rowNumber: number;
  values: {
    title: string;
    description: string;
    teamId: string | null;
    expectedDate: string | null;
    value: number;
    impact: Impact;
    urgency: Urgency;
    type: RequirementType;
    submitterId: string | null;
    submitterText: string | null;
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

/** Applies a value-mapping choice ("部分" → multi_team) before parsing. */
function mapped(mapping: ImportMappingInput, field: ImportField, raw: string): string {
  return mapping.values[field]?.[raw] ?? raw;
}

export function validateRows(
  rows: RowInput[],
  mapping: ImportMappingInput,
  ctx: ImportContext,
): ValidatedRow[] {
  const teamByName = new Map(ctx.teams.map((t) => [key(t.name), t.id]));
  const teamIds = new Set(ctx.teams.map((t) => t.id));

  const validated = rows.map((row): ValidatedRow => {
    const errors: ValidatedRow["errors"] = [];
    const err = (field: ImportField, message: string) => errors.push({ field, message });

    const title = cell(row, mapping, "title") ?? "";
    if (!title) err("title", "必填字段「标题」为空");
    else if (title.length > 60) err("title", "标题超过 60 字");

    const teamRaw = cell(row, mapping, "team");
    let teamId: string | null = ctx.defaultTeamId;
    if (teamRaw !== null && teamRaw !== "") {
      const v = mapped(mapping, "team", teamRaw);
      teamId = teamIds.has(v) ? v : (teamByName.get(key(v)) ?? null);
      if (!teamId) err("team", `团队「${teamRaw}」无法识别`);
    }
    if (teamId && !ctx.allowedTeamIds.has(teamId)) err("team", "你无权为该团队导入需求");

    const dateRaw = cell(row, mapping, "expectedDate") ?? "";
    const expectedDate = parseDate(dateRaw);
    if (!dateRaw) err("expectedDate", "必填字段「期望交付日期」为空");
    else if (!expectedDate)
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
        teamId,
        expectedDate,
        value: value ?? DEFAULTS.value,
        impact,
        urgency,
        type,
        submitterId: submitter?.id ?? null,
        submitterText,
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
): Partial<Record<"team" | Vocab | "value", string[]>> {
  const out: Partial<Record<"team" | Vocab | "value", string[]>> = {};
  const teamNames = new Set(ctx.teams.map((t) => key(t.name)));
  const teamIds = new Set(ctx.teams.map((t) => t.id));
  const fields = ["team", "impact", "urgency", "type", "value"] as const;
  for (const field of fields) {
    const values = new Set<string>();
    for (const row of rows) {
      const raw = cell({ ...row, overrides: undefined }, mapping, field);
      if (!raw) continue;
      const v = mapped(mapping, field, raw);
      const ok =
        field === "team"
          ? teamIds.has(v) || teamNames.has(key(v))
          : field === "value"
            ? parseValue(v) !== null
            : parseVocab(field, v) !== null;
      if (!ok) values.add(raw);
    }
    if (values.size) out[field] = [...values];
  }
  return out;
}
