"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, useTransition } from "react";
import { PriorityBadge, StatusChip } from "@/components/curia/status-chip";
import { useFormAction } from "@/components/curia/use-form-action";
import { Button } from "@/components/ui/button";
import {
  IMPACT_LABEL,
  IMPACTS,
  MODULE_LABEL,
  MODULES,
  REQUIREMENT_TYPE_LABEL,
  REQUIREMENT_TYPES,
  URGENCIES,
  URGENCY_LABEL,
  VALUE_LABEL,
  type Impact,
  type PlatformModule,
  type RequirementType,
  type Status,
  type Urgency,
} from "@/domain/model";
import { IMPACT_SCORE, suggestPriority, URGENCY_SCORE } from "@/domain/priority";
import { cn } from "@/lib/utils";
import { plusOneFromSuggestion, saveRequirement, suggestSimilar, type FormState } from "./actions";

export interface RequirementFormValues {
  id?: string;
  code?: string;
  status?: Status;
  title: string;
  teamId: string;
  productLineId: string;
  type: RequirementType | "";
  modules: PlatformModule[];
  expectedDate: string;
  descriptionMd: string;
  value: number | null;
  impact: Impact | "";
  urgency: Urgency | "";
  urgencyReason: string;
  watcherIds: string[];
  /** Who the requirement is really from, when a RAT member or admin files it for them. */
  onBehalfOf?: string;
}

const TEMPLATE = "【背景】\n\n【期望】\n\n【验收标准】\n1. \n";

const inputCls =
  "h-10 w-full rounded-lg border border-input bg-card px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring aria-[invalid=true]:border-destructive";

/** Restores a failed pre-hydration submit from the values the action echoed back. */
function restoreValues(
  initial: RequirementFormValues,
  values: FormState["values"],
): RequirementFormValues {
  if (!values) return initial;
  const value = Number(values.value);
  return {
    ...initial,
    title: values.title,
    teamId: values.teamId,
    productLineId: values.productLineId,
    type: REQUIREMENT_TYPES.find((t) => t === values.type) ?? "",
    modules: values.modules.filter((m): m is PlatformModule =>
      (MODULES as readonly string[]).includes(m),
    ),
    expectedDate: values.expectedDate,
    descriptionMd: values.descriptionMd,
    value: Number.isInteger(value) && value >= 1 && value <= 5 ? value : null,
    impact: IMPACTS.find((i) => i === values.impact) ?? "",
    urgency: URGENCIES.find((u) => u === values.urgency) ?? "",
    urgencyReason: values.urgencyReason,
    watcherIds: values.watcherIds,
    onBehalfOf: values.onBehalfOf,
  };
}

