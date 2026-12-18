import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm } from "@/components/curia/action-form";
import { PageBody, PageHeader, PageTitle } from "@/components/curia/page-header";
import { PriorityBadge, StatusChip } from "@/components/curia/status-chip";
import { Button } from "@/components/ui/button";
import { RELEASE_STATUS_LABEL, RELEASE_STATUSES } from "@/domain/model";
import { daysLate } from "@/domain/workflow";
import { formatEffort } from "@/lib/format";
import { isRatUser, requireUser } from "@/lib/auth/session";
import { cn } from "@/lib/utils";
import { acceptedPool, releasePlan } from "@/server/planning-queries";
import { createReleaseAction, updateReleaseAction } from "./actions";

// Per-user and session-dependent: see the note in (app)/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: "版本排期" };

function loadTone(ratio: number) {
  if (ratio > 1) return "bg-[#FEE4E2] text-[#B42318] font-semibold";
  if (ratio >= 0.9) return "bg-[#FEF0C7] text-[#93370D]";
  return "bg-[#ECFDF3] text-[#067647]";
}

const inputCls = "h-9 rounded-lg border border-input bg-card px-2.5 text-sm";

export default async function ReleasesPage() {
  const user = await requireUser();
  const canPlan = isRatUser(user) || user.roles.includes("admin");
  const [plan, pool] = await Promise.all([releasePlan(), acceptedPool()]);
  const open = plan.releases.filter((r) => r.status !== "released").reverse();
  const shipped = plan.releases.filter((r) => r.status === "released");

  return (
    <>
      <PageHeader help="releases" crumbs={[{ label: "评审与排期" }, { label: "版本排期" }]} />
      <PageBody>
        <PageTitle
          title="版本排期"
          description="按发布版本规划已接受的需求；多团队需求按各团队工作量分别计入负载。"
        />

        {open.length > 0 && (
          <section className="overflow-x-auto rounded-xl border bg-card">
            <h2 className="px-5 pt-4 text-base font-semibold">开发团队负载</h2>
            <p className="px-5 pt-1 text-xs text-muted-foreground">
              正常 &lt; 90% · 接近满载 90–100% · 超负荷 &gt; 100%
            </p>
            <table className="mt-3 w-full min-w-[640px] text-sm">
              <thead>
                <tr className="border-y bg-subtle text-left text-xs text-muted-foreground [&>th]:px-4 [&>th]:py-2 [&>th]:font-medium">
                  <th className="!pl-5">开发团队</th>
                  <th>每版本容量</th>
                  {open.map((r) => (
                    <th key={r.id}>
                      {r.name} · <span className="num">{r.releaseDate.slice(5)}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {plan.teams.map((t) => (
                  <tr key={t.id} className="border-b last:border-0 [&>td]:px-4 [&>td]:py-2.5">
                    <td className="!pl-5 font-medium">{t.name}</td>
                    <td className="num">{formatEffort(t.capacityPerRelease)} 人周</td>
                    {open.map((r) => {
                      const used = plan.load(r.id, t.id);
                      const ratio = used / t.capacityPerRelease;
                      return (
                        <td key={r.id}>
                          <span className={cn("num rounded px-2 py-0.5", loadTone(ratio))}>
                            {formatEffort(used)} · {Math.round(ratio * 100)}%
                          </span>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
          <div className="flex min-w-0 flex-col gap-4">
            {[...open, ...shipped].map((r) => (
              <section key={r.id} className="rounded-xl border bg-card p-5">
                <div className="flex flex-wrap items-center gap-3">
                  <h2 className="text-lg font-semibold">{r.name}</h2>
                  <span className="rounded-full bg-hairline px-2 py-0.5 text-xs">
                    {RELEASE_STATUS_LABEL[r.status]}
                  </span>
                  <span className="num text-sm text-muted-foreground">{r.releaseDate} 发布</span>
                  <span className="num text-sm text-muted-foreground">
                    · {r.items.length} 项 · {formatEffort(r.totalEffort)} 人周
                  </span>
                  {canPlan && (
                    <ActionForm
                      action={updateReleaseAction}
                      resetOnSuccess={false}
                      className="ml-auto flex flex-wrap items-center gap-2"
                    >
                      <input type="hidden" name="id" value={r.id} />
                      <label className="sr-only" htmlFor={`date-${r.id}`}>
                        发布日期
                      </label>
                      <input
                        id={`date-${r.id}`}
                        type="date"
                        name="releaseDate"
                        defaultValue={r.releaseDate}
                        className={inputCls}
                      />
                      <label className="sr-only" htmlFor={`status-${r.id}`}>
                        状态
                      </label>
                      <select
                        id={`status-${r.id}`}
                        name="status"
                        defaultValue={r.status}
                        className={inputCls}
                      >
                        {RELEASE_STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {RELEASE_STATUS_LABEL[s]}
                          </option>
                        ))}
                      </select>
                      <Button type="submit" variant="outline" size="sm">
                        保存
                      </Button>
                    </ActionForm>
                  )}
                </div>
                {r.items.length === 0 ? (
                  <p className="mt-3 text-sm text-muted-foreground">尚未排入需求。</p>
                ) : (
                  <ul className="mt-3 flex flex-col gap-2">
                    {r.items.map((i) => {
                      const late = i.expectedDate ? daysLate(i.expectedDate, r.releaseDate) : 0;
                      return (
                        <li
                          key={i.id}
                          className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-sm"
                        >
                          <span className="num text-muted-foreground">{i.code}</span>
                          <PriorityBadge priority={i.priority} />
                          <Link
                            href={`/requirements/${i.code}`}
                            className="font-medium text-foreground no-underline hover:text-primary"
                          >
                            {i.title}
                          </Link>
                          <span className="text-muted-foreground">· {i.communityName}</span>
                          {i.status === "delivered" && <StatusChip status="delivered" />}
                          <span className="flex flex-wrap gap-1">
                            {i.allocations.map((a) => (
                              <span
                                key={a.devTeamId}
                                className={cn(
                                  "rounded px-1.5 py-0.5 text-xs",
                                  a.isPrimary
                                    ? "bg-primary text-primary-foreground"
                                    : "bg-hairline",
                                )}
                              >
                                {a.devTeamName} {formatEffort(a.effort)}
                              </span>
                            ))}
                          </span>
                          {late > 0 && (
                            <span className="ml-auto text-xs font-semibold text-late">
                              晚于期望 {late} 天
                            </span>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            ))}
          </div>

          <aside className="flex flex-col gap-4">
            {canPlan && (
              <section className="rounded-xl border bg-card p-5">
                <h2 className="mb-3 text-sm font-semibold">新建版本</h2>
                <ActionForm action={createReleaseAction} className="flex flex-wrap gap-2">
                  <label className="sr-only" htmlFor="rel-name">
                    版本号
                  </label>
                  <input
                    id="rel-name"
                    name="name"
                    placeholder="例如 v4.0"
                    className={cn(inputCls, "w-28")}
                  />
                  <label className="sr-only" htmlFor="rel-date">
                    发布日期
                  </label>
                  <input id="rel-date" type="date" name="releaseDate" className={inputCls} />
                  <Button type="submit" size="sm" className="h-9">
                    创建
                  </Button>
                </ActionForm>
              </section>
            )}
            <section className="rounded-xl border bg-card p-5">
              <h2 className="mb-1 text-sm font-semibold">待排期池 {pool.length}</h2>
              <p className="mb-3 text-xs text-muted-foreground">
                已接受、尚未排入版本的需求，在需求详情页排期。
              </p>
              <ul className="flex flex-col gap-2">
                {pool.map((p) => (
                  <li key={p.id} className="rounded-lg border px-3 py-2 text-sm">
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <span className="num">{p.code}</span>
                      <PriorityBadge priority={p.priority} />
                      <span>{p.communityName}</span>
                      <span className="num ml-auto">期望 {p.expectedDate?.slice(5) ?? "—"}</span>
                    </div>
                    <Link
                      href={`/requirements/${p.code}`}
                      className="mt-1 block font-medium text-foreground no-underline hover:text-primary"
                    >
                      {p.title}
                    </Link>
                  </li>
                ))}
                {pool.length === 0 && (
                  <li className="text-sm text-muted-foreground">暂无待排期需求。</li>
                )}
              </ul>
            </section>
          </aside>
        </div>
      </PageBody>
    </>
  );
}
