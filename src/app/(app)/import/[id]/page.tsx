import { CheckCircle2, CircleAlert, Copy, MinusCircle } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/curia/action-form";
import { PageBody, PageHeader, PageTitle } from "@/components/curia/page-header";
import { Button } from "@/components/ui/button";
import {
  IMPORT_FIELD_LABEL,
  IMPORT_FIELDS,
  IMPORT_TARGET_STATUSES,
  valueMappingRows,
  type ValidatedRow,
} from "@/domain/import";
import {
  IMPACT_LABEL,
  IMPACTS,
  REQUIREMENT_TYPE_LABEL,
  REQUIREMENT_TYPES,
  STATUS_LABEL,
  URGENCIES,
  URGENCY_LABEL,
  VALUE_LABEL,
} from "@/domain/model";
import { requireUser } from "@/lib/auth/session";
import { cn } from "@/lib/utils";
import { ServiceError } from "@/server/actor";
import { getImportReview } from "@/server/import";
import {
  commitImportAction,
  createImportTeamsAction,
  saveMappingAction,
  updateRowAction,
} from "../actions";

// Per-user and session-dependent: see the note in (app)/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: "Excel 导入" };

const VIEWS = {
  all: "全部",
  issues: "需处理",
  error: "错误",
  duplicate: "疑似重复",
  ok: "正常",
} as const;
type View = keyof typeof VIEWS;

const selectCls = "h-9 rounded-lg border border-input bg-card px-2 text-sm";

function Steps({ current }: { current: 2 | 3 | 4 }) {
  const steps = ["上传文件", "字段映射", "预览与校验", "确认导入"];
  return (
    <ol className="flex flex-wrap gap-6 text-sm" aria-label="导入步骤">
      {steps.map((s, i) => {
        const n = i + 1;
        const done = n < current;
        return (
          <li
            key={s}
            aria-current={n === current ? "step" : undefined}
            className="flex items-center gap-2"
          >
            <span
              className={cn(
                "num flex size-6 items-center justify-center rounded-full text-xs font-semibold",
                done
                  ? "bg-primary text-primary-foreground"
                  : n === current
                    ? "border-2 border-primary text-primary"
                    : "bg-hairline text-muted-foreground",
              )}
            >
              {done ? "✓" : n}
            </span>
            <span className={n === current ? "font-semibold" : "text-muted-foreground"}>{s}</span>
          </li>
        );
      })}
    </ol>
  );
}

function valueOptions(
  field: string,
  teams: { id: string; name: string }[],
  productLines: { id: string; name: string }[],
) {
  switch (field) {
    case "team":
      return teams.map((t) => ({ value: t.id, label: t.name }));
    case "productLine":
      return productLines.map((p) => ({ value: p.id, label: p.name }));
    case "impact":
      return IMPACTS.map((v) => ({ value: v, label: IMPACT_LABEL[v] }));
    case "urgency":
      return URGENCIES.map((v) => ({ value: v, label: URGENCY_LABEL[v] }));
    case "type":
      return REQUIREMENT_TYPES.map((v) => ({ value: v, label: REQUIREMENT_TYPE_LABEL[v] }));
    case "status":
      return IMPORT_TARGET_STATUSES.map((v) => ({ value: v, label: STATUS_LABEL[v] }));
    default:
      return [1, 2, 3, 4, 5].map((v) => ({ value: String(v), label: `${v} ${VALUE_LABEL[v]}` }));
  }
}

function RowStatus({ v }: { v: ValidatedRow }) {
  if (v.outcome === "ok")
    return <CheckCircle2 className="size-4 text-emerald-600" aria-label="正常" />;
  if (v.outcome === "skip")
    return <MinusCircle className="size-4 text-muted-foreground" aria-label="跳过" />;
  if (v.outcome === "duplicate")
    return <Copy className="size-4 text-amber-600" aria-label="疑似重复" />;
  return <CircleAlert className="size-4 text-destructive" aria-label="错误" />;
}

