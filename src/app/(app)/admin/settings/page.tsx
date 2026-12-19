import type { Metadata } from "next";
import { ActionForm } from "@/components/curia/action-form";
import { PageBody, PageHeader, PageTitle } from "@/components/curia/page-header";
import { Button } from "@/components/ui/button";
import { atomgitConfig, siteUrl } from "@/lib/config";
import { formatDateTime } from "@/lib/format";
import { requireAdmin } from "@/lib/auth/session";
import { demoDataStatus } from "@/server/demo";
import { emailEnabled } from "@/server/notify";
import { syncHealth } from "@/server/planning-queries";
import { storageEnabled } from "@/storage/blob";
import {
  clearDemoAction,
  registerWebhooksAction,
  retryJobsAction,
  seedDemoAction,
} from "../actions";

// Per-user and session-dependent: see the note in (app)/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: "系统设置" };

function Row({ label, value, ok }: { label: string; value: React.ReactNode; ok?: boolean }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="flex items-center gap-2 break-all">
        {ok !== undefined && (
          <span
            aria-label={ok ? "已配置" : "未配置"}
            className={`inline-block size-2 flex-none rounded-full ${ok ? "bg-emerald-500" : "bg-amber-500"}`}
          />
        )}
        {value}
      </dd>
    </>
  );
}

