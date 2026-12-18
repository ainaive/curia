import type { Metadata } from "next";
import { ActionForm } from "@/components/curia/action-form";
import { PageBody, PageHeader, PageTitle } from "@/components/curia/page-header";
import { UserAvatar } from "@/components/curia/user-avatar";
import { Button } from "@/components/ui/button";
import { requireAdmin } from "@/lib/auth/session";
import { teamsWithMembers } from "@/server/planning-queries";
import {
  addTeamAliasAction,
  addMemberAction,
  createTeamAction,
  removeMemberAction,
  removeTeamAliasAction,
  renameTeamAction,
  toggleLiaisonAction,
} from "../actions";

// Per-user and session-dependent: see the note in (app)/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: "团队与接口人" };

const inputCls = "h-9 rounded-lg border border-input bg-card px-2.5 text-sm";

export default async function TeamsPage() {
  await requireAdmin();
  const teams = await teamsWithMembers();
  return (
    <>
      <PageHeader
        help="admin#团队与接口人"
        crumbs={[{ label: "管理" }, { label: "团队与接口人" }]}
      />
      <PageBody>
        <PageTitle
          title="团队与接口人"
          description="提出需求的团队及其成员。接口人负责确认或退回本团队提交的需求。团队别名用于 Excel 导入时识别同一团队的其他写法。成员需先用 AtomGit 登录一次 Curia。"
          actions={
            <ActionForm action={createTeamAction} className="flex gap-2">
              <label className="sr-only" htmlFor="new-team">
                团队名称
              </label>
              <input id="new-team" name="name" placeholder="新团队名称" className={inputCls} />
              <Button type="submit" className="h-9">
                新建团队
              </Button>
            </ActionForm>
          }
        />
        <div className="grid gap-4 lg:grid-cols-2">
          {teams.map((t) => (
            <section key={t.id} className="rounded-xl border bg-card p-5">
              <ActionForm
                action={renameTeamAction}
                resetOnSuccess={false}
                className="flex items-center gap-2"
              >
                <input type="hidden" name="id" value={t.id} />
                <label className="sr-only" htmlFor={`team-${t.id}`}>
                  团队名称
                </label>
                <input
                  id={`team-${t.id}`}
                  name="name"
                  defaultValue={t.name}
                  className="h-9 flex-1 rounded-lg border border-transparent bg-transparent px-1 text-base font-semibold hover:border-input focus:border-input"
                />
                <Button type="submit" variant="ghost" size="sm">
                  重命名
                </Button>
              </ActionForm>
              <div className="mt-3 flex flex-col gap-2 border-t pt-3">
                <div className="text-xs font-medium text-muted-foreground">导入别名</div>
                {t.aliases.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {t.aliases.map((a) => (
                      <ActionForm
                        key={a.id}
                        action={removeTeamAliasAction}
                        resetOnSuccess={false}
                        className="inline-flex items-center gap-1.5 rounded bg-subtle px-2 py-1 text-xs"
                      >
                        <input type="hidden" name="id" value={a.id} />
                        <span>{a.alias}</span>
                        <button
                          type="submit"
                          aria-label={`删除团队别名 ${a.alias}`}
                          className="text-muted-foreground hover:text-destructive"
                        >
                          ×
                        </button>
                      </ActionForm>
                    ))}
                  </div>
                )}
                <ActionForm
                  action={addTeamAliasAction}
                  className="flex flex-wrap items-center gap-2"
                >
                  <input type="hidden" name="teamId" value={t.id} />
                  <label className="sr-only" htmlFor={`alias-${t.id}`}>
                    团队别名
                  </label>
                  <input
                    id={`alias-${t.id}`}
                    name="alias"
                    placeholder="例如 openjiuwen社区"
                    className={inputCls}
                  />
                  <Button type="submit" variant="outline" size="sm" className="h-9">
                    添加别名
                  </Button>
                </ActionForm>
              </div>
              <ul className="mt-3 flex flex-col gap-2">
                {t.members.map((m) => (
                  <li key={m.userId} className="flex items-center gap-2 text-sm">
                    <UserAvatar name={m.name} size={26} />
                    <span className="font-medium">{m.name}</span>
                    <span className="text-muted-foreground">@{m.login}</span>
                    {m.isLiaison && (
                      <span className="rounded bg-[#EEF1FB] px-1.5 py-0.5 text-xs text-primary">
                        接口人
                      </span>
                    )}
                    <form action={toggleLiaisonAction} className="ml-auto">
                      <input type="hidden" name="teamId" value={t.id} />
                      <input type="hidden" name="userId" value={m.userId} />
                      <input type="hidden" name="value" value={String(!m.isLiaison)} />
                      <Button type="submit" variant="ghost" size="sm">
                        {m.isLiaison ? "取消接口人" : "设为接口人"}
                      </Button>
                    </form>
                    <form action={removeMemberAction}>
                      <input type="hidden" name="teamId" value={t.id} />
                      <input type="hidden" name="userId" value={m.userId} />
                      <Button type="submit" variant="ghost" size="sm" className="text-destructive">
                        移除
                      </Button>
                    </form>
                  </li>
                ))}
                {t.members.length === 0 && (
                  <li className="text-sm text-muted-foreground">暂无成员。</li>
                )}
              </ul>
              <ActionForm
                action={addMemberAction}
                className="mt-4 flex flex-wrap items-center gap-2 border-t pt-4"
              >
                <input type="hidden" name="teamId" value={t.id} />
                <label className="sr-only" htmlFor={`login-${t.id}`}>
                  AtomGit 用户名
                </label>
                <input
                  id={`login-${t.id}`}
                  name="login"
                  placeholder="AtomGit 用户名"
                  className={inputCls}
                />
                <label className="flex items-center gap-1.5 text-sm">
                  <input type="checkbox" name="isLiaison" className="size-4 accent-primary" />
                  接口人
                </label>
                <Button type="submit" variant="outline" size="sm" className="h-9">
                  添加成员
                </Button>
              </ActionForm>
            </section>
          ))}
        </div>
      </PageBody>
    </>
  );
}