function ResolutionButton({
  id,
  rowNumber,
  value,
  label,
}: {
  id: string;
  rowNumber: number;
  value: string;
  label: string;
}) {
  return (
    <ActionForm action={updateRowAction} resetOnSuccess={false} className="inline">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="rowNumber" value={rowNumber} />
      <input type="hidden" name="resolution" value={value} />
      <button type="submit" className="text-xs text-primary hover:underline">
        {label}
      </button>
    </ActionForm>
  );
}

function RowActions({ id, v }: { id: string; v: ValidatedRow }) {
  if (
    v.resolution === "skip" ||
    v.resolution === "merge" ||
    v.resolution === "plus_one" ||
    (v.resolution === "import" && (v.duplicate || v.fileDuplicateOf))
  ) {
    const label = {
      skip: "已跳过",
      merge: !v.fileDuplicateOf
        ? "已选择合并，但这一行已不再与其他行重复，请撤销"
        : v.outcome === "duplicate"
          ? `并入第 ${v.fileDuplicateOf} 行，但该行不会导入，请先处理该行或撤销`
          : `并入第 ${v.fileDuplicateOf} 行`,
      plus_one: `改为为 ${v.duplicate?.code} +1`,
      import: "仍然导入",
    }[v.resolution];
    return (
      <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {label}
        <ResolutionButton id={id} rowNumber={v.rowNumber} value="reset" label="撤销" />
      </span>
    );
  }
  return (
    <div className="flex flex-col gap-1.5">
      {v.errors.map((e) => (
        <div key={e.field + e.message} className="text-xs text-destructive">
          {e.message}
          {e.field !== "team" && e.field !== "productLine" && e.field !== "status" && (
            <ActionForm
              action={updateRowAction}
              resetOnSuccess={false}
              className="mt-1 flex items-center gap-1.5"
            >
              <input type="hidden" name="id" value={id} />
              <input type="hidden" name="rowNumber" value={v.rowNumber} />
              <label className="sr-only" htmlFor={`fix-${v.rowNumber}-${e.field}`}>
                修正{IMPORT_FIELD_LABEL[e.field]}
              </label>
              <input
                id={`fix-${v.rowNumber}-${e.field}`}
                name={`fix:${e.field}`}
                type={e.field === "expectedDate" ? "date" : "text"}
                placeholder={`在此修改${IMPORT_FIELD_LABEL[e.field]}`}
                className="h-7 rounded border border-input px-1.5 text-xs text-foreground"
              />
              <button type="submit" className="text-xs text-primary hover:underline">
                保存
              </button>
            </ActionForm>
          )}
        </div>
      ))}
      {v.outcome === "duplicate" && v.duplicate && (
        <div className="text-xs">
          与{" "}
          <Link href={`/requirements/${v.duplicate.code}`} target="_blank" className="text-primary">
            {v.duplicate.code} {v.duplicate.title}
          </Link>{" "}
          相似 {v.duplicate.score}%
          <span className="ml-2 inline-flex gap-2">
            <ResolutionButton
              id={id}
              rowNumber={v.rowNumber}
              value="plus_one"
              label="改为 +1 并附说明"
            />
            <ResolutionButton id={id} rowNumber={v.rowNumber} value="import" label="仍然导入" />
            <ResolutionButton id={id} rowNumber={v.rowNumber} value="skip" label="跳过" />
          </span>
        </div>
      )}
      {v.outcome === "duplicate" && !v.duplicate && v.fileDuplicateOf && (
        <div className="text-xs">
          与本文件第 {v.fileDuplicateOf} 行内容重复
          <span className="ml-2 inline-flex gap-2">
            <ResolutionButton id={id} rowNumber={v.rowNumber} value="merge" label="合并两行" />
            <ResolutionButton id={id} rowNumber={v.rowNumber} value="import" label="都导入" />
          </span>
        </div>
      )}
      {v.outcome === "error" && (
        <ResolutionButton id={id} rowNumber={v.rowNumber} value="skip" label="跳过此行" />
      )}
      {v.outcome === "ok" && <span className="text-xs text-muted-foreground">—</span>}
    </div>
  );
}