export default async function SettingsPage() {
  await requireAdmin();
  const [health, demo] = await Promise.all([syncHealth(), demoDataStatus()]);
  const webhookUrl = `${siteUrl()}/api/webhooks/atomgit`;
  return (
    <>
      <PageHeader help="admin#系统设置" crumbs={[{ label: "管理" }, { label: "系统设置" }]} />
      <PageBody>
        <PageTitle
          title="系统设置"
          description="AtomGit 连接通过环境变量配置（见 .env.example），此页显示当前状态并提供维护操作。"
        />
        <div className="grid gap-4 lg:grid-cols-2">
          <section className="rounded-xl border bg-card p-5">
            <h2 className="mb-3 text-base font-semibold">AtomGit 连接</h2>
            <dl className="grid grid-cols-[140px_1fr] gap-x-3 gap-y-2 text-sm">
              <Row label="Web 地址" value={atomgitConfig.webUrl} />
              <Row label="API 地址" value={atomgitConfig.apiUrl} />
              <Row
                label="OAuth 应用"
                value={atomgitConfig.clientId || "未配置"}
                ok={Boolean(atomgitConfig.clientId)}
              />
              <Row
                label="登录组织"
                value={atomgitConfig.org || "未配置（生产环境将拒绝所有登录）"}
                ok={Boolean(atomgitConfig.org)}
              />
              <Row
                label="机器人令牌"
                value={atomgitConfig.botToken ? "已配置" : "未配置"}
                ok={Boolean(atomgitConfig.botToken)}
              />
              <Row label="汇总 Issue 仓库" value={atomgitConfig.parentRepo || "不创建汇总 Issue"} />
              <Row
                label="Webhook 密钥"
                value={atomgitConfig.webhookSecret ? "已配置" : "未配置"}
                ok={Boolean(atomgitConfig.webhookSecret)}
              />
              <Row label="Webhook 地址" value={<code className="text-xs">{webhookUrl}</code>} />
              <Row
                label="附件存储"
                value={storageEnabled() ? "Vercel Blob" : "未配置"}
                ok={storageEnabled()}
              />
              <Row
                label="邮件通知"
                value={emailEnabled() ? "Resend" : "仅站内通知"}
                ok={emailEnabled()}
              />
            </dl>
            <ActionForm
              action={registerWebhooksAction}
              className="mt-4 flex flex-wrap items-center gap-3"
            >
              <Button type="submit" variant="outline">
                为开发团队仓库注册 Webhook
              </Button>
              <span className="text-xs text-muted-foreground">
                只订阅 Issue 事件，已注册的仓库会跳过。
              </span>
            </ActionForm>
          </section>

          <section className="rounded-xl border bg-card p-5">
            <h2 className="mb-3 text-base font-semibold">同步任务</h2>
            <p className="text-sm">
              待执行 <b className="num">{health.counts.pending ?? 0}</b> · 执行中{" "}
              <b className="num">{health.counts.running ?? 0}</b> · 已完成{" "}
              <b className="num">{health.counts.done ?? 0}</b> · 失败{" "}
              <b className="num text-late">{health.counts.failed ?? 0}</b>
            </p>
            <ActionForm action={retryJobsAction} className="mt-3">
              <Button type="submit" variant="outline" size="sm">
                重试失败任务并立即执行
              </Button>
            </ActionForm>
            {health.jobs.length > 0 && (
              <ul className="mt-4 flex flex-col gap-2 text-xs">
                {health.jobs.map((j) => (
                  <li key={j.id} className="rounded-lg border p-2">
                    <div className="flex gap-2">
                      <b>{j.kind}</b>
                      <span className="text-muted-foreground">
                        {j.status} · 第 {j.attempts} 次
                      </span>
                      <span className="num ml-auto text-muted-foreground">
                        {formatDateTime(j.updatedAt)}
                      </span>
                    </div>
                    {j.lastError && (
                      <p className="mt-1 break-all text-destructive">{j.lastError}</p>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <h3 className="mt-5 mb-2 text-sm font-semibold">最近的 Webhook</h3>
            {health.deliveries.length === 0 ? (
              <p className="text-xs text-muted-foreground">尚未收到 Webhook。</p>
            ) : (
              <ul className="flex flex-col gap-1 text-xs">
                {health.deliveries.map((d) => (
                  <li key={d.id} className="flex gap-2">
                    <span className="num text-muted-foreground">
                      {formatDateTime(d.receivedAt)}
                    </span>
                    <span>{d.repo ?? "未知仓库"}</span>
                    {d.issueNumber && <span>#{d.issueNumber}</span>}
                    <span className="text-muted-foreground">{d.event}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-xl border bg-card p-5 lg:col-span-2">
            <h2 className="mb-1 text-base font-semibold">演示数据</h2>
            <p className="text-sm text-muted-foreground">
              生成 1 条演示产品线、4 个「（演示）」社区、10 位演示成员（无法登录，不发邮件）、2
              个演示版本和 17 条覆盖各状态的需求，最多推进到「已接受」，不会写入
              AtomGit。所有登录用户都能看到这些数据。
            </p>
            <p className="mt-3 text-sm">
              {demo.present ? (
                <>
                  当前已有演示数据：<b className="num">{demo.teams}</b> 个社区 ·{" "}
                  <b className="num">{demo.requirements}</b> 条需求
                </>
              ) : (
                "当前没有演示数据。"
              )}
            </p>
            <div className="mt-3 flex flex-wrap items-start gap-6">
              <ActionForm action={seedDemoAction}>
                <Button type="submit" variant="outline" disabled={demo.present}>
                  生成演示数据
                </Button>
              </ActionForm>
              {/* Always mounted (only disabled) so its success toast survives the refresh. */}
              <ActionForm action={clearDemoAction} className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    name="confirm"
                    required
                    disabled={!demo.present}
                    className="size-4"
                  />
                  同时删除演示社区下的所有需求（包括你在其中提交的）
                </label>
                <Button type="submit" variant="destructive" disabled={!demo.present}>
                  清除演示数据
                </Button>
              </ActionForm>
            </div>
            <p className="mt-3 text-xs leading-5 text-muted-foreground">
              想体验 RAT 评审：在「用户」页为自己加上 RAT
              成员或主持人角色。想体验排期：先在「开发团队」页添加一个指向真实仓库的团队，排期后会在该仓库创建
              Issue（清除演示数据不会删除已创建的 Issue）。
            </p>
          </section>
        </div>
      </PageBody>
    </>
  );
}
