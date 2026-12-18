import { AlertTriangle, Bell, BellOff, ExternalLink, Paperclip, ThumbsUp } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Markdown } from "@/components/curia/markdown";
import { PageBody, PageHeader } from "@/components/curia/page-header";
import { PriorityBadge, StatusChip } from "@/components/curia/status-chip";
import { UserAvatar } from "@/components/curia/user-avatar";
import { Button } from "@/components/ui/button";
import {
  IMPACT_LABEL,
  MODULE_LABEL,
  REQUIREMENT_TYPE_LABEL,
  STATUS_LABEL,
  URGENCY_LABEL,
  VALUE_LABEL,
  type DecisionOutcome,
} from "@/domain/model";
import {
  ACTION_LABEL,
  availableActions,
  canEditContent,
  daysLate,
  isOverdue,
} from "@/domain/workflow";
import { atomgitConfig } from "@/lib/config";
import { formatDate, formatDateTime, formatEffort } from "@/lib/format";
import { requireUser, toActor } from "@/lib/auth/session";
import {
  getRequirementByCode,
  listDevTeams,
  listOpenReleases,
  today,
  type RequirementDetail,
} from "@/server/queries";
import { storageEnabled } from "@/storage/blob";
import { plusOneAction, watchAction } from "../actions";
import { ActionPanel } from "./action-panel";
import { AttachmentUploader } from "./attachment-uploader";
import { CommentBox } from "./comment-box";
import { SyncButton } from "./sync-button";

// Per-user and session-dependent: see the note in (app)/layout.tsx.
export const instant = false;

export async function generateMetadata(
  props: PageProps<"/requirements/[code]">,
): Promise<Metadata> {
  const { code } = await props.params;
  return { title: code.toUpperCase() };
}

const OUTCOME_STATUS: Record<
  DecisionOutcome,
  "accepted" | "needs_info" | "deferred" | "rejected" | "duplicate"
> = {
  accepted: "accepted",
  needs_info: "needs_info",
  deferred: "deferred",
  rejected: "rejected",
  duplicate: "duplicate",
};

function Card({
  title,
  extra,
  children,
}: {
  title: React.ReactNode;
  extra?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-xl border bg-card p-6">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h2 className="text-base font-semibold">{title}</h2>
        {extra}
      </div>
      {children}
    </section>
  );
}

function issueUrl(repo: string, number: number) {
  return `${atomgitConfig.webUrl}/${repo}/issues/${number}`;
}

function describeEvent(e: RequirementDetail["events"][number], releaseNames: Map<string, string>) {
  const data = (e.data ?? {}) as Record<string, unknown>;
  switch (e.action) {
    case "create":
      return "创建需求";
    case "edit":
      return "编辑需求";
    case "link":
      return "关联需求";
    case "submit":
      return data.selfConfirmed
        ? "提交（接口人自确认）"
        : data.privilegedSubmit
          ? "提交（RAT/管理员代提，免确认）"
          : "提交需求";
    case "decide":
      return `RAT 决议：${STATUS_LABEL[e.toStatus!]}`;
    case "schedule":
    case "reschedule":
      return `${ACTION_LABEL[e.action]} → ${releaseNames.get(String(data.releaseId)) ?? "版本"}`;
    case "atomgit.issues_created":
      return "已创建 AtomGit Issue";
    case "atomgit.issue_closed":
      return `AtomGit Issue 已关闭：${String(data.team ?? "")}`;
    case "import":
      return data.sourceStatus ? `历史导入（原状态：${String(data.sourceStatus)}）` : "Excel 导入";
    default:
      return ACTION_LABEL[e.action as keyof typeof ACTION_LABEL] ?? e.action;
  }
}