export default async function ImportReviewPage(props: PageProps<"/import/[id]">) {
  const [{ id }, params, user] = await Promise.all([
    props.params,
    props.searchParams,
    requireUser(),
  ]);
  let review: Awaited<ReturnType<typeof getImportReview>>;
  try {
    review = await getImportReview(user, id);
  } catch (error) {
    if (error instanceof ServiceError) notFound();
    throw error;
  }
  const { job, ctx, validated, summary } = review;
  const isAdmin = user.roles.includes("admin");
  const fieldOptions = IMPORT_FIELDS.filter((f) => isAdmin || f !== "status");
  const view: View = (Object.keys(VIEWS) as View[]).includes(params.view as View)
    ? (params.view as View)
    : "issues";
  const shown = validated.filter((v) =>
    view === "all"
      ? true
      : view === "issues"
        ? v.outcome === "error" || v.outcome === "duplicate"
        : v.outcome === view,
  );
  const valueRows = valueMappingRows(job.rows, job.mapping, ctx);
  const unmappedTeams = valueRows
    .filter((row) => row.field === "team" && !row.value)
    .map((row) => row.raw);
  const samples = (col: number) =>
    job.rows
      .map((r) => r.cells[col])
      .filter(Boolean)
      .slice(0, 2)
      .join("、");
  const header = (
    <PageHeader
      help="import"
      crumbs={[{ label: "Excel 导入", href: "/import" }, { label: job.fileName }]}
    />
  );

  if (job.status === "done") {
    return (
      <>
        {header}
        <PageBody>
          <PageTitle title="导入完成" description={job.fileName} />
          <section className="rounded-xl border bg-card p-6 text-sm">
            <p>
              已导入 <b className="num">{job.result?.imported ?? 0}</b> 条需求
              {job.result?.byStatus &&
                Object.entries(job.result.byStatus).length > 0 &&
                `（${Object.entries(job.result.byStatus)
                  .map(
                    ([status, count]) =>
                      `${STATUS_LABEL[status as keyof typeof STATUS_LABEL]} ${count}`,
                  )
                  .join("、")}）`}
              ，为已有需求 +1 <b className="num">{job.result?.plusOnes ?? 0}</b> 条，跳过{" "}
              <b className="num">{job.result?.skipped ?? 0}</b> 条。
            </p>
            <div className="mt-4 flex gap-3">
              {(job.result?.byStatus
                ? (job.result.byStatus.submitted ?? 0)
                : (job.result?.imported ?? 0)) > 0 && (
                <Button asChild>
                  <Link href="/requirements?tab=confirm">去确认导入的需求</Link>
                </Button>
              )}
              <Button asChild variant="outline">
                <Link href="/requirements">查看需求列表</Link>
              </Button>
              <Button asChild variant="outline">
                <Link href="/import">继续导入</Link>
              </Button>
            </div>
          </section>
        </PageBody>
      </>
    );
  }

  const mappedCount = Object.keys(job.mapping.columns).length;
  return (
    <>
      {header}
      <PageBody>
        <PageTitle
          title="Excel 导入"
          description={`${job.fileName} · 工作表「${job.sheetName}」· ${job.rows.length} 行 · ${job.header.length} 列`}
        />
        <Steps current={job.status === "mapping" ? 2 : 3} />

        <section className="rounded-xl border bg-card p-6">
          <h2 className="text-base font-semibold">
            字段映射
            <span className="ml-2 text-sm font-normal text-muted-foreground">
              已识别 {mappedCount} / {job.header.length} 列
            </span>
          </h2>
          <ActionForm
            action={saveMappingAction}
            resetOnSuccess={false}
            className="mt-4 flex flex-col gap-4"
          >
            <input type="hidden" name="id" value={job.id} />
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground [&>th]:py-2 [&>th]:pr-4 [&>th]:font-medium">
                    <th>Excel 列（示例值）</th>
                    <th>Curia 字段</th>
                  </tr>
                </thead>
                <tbody>
                  {job.header.map((h, i) => (
                    <tr key={i} className="border-b last:border-0 [&>td]:py-2 [&>td]:pr-4">
                      <td>
                        <div className="font-medium">{h || `第 ${i + 1} 列`}</div>
                        <div className="max-w-[360px] truncate text-xs text-muted-foreground">
                          {samples(i)}
                        </div>
                      </td>
                      <td>
                        <label className="sr-only" htmlFor={`col-${i}`}>
                          {h} 对应字段
                        </label>
                        <select
                          id={`col-${i}`}
                          name={`col:${i}`}
                          defaultValue={job.mapping.columns[i] ?? ""}
                          className={selectCls}
                        >
                          <option value="">不导入</option>
                          {fieldOptions.map((f) => (
                            <option key={f} value={f}>
                              {IMPORT_FIELD_LABEL[f]}
                              {f === "title" ? " *" : ""}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {valueRows.length > 0 && (
              <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] p-4">
                <h3 className="text-sm font-semibold text-[#92400E]">
                  值映射：未识别的值，以及已保存的选择
                </h3>
                <div className="mt-3 flex flex-col gap-2">
                  {valueRows.map(({ field, raw, value }, index) => (
                    <div
                      key={`${field}:${raw}`}
                      className="flex flex-wrap items-center gap-2 text-sm"
                    >
                      <label className="flex flex-wrap items-center gap-2">
                        <span className="text-muted-foreground">{IMPORT_FIELD_LABEL[field]}</span>
                        <b>「{raw}」</b>→
                        <select
                          id={`val-${field}-${index}`}
                          name={`val:${field}:${encodeURIComponent(raw)}`}
                          defaultValue={value}
                          className={selectCls}
                        >
                          <option value="">请选择</option>
                          {valueOptions(field, ctx.teams, ctx.productLines).map((o) => (
                            <option key={o.value} value={o.value}>
                              {o.label}
                            </option>
                          ))}
                        </select>
                      </label>
                      {isAdmin && field === "team" && (
                        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                          <input
                            type="checkbox"
                            name={`alias:${encodeURIComponent(raw)}`}
                            className="size-4 accent-primary"
                          />
                          保存为团队别名
                        </label>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  name="saveTemplate"
                  defaultChecked
                  className="size-4 accent-primary"
                />
                保存为本团队映射模板，下次自动套用
              </label>
              <Button type="submit" className="ml-auto">
                {job.status === "mapping" ? "下一步：预览与校验" : "重新应用映射"}
              </Button>
            </div>
          </ActionForm>
          {isAdmin && unmappedTeams.length > 0 && (
            <ActionForm
              action={createImportTeamsAction}
              resetOnSuccess={false}
              className="mt-5 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] p-4"
            >
              <input type="hidden" name="id" value={job.id} />
              <h3 className="text-sm font-semibold text-[#92400E]">
                未匹配的团队值：可先创建团队，再在值映射中选择
              </h3>
              <p className="mt-1 text-xs leading-5 text-[#92400E]">
                创建的团队不会自动添加成员或接口人；别名和“Ascend/Hispark”这类多值需要你决定对应关系。
              </p>
              <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2">
                {unmappedTeams.map((raw) => (
                  <label key={raw} className="flex items-center gap-1.5 text-sm">
                    <input
                      type="checkbox"
                      name="team"
                      value={raw}
                      className="size-4 accent-primary"
                    />
                    {raw}
                  </label>
                ))}
              </div>
              <Button type="submit" variant="outline" size="sm" className="mt-3">
                创建所选团队
              </Button>
            </ActionForm>
          )}
        </section>

        {job.status === "review" && (
          <section className="rounded-xl border bg-card">
            <div className="grid grid-cols-2 gap-px overflow-hidden rounded-t-xl border-b bg-border sm:grid-cols-4">
              {[
                ["总行数", summary.total, ""],
                ["可直接导入", summary.ok, "text-emerald-700"],
                ["有错误", summary.error, "text-destructive"],
                ["疑似重复", summary.duplicate, "text-amber-700"],
              ].map(([label, n, tone]) => (
                <div key={label as string} className="bg-card px-5 py-3">
                  <div className="text-xs text-muted-foreground">{label}</div>
                  <div className={cn("num text-2xl font-bold", tone as string)}>{n}</div>
                </div>
              ))}
            </div>
            <nav aria-label="筛选行" className="flex flex-wrap gap-5 border-b px-5">
              {(Object.keys(VIEWS) as View[]).map((k) => (
                <Link
                  key={k}
                  href={`/import/${job.id}?view=${k}`}
                  aria-current={view === k ? "page" : undefined}
                  className={cn(
                    "inline-flex h-10 items-center border-b-2 border-transparent text-sm text-muted-foreground no-underline",
                    view === k && "border-primary font-semibold text-foreground",
                  )}
                >
                  {VIEWS[k]}
                </Link>
              ))}
            </nav>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] text-sm">
                <thead>
                  <tr className="border-b bg-subtle text-left text-xs text-muted-foreground [&>th]:px-3 [&>th]:py-2 [&>th]:font-medium">
                    <th className="!pl-5">行</th>
                    <th>校验</th>
                    <th>标题</th>
                    <th>期望交付</th>
                    <th>导入后状态</th>
                    <th>价值 / 影响 / 紧急</th>
                    <th>问题与处理</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((v) => (
                    <tr
                      key={v.rowNumber}
                      className="border-b align-top last:border-0 [&>td]:px-3 [&>td]:py-2.5"
                    >
                      <td className="num !pl-5 text-muted-foreground">{v.rowNumber}</td>
                      <td>
                        <RowStatus v={v} />
                      </td>
                      <td className="max-w-[260px] font-medium">{v.values.title || "（空）"}</td>
                      <td className="num whitespace-nowrap">{v.values.expectedDate ?? "—"}</td>
                      <td className="whitespace-nowrap">{STATUS_LABEL[v.values.status]}</td>
                      <td className="whitespace-nowrap">
                        {v.values.value} / {IMPACT_LABEL[v.values.impact]} /{" "}
                        {URGENCY_LABEL[v.values.urgency]}
                      </td>
                      <td>
                        <RowActions id={job.id} v={v} />
                      </td>
                    </tr>
                  ))}
                  {shown.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-5 py-8 text-center text-muted-foreground">
                        没有{VIEWS[view]}的行。
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center gap-3 border-t px-5 py-4">
              <p className="text-sm">
                将导入 <b className="num">{summary.ok}</b> 条，跳过{" "}
                <b className="num">{summary.error + summary.skip}</b> 条
                {summary.duplicate > 0 && (
                  <>
                    ；<b className="num text-amber-700">{summary.duplicate}</b> 条疑似重复需先处理
                  </>
                )}
              </p>
              <Button asChild variant="outline" className="ml-auto">
                <a href={`/api/import/${job.id}/errors`}>下载错误报告</a>
              </Button>
              <ActionForm
                action={commitImportAction}
                resetOnSuccess={false}
                className="flex flex-col items-end gap-1"
              >
                <input type="hidden" name="id" value={job.id} />
                <Button type="submit" disabled={summary.duplicate > 0 || summary.ok === 0}>
                  确认导入 {summary.ok} 条
                </Button>
              </ActionForm>
            </div>
          </section>
        )}
      </PageBody>
    </>
  );
}