function Field({
  label,
  hint,
  error,
  required,
  htmlFor,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  required?: boolean;
  htmlFor?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-sm font-medium">
        {label}
        {required && <span className="text-destructive"> *</span>}
        {hint && <span className="ml-2 font-normal text-muted-foreground">{hint}</span>}
      </label>
      {children}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

/** Pill-style radio/checkbox options, as in the design. */
function Pill({
  name,
  value,
  type = "radio",
  checked,
  onChange,
  children,
}: {
  name: string;
  value: string;
  type?: "radio" | "checkbox";
  checked: boolean;
  onChange: () => void;
  children: React.ReactNode;
}) {
  return (
    <label
      className={cn(
        "inline-flex h-9 cursor-pointer items-center rounded-lg border border-input bg-card px-3 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
        checked && "border-[#AAB5F0] bg-filter-active font-medium text-primary",
      )}
    >
      <input
        type={type}
        name={name}
        value={value}
        checked={checked}
        onChange={onChange}
        className="sr-only"
      />
      {children}
    </label>
  );
}

function Section({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-5 rounded-xl border bg-card p-6">
      <h2 className="text-base font-semibold">
        {title}
        {hint && <span className="ml-2 text-xs font-normal text-muted-foreground">{hint}</span>}
      </h2>
      {children}
    </section>
  );
}

interface Suggestion {
  id: string;
  code: string;
  title: string;
  status: Status;
  plusOneCount: number;
  score: number;
}

export function RequirementForm({
  initial,
  teams,
  productLines,
  users,
  liaisonNames,
  privileged = false,
  liaisonTeamIds = [],
}: {
  initial: RequirementFormValues;
  teams: { id: string; name: string }[];
  productLines: { id: string; name: string }[];
  users: { id: string; name: string }[];
  liaisonNames: Record<string, string[]>;
  /** RAT members and admins file for any team and skip liaison confirmation. */
  privileged?: boolean;
  /** Teams the user is a liaison for: submitting for them counts as confirming. */
  liaisonTeamIds?: string[];
}) {
  const { state, pending, onSubmit, formAction } = useFormAction<FormState>(saveRequirement, {
    ok: true,
  });
  const [v, setV] = useState<RequirementFormValues>(() => restoreValues(initial, state.values));
  const set = <K extends keyof RequirementFormValues>(k: K, val: RequirementFormValues[K]) =>
    setV((prev) => ({ ...prev, [k]: val }));
  const errors = state.errors ?? {};
  const isEdit = Boolean(v.id);
  const canSubmit = !isEdit || v.status === "draft";

  const score = useMemo(
    () =>
      v.value && v.impact && v.urgency
        ? suggestPriority({ value: v.value, impact: v.impact, urgency: v.urgency })
        : null,
    [v.value, v.impact, v.urgency],
  );

  // Debounced duplicate suggestions while the title/description are typed.
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [plusOned, setPlusOned] = useState<Set<string>>(new Set());
  const [, startTransition] = useTransition();
  useEffect(() => {
    if (isEdit) return;
    const handle = setTimeout(() => {
      startTransition(async () => {
        setSuggestions(await suggestSimilar(v.title, v.descriptionMd));
      });
    }, 400);
    return () => clearTimeout(handle);
  }, [v.title, v.descriptionMd, isEdit]);

  const liaisons = liaisonNames[v.teamId] ?? [];
  const skipsConfirmation = privileged || liaisonTeamIds.includes(v.teamId);

  return (
    <form
      action={formAction}
      onSubmit={onSubmit}
      className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]"
      noValidate
    >
      {v.id && <input type="hidden" name="id" value={v.id} />}
      {v.code && <input type="hidden" name="code" value={v.code} />}

      <div className="flex min-w-0 flex-col gap-4">
        {state.message && !state.ok && (
          <p role="alert" className="rounded-lg bg-red-50 px-4 py-2.5 text-sm text-red-800">
            {state.message}
          </p>
        )}

        <Section title="基本信息">
          <Field
            label="需求标题"
            hint="一句话说清要解决的问题，30 字以内"
            required
            htmlFor="title"
            error={errors.title}
          >
            <input
              id="title"
              name="title"
              value={v.title}
              onChange={(e) => set("title", e.target.value)}
              maxLength={60}
              aria-invalid={Boolean(errors.title)}
              className={inputCls}
              placeholder="例如：MR 支持多人会签审批"
            />
          </Field>
          <div className="grid gap-5 sm:grid-cols-3">
            <Field label="所属团队" required htmlFor="teamId" error={errors.teamId}>
              <select
                id="teamId"
                name="teamId"
                value={v.teamId}
                onChange={(e) => set("teamId", e.target.value)}
                aria-invalid={Boolean(errors.teamId)}
                className={inputCls}
              >
                <option value="">请选择</option>
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="产品线" hint="可选" htmlFor="productLineId" error={errors.productLineId}>
              <select
                id="productLineId"
                name="productLineId"
                value={v.productLineId}
                onChange={(e) => set("productLineId", e.target.value)}
                aria-invalid={Boolean(errors.productLineId)}
                className={inputCls}
              >
                <option value="">未指定</option>
                {productLines.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field
              label="期望交付日期"
              hint="可选；没有明确日期可以留空"
              htmlFor="expectedDate"
              error={errors.expectedDate}
            >
              <input
                id="expectedDate"
                type="date"
                name="expectedDate"
                value={v.expectedDate}
                onChange={(e) => set("expectedDate", e.target.value)}
                aria-invalid={Boolean(errors.expectedDate)}
                className={inputCls}
              />
            </Field>
          </div>
          {privileged && !isEdit && (
            <Field
              label="代谁提交"
              hint="选填，需求实际提出人的姓名，会显示在需求详情中"
              htmlFor="onBehalfOf"
            >
              <input
                id="onBehalfOf"
                name="onBehalfOf"
                value={v.onBehalfOf ?? ""}
                onChange={(e) => set("onBehalfOf", e.target.value)}
                maxLength={60}
                className={inputCls}
                placeholder="例如：支付中台 王磊"
              />
            </Field>
          )}
          <Field label="需求类型" required error={errors.type}>
            <div role="radiogroup" aria-label="需求类型" className="flex flex-wrap gap-2">
              {REQUIREMENT_TYPES.map((t) => (
                <Pill
                  key={t}
                  name="type"
                  value={t}
                  checked={v.type === t}
                  onChange={() => set("type", t)}
                >
                  {REQUIREMENT_TYPE_LABEL[t]}
                </Pill>
              ))}
            </div>
          </Field>
          <Field label="涉及平台模块">
            <div className="flex flex-wrap gap-2">
              {MODULES.map((m) => (
                <Pill
                  key={m}
                  type="checkbox"
                  name="modules"
                  value={m}
                  checked={v.modules.includes(m)}
                  onChange={() =>
                    set(
                      "modules",
                      v.modules.includes(m) ? v.modules.filter((x) => x !== m) : [...v.modules, m],
                    )
                  }
                >
                  {MODULE_LABEL[m]}
                </Pill>
              ))}
            </div>
          </Field>
          <Field
            label="需求描述"
            hint="建议按「背景 / 期望 / 验收标准」填写，支持 Markdown"
            htmlFor="descriptionMd"
            error={errors.descriptionMd}
          >
            <textarea
              id="descriptionMd"
              name="descriptionMd"
              value={v.descriptionMd}
              onChange={(e) => set("descriptionMd", e.target.value)}
              rows={10}
              className="w-full rounded-lg border border-input bg-card p-3 text-sm leading-6 outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            {!v.descriptionMd.trim() && (
              <button
                type="button"
                onClick={() => set("descriptionMd", TEMPLATE)}
                className="self-start text-xs text-primary hover:underline"
              >
                插入模板
              </button>
            )}
          </Field>
        </Section>

        <Section title="价值与紧急度评估" hint="用于计算建议优先级，最终由 RAT 决定">
          <Field label="业务价值" required error={errors.value}>
            <div role="radiogroup" aria-label="业务价值" className="flex flex-wrap gap-2">
              {[1, 2, 3, 4, 5].map((n) => (
                <Pill
                  key={n}
                  name="value"
                  value={String(n)}
                  checked={v.value === n}
                  onChange={() => set("value", n)}
                >
                  <span className="num mr-1 font-semibold">{n}</span>
                  {VALUE_LABEL[n]}
                </Pill>
              ))}
            </div>
          </Field>
          <Field label="影响范围" required error={errors.impact}>
            <div role="radiogroup" aria-label="影响范围" className="flex flex-wrap gap-2">
              {IMPACTS.map((i) => (
                <Pill
                  key={i}
                  name="impact"
                  value={i}
                  checked={v.impact === i}
                  onChange={() => set("impact", i)}
                >
                  {IMPACT_LABEL[i]}
                </Pill>
              ))}
            </div>
          </Field>
          <Field label="紧急程度" required error={errors.urgency}>
            <div role="radiogroup" aria-label="紧急程度" className="flex flex-wrap gap-2">
              {URGENCIES.map((u) => (
                <Pill
                  key={u}
                  name="urgency"
                  value={u}
                  checked={v.urgency === u}
                  onChange={() => set("urgency", u)}
                >
                  {URGENCY_LABEL[u]}
                </Pill>
              ))}
            </div>
          </Field>
          {(v.urgency === "high" || v.urgency === "critical") && (
            <Field label="紧急原因" required htmlFor="urgencyReason" error={errors.urgencyReason}>
              <input
                id="urgencyReason"
                name="urgencyReason"
                value={v.urgencyReason}
                onChange={(e) => set("urgencyReason", e.target.value)}
                aria-invalid={Boolean(errors.urgencyReason)}
                className={inputCls}
                placeholder="例如：季度合规审计将检查此项"
              />
            </Field>
          )}
        </Section>

        <Section title="关注人">
          <Field
            label="关注人"
            hint="状态变化时会通知关注人；按住 ⌘/Ctrl 多选"
            htmlFor="watcherIds"
          >
            <select
              id="watcherIds"
              name="watcherIds"
              multiple
              value={v.watcherIds}
              onChange={(e) =>
                set(
                  "watcherIds",
                  Array.from(e.target.selectedOptions, (o) => o.value),
                )
              }
              className="h-32 w-full rounded-lg border border-input bg-card p-2 text-sm"
            >
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </Field>
          <p className="text-xs text-muted-foreground">提交后可在需求详情页上传附件。</p>
        </Section>

        <div className="flex flex-wrap items-center justify-end gap-3">
          {canSubmit && skipsConfirmation ? (
            <p className="mr-auto text-sm text-muted-foreground">
              提交后无需接口人确认，直接进入 RAT 待评审池
            </p>
          ) : (
            liaisons.length > 0 &&
            canSubmit && (
              <p className="mr-auto text-sm text-muted-foreground">
                提交后将通知 <b className="font-medium text-foreground">{liaisons.join("、")}</b>
                （团队接口人）确认
              </p>
            )
          )}
          {isEdit ? (
            <>
              <Button asChild variant="outline" className="h-10">
                <Link href={`/requirements/${v.code}`}>取消</Link>
              </Button>
              <Button type="submit" name="intent" value="save" disabled={pending} className="h-10">
                保存修改
              </Button>
            </>
          ) : (
            <>
              <Button
                type="submit"
                name="intent"
                value="draft"
                variant="outline"
                disabled={pending}
                className="h-10"
              >
                保存草稿
              </Button>
              <Button
                type="submit"
                name="intent"
                value="submit"
                disabled={pending}
                className="h-10"
              >
                提交需求
              </Button>
            </>
          )}
        </div>
      </div>

      <aside className="flex flex-col gap-4">
        <section className="rounded-xl border bg-card p-5" aria-live="polite">
          <h2 className="mb-3 text-sm font-semibold">建议优先级</h2>
          {score ? (
            <>
              <div className="flex items-center gap-3">
                <PriorityBadge priority={score.priority} className="h-8 min-w-12 text-base" />
                <div>
                  <span className="num text-2xl font-bold">{score.score}</span>
                  <span className="text-sm text-muted-foreground"> / 5</span>
                </div>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">价值 40% · 影响 35% · 紧急 25%</p>
              <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
                <dt className="text-muted-foreground">业务价值</dt>
                <dd className="num">{v.value}</dd>
                <dt className="text-muted-foreground">影响范围</dt>
                <dd className="num">{v.impact ? IMPACT_SCORE[v.impact] : "—"}</dd>
                <dt className="text-muted-foreground">紧急程度</dt>
                <dd className="num">{v.urgency ? URGENCY_SCORE[v.urgency] : "—"}</dd>
              </dl>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">填写价值、影响与紧急程度后自动计算。</p>
          )}
        </section>

        {!isEdit && (
          <section className="rounded-xl border bg-card p-5">
            <h2 className="text-sm font-semibold">可能重复的需求</h2>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              若已有需求覆盖你的诉求，为它 +1 比重复提交更容易被优先排期。
            </p>
            {suggestions.length === 0 ? (
              <p className="mt-3 text-sm text-muted-foreground">暂未发现相似需求。</p>
            ) : (
              <ul className="mt-3 flex flex-col gap-3">
                {suggestions.map((s) => (
                  <li key={s.id} className="rounded-lg border p-3">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="num text-muted-foreground">{s.code}</span>
                      <StatusChip status={s.status} />
                      <span className="ml-auto text-muted-foreground">相似 {s.score}%</span>
                    </div>
                    <p className="mt-1.5 text-sm font-medium">{s.title}</p>
                    <div className="mt-2 flex gap-3 text-xs">
                      <Link
                        href={`/requirements/${s.code}`}
                        target="_blank"
                        className="text-primary"
                      >
                        查看
                      </Link>
                      <button
                        type="button"
                        disabled={plusOned.has(s.id)}
                        onClick={async () => {
                          await plusOneFromSuggestion(s.id);
                          setPlusOned((prev) => new Set(prev).add(s.id));
                        }}
                        className="text-primary hover:underline disabled:text-muted-foreground disabled:no-underline"
                      >
                        {plusOned.has(s.id) ? "已 +1" : `+1 此需求（${s.plusOneCount}）`}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        <section className="rounded-xl border bg-card p-5">
          <h2 className="mb-3 text-sm font-semibold">之后会发生什么</h2>
          <ol className="flex flex-col gap-3 text-sm">
            {[
              skipsConfirmation
                ? [
                    "跳过接口人确认",
                    privileged
                      ? "你是 RAT 成员或管理员，提交即进入待评审"
                      : "你是该团队接口人，提交即视为确认",
                  ]
                : ["团队接口人确认", "通常 1 个工作日内，可能退回补充"],
              ["RAT 例会评审", "决议附理由，对你可见"],
              ["排期到版本", "晚于期望日期时会通知你"],
              ["同步为 AtomGit Issue", "开发进度自动回写到 Curia"],
            ].map(([title, sub], i) => (
              <li key={title} className="flex gap-3">
                <span className="num flex size-6 flex-none items-center justify-center rounded-full bg-hairline text-xs font-semibold">
                  {i + 1}
                </span>
                <div>
                  <div className="font-medium">{title}</div>
                  <div className="text-xs text-muted-foreground">{sub}</div>
                </div>
              </li>
            ))}
          </ol>
        </section>
      </aside>
    </form>
  );
}
