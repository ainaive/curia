import type { Metadata } from "next";
import { ActionForm } from "@/components/curia/action-form";
import { PageBody, PageHeader, PageTitle } from "@/components/curia/page-header";
import { UserAvatar } from "@/components/curia/user-avatar";
import { Button } from "@/components/ui/button";
import { requireAdmin } from "@/lib/auth/session";
import { communitiesWithMembers } from "@/server/planning-queries";
import { listProductLines } from "@/server/queries";
import {
  addCommunityAliasAction,
  addMemberAction,
  createCommunityAction,
  removeMemberAction,
  removeCommunityAliasAction,
  renameCommunityAction,
  setCommunityProductLineAction,
  toggleLiaisonAction,
} from "../actions";

// Per-user and session-dependent: see the note in (app)/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: "社区与接口人" };

const inputCls = "h-9 rounded-lg border border-input bg-card px-2.5 text-sm";

export default async function CommunitiesPage() {
  await requireAdmin();
  const [teams, productLines] = await Promise.all([communitiesWithMembers(), listProductLines()]);
  return (
    <>
      <PageHeader
        help="admin#社区与接口人"
        crumbs={[{ label: "管理" }, { label: "社区与接口人" }]}
      />
      <PageBody>
        <PageTitle
          title="社区与接口人"
          description="提出需求的社区及其成员，每个社区属于一条产品线。接口人负责确认或退回本社区提交的需求。社区别名用于 Excel 导入时识别同一社区的其他写法。成员需先用 AtomGit 登录一次 Curia。"
          actions={
            <ActionForm action={createCommunityAction} className="flex gap-2">
              <label className="sr-only" htmlFor="new-team">
                社区名称
              </label>
              <input id="new-team" name="name" placeholder="新社区名称" className={inputCls} />
              <label className="sr-only" htmlFor="new-team-line">
                所属产品线
              </label>
              <select
                id="new-team-line"
                name="productLineId"
                defaultValue={productLines[0]?.id}
                className={inputCls}
              >
                {productLines.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <Button type="submit" className="h-9">
                新建社区
              </Button>
            </ActionForm>
          }
        />
        <div className="grid gap-4 lg:grid-cols-2">
          {teams.map((t) => (
            <section key={t.id} className="rounded-xl border bg-card p-5">
              <ActionForm
                action={renameCommunityAction}
                resetOnSuccess={false}
                className="flex items-center gap-2"
              >
                <input type="hidden" name="id" value={t.id} />
                <label className="sr-only" htmlFor={`team-${t.id}`}>
                  社区名称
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
              <ActionForm
                action={setCommunityProductLineAction}
                resetOnSuccess={false}
                className="mt-2 flex items-center gap-2 text-sm"
              >
                <input type="hidden" name="id" value={t.id} />
                <label className="sr-only" htmlFor={`line-${t.id}`}>
                  所属产品线
                </label>
                <span className="text-xs text-muted-foreground">产品线</span>
                <select
                  id={`line-${t.id}`}
                  name="productLineId"
                  defaultValue={t.productLineId}
                  className={inputCls}
                >
                  {productLines.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <Button type="submit" variant="ghost" size="sm">
                  保存
                </Button>
              </ActionForm>
              <div className="mt-3 flex flex-col gap-2 border-t pt-3">
                <div className="text-xs font-medium text-muted-foreground">社区别名</div>
                {t.aliases.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {t.aliases.map((a) => (
                      <ActionForm
                        key={a.id}
                        action={removeCommunityAliasAction}
                        resetOnSuccess={false}
                        className="inline-flex items-center gap-1.5 rounded bg-subtle px-2 py-1 text-xs"
                      >
                        <input type="hidden" name="id" value={a.id} />
                        <span>{a.alias}</span>
                        <button
                          type="submit"
                          aria-label={`删除社区别名 ${a.alias}`}
                          className="text-muted-foreground hover:text-destructive"
                        >
                          ×
                        </button>
                      </ActionForm>
                    ))}
                  </div>
                )}
                <ActionForm
                  action={addCommunityAliasAction}
                  className="flex flex-wrap items-center gap-2"
                >
                  <input type="hidden" name="communityId" value={t.id} />
                  <label className="sr-only" htmlFor={`alias-${t.id}`}>
                    社区别名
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
                      <input type="hidden" name="communityId" value={t.id} />
                      <input type="hidden" name="userId" value={m.userId} />
                      <input type="hidden" name="value" value={String(!m.isLiaison)} />
                      <Button type="submit" variant="ghost" size="sm">
                        {m.isLiaison ? "取消接口人" : "设为接口人"}
                      </Button>
                    </form>
                    <form action={removeMemberAction}>
                      <input type="hidden" name="communityId" value={t.id} />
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
                <input type="hidden" name="communityId" value={t.id} />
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
