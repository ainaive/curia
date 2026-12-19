import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageBody, PageHeader, PageTitle } from "@/components/curia/page-header";
import { PriorityBadge, StatusChip } from "@/components/curia/status-chip";
import { STATUS_LABEL } from "@/domain/model";
import { daysLate, isOverdue } from "@/domain/workflow";
import { formatDate } from "@/lib/format";
import { isRatUser, requireUser } from "@/lib/auth/session";
import { recentDecisions, reviewQueue } from "@/server/planning-queries";
import { today } from "@/server/queries";
import { ActionPanel } from "../requirements/[code]/action-panel";

// Per-user and session-dependent: see the note in (app)/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: "RAT 评审" };

export default async function ReviewPage() {
  const user = await requireUser();
  if (!isRatUser(user)) notFound();
  const [queue, decisions] = await Promise.all([reviewQueue(), recentDecisions(14)]);
  const t = today();

  const minutes = [
    `RAT 评审纪要（${formatDate(new Date())}，近 14 天决议 ${decisions.length} 项）`,
    "",
    ...decisions.map(
      (d) =>
        `- 【${STATUS_LABEL[d.outcome]}】${d.code} ${d.title}：${d.reason}${d.conditions ? `（条件：${d.conditions}）` : ""}${d.meetingLabel ? ` · ${d.meetingLabel}` : ""}`,
    ),
  ].join("\n");

  return (
    <>
      <PageHeader help="review" crumbs={[{ label: "评审与排期" }, { label: "RAT 评审" }]} />
      <PageBody>
        <PageTitle
          title="RAT 评审"
          description={`待评审 ${queue.length} 项，按建议分与 +1 排序。决议理由必填，对提交人可见。`}
        />
        {queue.length === 0 ? (
          <p className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
            待评审池为空。
          </p>
        ) : (
          <ol className="flex flex-col gap-3">
            {queue.map((r, i) => (
              <li key={r.id} className="rounded-xl border bg-card p-5">
                <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                  <span className="num font-semibold text-foreground">{i + 1}</span>
                  <span className="num">{r.code}</span>
                  <StatusChip status={r.status} />
                  <PriorityBadge priority={r.suggestedPriority} suggested />
                  <span className="num">建议分 {r.suggestedScore}</span>
                  <span>· {r.communityName}</span>
                  <span>· {r.submitterName}</span>
                  <span className="num">· +1 {r.plusOneCount}</span>
                  {r.appealUsed && <span className="font-medium text-late">· 申诉复审</span>}
                </div>
                <h2 className="mt-2 text-lg font-semibold">
                  <Link
                    href={`/requirements/${r.code}`}
                    className="text-foreground no-underline hover:text-primary"
                  >
                    {r.title}
                  </Link>
                </h2>
                {r.excerpt && (
                  <p className="mt-1 line-clamp-2 text-sm leading-6 text-muted-foreground">
                    {r.excerpt}
                  </p>
                )}
                <div className="mt-3 flex flex-wrap items-center gap-4">
                  <span className="text-sm">
                    期望交付 <span className="num">{r.expectedDate ?? "—"}</span>
                    {r.expectedDate && isOverdue(r.expectedDate, r.status, t) && (
                      <span className="ml-1 font-semibold text-late">
                        逾期 {daysLate(r.expectedDate, t)} 天
                      </span>
                    )}
                  </span>
                  <div className="ml-auto">
                    <ActionPanel
                      id={r.id}
                      actions={["decide"]}
                      suggestedPriority={r.suggestedPriority}
                      schedule={{
                        releases: [],
                        devTeams: [],
                        current: { releaseId: null, allocations: [] },
                      }}
                    />
                  </div>
                </div>
              </li>
            ))}
          </ol>
        )}

        <section className="mt-4 rounded-xl border bg-card p-6">
          <h2 className="mb-3 text-base font-semibold">近 14 天决议纪要</h2>
          {decisions.length === 0 ? (
            <p className="text-sm text-muted-foreground">暂无决议。</p>
          ) : (
            <>
              <ul className="flex flex-col gap-2 text-sm">
                {decisions.map((d) => (
                  <li key={d.id} className="flex flex-wrap gap-2">
                    <StatusChip status={d.outcome} />
                    <Link href={`/requirements/${d.code}`} className="text-primary">
                      {d.code} {d.title}
                    </Link>
                    <span className="text-muted-foreground">
                      {d.reason} · {d.deciderName ?? "—"} · {formatDate(d.createdAt)}
                    </span>
                  </li>
                ))}
              </ul>
              <label className="mt-4 block text-sm font-medium">
                纪要文本（可复制发送给参会者）
                <textarea
                  readOnly
                  value={minutes}
                  rows={Math.min(12, decisions.length + 3)}
                  className="mt-1.5 w-full rounded-lg border border-input bg-subtle p-3 font-mono text-xs leading-5"
                />
              </label>
            </>
          )}
        </section>
      </PageBody>
    </>
  );
}