export default async function RequirementDetailPage(props: PageProps<"/requirements/[code]">) {
  const [{ code }, user] = await Promise.all([props.params, requireUser()]);
  const r = await getRequirementByCode(code, user);
  if (!r) notFound();
  const [releases, devTeams] = await Promise.all([listOpenReleases(), listDevTeams()]);

  const actor = toActor(user);
  const snapshot = {
    id: r.id,
    status: r.status,
    submitterId: r.submitterId,
    communityId: r.communityId,
    appealUsed: r.appealUsed,
    releaseId: r.releaseId,
  };
  const actions = availableActions(snapshot, actor);
  const canEdit = canEditContent(snapshot, actor);
  const t = today();
  const overdue = isOverdue(r.expectedDate, r.status, t);
  const lateBy = r.release && r.expectedDate ? daysLate(r.expectedDate, r.release.releaseDate) : 0;
  const decision = r.decisions[0];
  const activeAllocations = r.allocations.filter((a) => a.active);
  const totalEffort = activeAllocations.reduce((s, a) => s + a.effort, 0);
  const closedCount = activeAllocations.filter((a) => a.issueState === "closed").length;
  const releaseNames = new Map(releases.map((x) => [x.id, x.name]));
  if (r.release) releaseNames.set(r.release.id, r.release.name);
  const isRatOrAdmin = actor.roles.some((x) => x === "rat" || x === "rat_chair" || x === "admin");

  return (
    <>
      <PageHeader
        help="statuses"
        crumbs={[{ label: "需求列表", href: "/requirements" }, { label: r.code }]}
      />
      <PageBody>
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <span className="num">{r.code}</span>
            <StatusChip status={r.status} />
            <PriorityBadge
              priority={r.confirmedPriority ?? r.suggestedPriority}
              suggested={!r.confirmedPriority}
            />
            <span>· {r.communityName}</span>
            {r.modules.length > 0 && (
              <span>· {r.modules.map((m) => MODULE_LABEL[m]).join("、")}</span>
            )}
          </div>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h1 className="text-2xl leading-8 font-bold">{r.title}</h1>
              <p className="mt-1 text-sm text-muted-foreground">
                {r.submitterName}
                {r.onBehalfOf ? `（代 ${r.onBehalfOf}）` : ""} 提交于{" "}
                {formatDate(r.submittedAt ?? r.createdAt)} · 最后更新 {formatDateTime(r.updatedAt)}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <form action={plusOneAction}>
                <input type="hidden" name="id" value={r.id} />
                <Button
                  type="submit"
                  variant={r.hasPlusOned ? "default" : "outline"}
                  className="h-10"
                >
                  <ThumbsUp className="size-4" aria-hidden />
                  {r.hasPlusOned ? "已 +1" : "+1"} · <span className="num">{r.plusOneCount}</span>
                </Button>
              </form>
              <form action={watchAction}>
                <input type="hidden" name="id" value={r.id} />
                <Button type="submit" variant="outline" className="h-10">
                  {r.isWatching ? (
                    <BellOff className="size-4" aria-hidden />
                  ) : (
                    <Bell className="size-4" aria-hidden />
                  )}
                  {r.isWatching ? "取消关注" : "关注"}
                </Button>
              </form>
              {canEdit && (
                <Button asChild variant="outline" className="h-10">
                  <Link href={`/requirements/${r.code}/edit`}>编辑</Link>
                </Button>
              )}
            </div>
          </div>
          <ActionPanel
            id={r.id}
            actions={actions}
            suggestedPriority={r.suggestedPriority}
            schedule={{
              releases: releases.map((x) => ({
                id: x.id,
                name: x.name,
                releaseDate: x.releaseDate,
              })),
              devTeams: devTeams.map((d) => ({ id: d.id, name: d.name })),
              current: {
                releaseId: r.releaseId,
                allocations: activeAllocations.map((a) => ({
                  devTeamId: a.devTeamId,
                  isPrimary: a.isPrimary,
                  effort: a.effort,
                })),
              },
            }}
          />
        </div>

        {r.status === "scheduled" && lateBy > 0 && (
          <div className="flex items-center gap-3 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-4 py-3 text-sm text-[#92400E]">
            <AlertTriangle className="size-4 flex-none" aria-hidden />
            <span>
              排期晚于期望：期望 <b className="num">{r.expectedDate}</b>，计划随 {r.release!.name}（
              <span className="num">{r.release!.releaseDate}</span>）发布，晚 {lateBy}{" "}
              天。已通知提交人与接口人。
            </span>
          </div>
        )}
        {r.duplicateOf && (
          <div className="rounded-xl border bg-card px-4 py-3 text-sm">
            此需求与{" "}
            <Link href={`/requirements/${r.duplicateOf.code}`} className="text-primary">
              {r.duplicateOf.code} {r.duplicateOf.title}
            </Link>{" "}
            重复，+1 已合并到原需求。
          </div>
        )}

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="flex min-w-0 flex-col gap-4">
            <Card title="需求描述">
              {r.descriptionMd.trim() ? (
                <Markdown source={r.descriptionMd} />
              ) : (
                <p className="text-sm text-muted-foreground">（未填写描述）</p>
              )}
              {r.urgencyReason && (
                <p className="mt-4 text-sm">
                  <span className="text-muted-foreground">紧急原因：</span>
                  {r.urgencyReason}
                </p>
              )}
              {(r.attachments.length > 0 || canEdit) && (
                <div className="mt-5 flex flex-col gap-2 border-t pt-4">
                  {r.attachments.map((a) => (
                    <a
                      key={a.id}
                      href={`/api/attachments/${a.id}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-2 text-sm text-primary"
                    >
                      <Paperclip className="size-4" aria-hidden />
                      {a.name}
                      <span className="num text-xs text-muted-foreground">
                        {Math.max(1, Math.round(a.size / 1024))} KB
                      </span>
                    </a>
                  ))}
                  {canEdit && (
                    <AttachmentUploader requirementId={r.id} enabled={storageEnabled()} />
                  )}
                </div>
              )}
              {r.related.length > 0 && (
                <div className="mt-4 text-sm">
                  <span className="text-muted-foreground">关联需求：</span>
                  {r.related.map((x) => (
                    <Link key={x.id} href={`/requirements/${x.code}`} className="mr-3 text-primary">
                      {x.code} {x.title}
                    </Link>
                  ))}
                </div>
              )}
            </Card>

            {r.externalRefs.length > 0 && (
              <Card title="外部引用">
                <dl className="flex flex-col gap-3 text-sm">
                  {r.externalRefs.map((ref, index) => (
                    <div key={`${ref.label}-${index}`} className="flex flex-col gap-1">
                      <dt className="text-muted-foreground">{ref.label}</dt>
                      <dd className="break-words whitespace-pre-wrap">
                        {ref.url ? (
                          <a
                            href={ref.url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-primary"
                          >
                            {ref.value}
                          </a>
                        ) : (
                          ref.value
                        )}
                      </dd>
                    </div>
                  ))}
                </dl>
              </Card>
            )}

            {decision && (
              <Card
                title="RAT 决议"
                extra={
                  <>
                    <StatusChip status={OUTCOME_STATUS[decision.outcome]} />
                    <span className="text-sm text-muted-foreground">
                      {decision.meetingLabel ? `${decision.meetingLabel} · ` : ""}
                      {formatDate(decision.createdAt)}
                    </span>
                  </>
                }
              >
                <h3 className="text-sm font-medium text-muted-foreground">决议理由</h3>
                <p className="mt-1 text-sm leading-6 whitespace-pre-wrap">{decision.reason}</p>
                {decision.infoRequest && (
                  <>
                    <h3 className="mt-4 text-sm font-medium text-muted-foreground">
                      需要补充的内容
                    </h3>
                    <p className="mt-1 text-sm leading-6 whitespace-pre-wrap">
                      {decision.infoRequest}
                    </p>
                  </>
                )}
                {decision.conditions && (
                  <>
                    <h3 className="mt-4 text-sm font-medium text-muted-foreground">
                      附带条件与行动项
                    </h3>
                    <p className="mt-1 text-sm leading-6 whitespace-pre-wrap">
                      {decision.conditions}
                    </p>
                  </>
                )}
                {r.deferredUntil && r.status === "deferred" && (
                  <p className="mt-4 text-sm">
                    复审日期：<span className="num">{r.deferredUntil}</span>
                  </p>
                )}
                <p className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
                  <UserAvatar name={decision.deciderName} size={22} />
                  {decision.deciderName ?? "—"} 记录
                </p>
                {r.decisions.length > 1 && (
                  <details className="mt-4 border-t pt-3 text-sm">
                    <summary className="cursor-pointer text-muted-foreground">
                      历史决议（{r.decisions.length - 1}）
                    </summary>
                    <ul className="mt-2 flex flex-col gap-2">
                      {r.decisions.slice(1).map((d) => (
                        <li key={d.id}>
                          <span className="num text-muted-foreground">
                            {formatDate(d.createdAt)}
                          </span>{" "}
                          {STATUS_LABEL[OUTCOME_STATUS[d.outcome]]}：{d.reason}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </Card>
            )}

            <Card
              title={`讨论 ${r.comments.length} 条`}
              extra={
                r.plusOneCount > 0 && (
                  <span className="text-sm text-muted-foreground">
                    {r.plusOneCount} 人 +1，来自 {r.supporterCommunityCount} 个社区
                  </span>
                )
              }
            >
              <ol className="flex flex-col gap-5">
                {r.comments.map((c) => (
                  <li key={c.id} className="flex gap-3">
                    <UserAvatar name={c.authorName} size={32} />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm">
                        <b className="font-medium">{c.authorName ?? "已删除用户"}</b>
                        {c.authorId === r.submitterId && (
                          <span className="ml-1 text-xs text-muted-foreground">提交人</span>
                        )}
                        <span className="ml-2 text-xs text-muted-foreground">
                          {formatDateTime(c.createdAt)}
                        </span>
                      </div>
                      <Markdown source={c.bodyMd} className="mt-1" />
                    </div>
                  </li>
                ))}
              </ol>
              <div className={r.comments.length ? "mt-5 border-t pt-5" : ""}>
                <CommentBox id={r.id} />
              </div>
            </Card>
          </div>

          <aside className="flex flex-col gap-4">
            <Card title="基本信息">
              <dl className="grid grid-cols-[88px_1fr] gap-x-3 gap-y-2.5 text-sm">
                <dt className="text-muted-foreground">提交人</dt>
                <dd>{r.submitterName}</dd>
                <dt className="text-muted-foreground">所属社区</dt>
                <dd>{r.communityName}</dd>
                <dt className="text-muted-foreground">产品线</dt>
                <dd>{r.productLineName ?? "—"}</dd>
                <dt className="text-muted-foreground">接口人</dt>
                <dd>{r.liaisons.map((l) => l.name).join("、") || "—"}</dd>
                <dt className="text-muted-foreground">期望交付</dt>
                <dd className="num">
                  {r.expectedDate ?? "—"}
                  {overdue && r.expectedDate && (
                    <span className="ml-1 font-semibold text-late">
                      逾期 {daysLate(r.expectedDate, t)} 天
                    </span>
                  )}
                </dd>
                <dt className="text-muted-foreground">排期版本</dt>
                <dd className="num">
                  {r.release
                    ? `${r.release.name} · ${r.release.releaseDate}`
                    : r.status === "accepted"
                      ? "待排期"
                      : "—"}
                </dd>
                {activeAllocations.length > 0 && (
                  <>
                    <dt className="text-muted-foreground">开发团队</dt>
                    <dd>
                      {activeAllocations
                        .map((a) => `${a.devTeamName}${a.isPrimary ? "（主责）" : ""}`)
                        .join("、")}
                    </dd>
                  </>
                )}
                <dt className="text-muted-foreground">优先级</dt>
                <dd className="flex items-center gap-2">
                  <PriorityBadge
                    priority={r.confirmedPriority ?? r.suggestedPriority}
                    suggested={!r.confirmedPriority}
                  />
                  <span className="text-xs text-muted-foreground">
                    建议 {r.suggestedPriority} · <span className="num">{r.suggestedScore}</span>
                    {r.confirmedPriority &&
                      r.confirmedPriority !== r.suggestedPriority &&
                      "，RAT 已调整"}
                  </span>
                </dd>
                <dt className="text-muted-foreground">业务价值</dt>
                <dd>
                  <span className="num">{r.value}</span> · {VALUE_LABEL[r.value]}
                </dd>
                <dt className="text-muted-foreground">影响范围</dt>
                <dd>{IMPACT_LABEL[r.impact]}</dd>
                <dt className="text-muted-foreground">紧急程度</dt>
                <dd>{URGENCY_LABEL[r.urgency]}</dd>
                <dt className="text-muted-foreground">需求类型</dt>
                <dd>{REQUIREMENT_TYPE_LABEL[r.type]}</dd>
              </dl>
            </Card>

            {r.allocations.length > 0 && (
              <Card
                title="AtomGit Issue"
                extra={
                  <span className="text-xs text-muted-foreground">
                    {activeAllocations.some((a) => a.issueState === "pending")
                      ? "同步中"
                      : "已同步"}
                  </span>
                }
              >
                {r.parentIssueRepo && r.parentIssueNumber && (
                  <a
                    href={issueUrl(r.parentIssueRepo, r.parentIssueNumber)}
                    target="_blank"
                    rel="noreferrer"
                    className="mb-3 block text-sm text-primary"
                  >
                    {r.parentIssueRepo} #{r.parentIssueNumber}
                  </a>
                )}
                <p className="mb-2 text-sm text-muted-foreground">
                  共 <span className="num">{formatEffort(totalEffort)}</span> 人周 · 各团队子 Issue{" "}
                  <span className="num">
                    {closedCount} / {activeAllocations.length}
                  </span>{" "}
                  完成
                </p>
                <ul className="flex flex-col gap-2">
                  {r.allocations.map((a) => (
                    <li
                      key={a.id}
                      className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm ${a.active ? "" : "opacity-60"}`}
                    >
                      <span className="font-medium">{a.devTeamName}</span>
                      {a.issueNumber && a.issueRepo ? (
                        <a
                          href={issueUrl(a.issueRepo, a.issueNumber)}
                          target="_blank"
                          rel="noreferrer"
                          className="num text-primary"
                        >
                          #{a.issueNumber}
                        </a>
                      ) : null}
                      <span className="num text-xs text-muted-foreground">
                        {formatEffort(a.effort)} 人周
                      </span>
                      <span className="ml-auto text-xs">
                        {!a.active
                          ? "已移除"
                          : a.issueState === "closed"
                            ? "已完成"
                            : a.issueState === "open"
                              ? "开发中"
                              : "待创建"}
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="mt-3 text-xs leading-5 text-muted-foreground">
                  所有子 Issue 关闭且版本发布后，需求自动变为「已交付」。
                </p>
                {isRatOrAdmin && (
                  <div className="mt-3 flex gap-3">
                    <SyncButton requirementId={r.id} />
                    {activeAllocations[0]?.issueRepo && (
                      <a
                        href={`${atomgitConfig.webUrl}/${activeAllocations[0].issueRepo}/issues`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-sm text-primary"
                      >
                        在 AtomGit 打开 <ExternalLink className="size-3.5" aria-hidden />
                      </a>
                    )}
                  </div>
                )}
              </Card>
            )}

            <Card title="状态历史">
              <ol className="relative flex flex-col gap-4 border-l border-border pl-4">
                {r.events.map((e) => (
                  <li key={e.id} className="relative text-sm">
                    <span
                      aria-hidden
                      className="absolute top-1.5 -left-[21px] size-2.5 rounded-full border-2 border-card bg-primary"
                    />
                    <div className="font-medium">{describeEvent(e, releaseNames)}</div>
                    <div className="text-xs text-muted-foreground">
                      <span className="num">{formatDateTime(e.createdAt)}</span> ·{" "}
                      {e.actorName ?? "系统"}
                    </div>
                    {e.reason && (
                      <p className="mt-1 text-xs leading-5 whitespace-pre-wrap">{e.reason}</p>
                    )}
                  </li>
                ))}
              </ol>
            </Card>
          </aside>
        </div>
      </PageBody>
    </>
  );
}
