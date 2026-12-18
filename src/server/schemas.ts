import { z } from "zod";
import { IMPACTS, MODULES, REQUIREMENT_TYPES, URGENCIES, type Urgency } from "@/domain/model";

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "请填写有效日期")
  .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), "请填写有效日期");

/** An optional date: an empty form field means "not set", not "invalid". */
const optionalIsoDate = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  isoDate.optional(),
);

const optionalId = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().min(1, "请选择有效的产品线").optional(),
);

const URGENT: readonly Urgency[] = ["high", "critical"];

export const requirementInputSchema = z
  .object({
    title: z.string().trim().min(4, "标题至少 4 个字").max(60, "标题不能超过 60 字"),
    teamId: z.string().min(1, "请选择所属团队"),
    productLineId: optionalId,
    type: z.enum(REQUIREMENT_TYPES, { error: "请选择需求类型" }),
    modules: z.array(z.enum(MODULES)).default([]),
    expectedDate: optionalIsoDate,
    descriptionMd: z.string().trim().max(20_000, "描述过长").default(""),
    value: z.coerce.number().int().min(1, "请选择业务价值").max(5),
    impact: z.enum(IMPACTS, { error: "请选择影响范围" }),
    urgency: z.enum(URGENCIES, { error: "请选择紧急程度" }),
    urgencyReason: z.string().trim().max(500).optional(),
    watcherIds: z.array(z.string()).max(20).default([]),
  })
  .superRefine((v, ctx) => {
    if (URGENT.includes(v.urgency) && !v.urgencyReason) {
      ctx.addIssue({
        code: "custom",
        path: ["urgencyReason"],
        message: "选择「高 / 紧急」时需说明原因",
      });
    }
  });

export type RequirementInput = z.infer<typeof requirementInputSchema>;

/** Field errors keyed by field name, the shape forms render inline. */
export type FieldErrors = Partial<Record<string, string>>;

export function fieldErrors(error: z.ZodError): FieldErrors {
  const out: FieldErrors = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "form");
    out[key] ??= issue.message;
  }
  return out;
}

/** Reads a requirement form (FormData) into the shape the schema expects. */
export function requirementFormToObject(form: FormData) {
  return {
    title: form.get("title"),
    teamId: form.get("teamId"),
    productLineId: form.get("productLineId"),
    type: form.get("type") || undefined,
    modules: form.getAll("modules"),
    expectedDate: form.get("expectedDate"),
    descriptionMd: form.get("descriptionMd") ?? "",
    value: form.get("value") || undefined,
    impact: form.get("impact") || undefined,
    urgency: form.get("urgency") || undefined,
    urgencyReason: (form.get("urgencyReason") as string | null) || undefined,
    watcherIds: form.getAll("watcherIds"),
  };
}

/** Typed-in requirement form fields, kept as strings so a failed form can be re-rendered. */
export interface SubmittedRequirementForm {
  title: string;
  teamId: string;
  productLineId: string;
  type: string;
  modules: string[];
  expectedDate: string;
  descriptionMd: string;
  value: string;
  impact: string;
  urgency: string;
  urgencyReason: string;
  watcherIds: string[];
  onBehalfOf: string;
}

/** Reads the raw form values, including invalid ones, so a failed submit can be restored. */
export function submittedRequirementForm(form: FormData): SubmittedRequirementForm {
  const string = (key: string) => {
    const value = form.get(key);
    return typeof value === "string" ? value : "";
  };
  return {
    title: string("title"),
    teamId: string("teamId"),
    productLineId: string("productLineId"),
    type: string("type"),
    modules: form.getAll("modules").map(String),
    expectedDate: string("expectedDate"),
    descriptionMd: string("descriptionMd"),
    value: string("value"),
    impact: string("impact"),
    urgency: string("urgency"),
    urgencyReason: string("urgencyReason"),
    watcherIds: form.getAll("watcherIds").map(String),
    onBehalfOf: string("onBehalfOf"),
  };
}
