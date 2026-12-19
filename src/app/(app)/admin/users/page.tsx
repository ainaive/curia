import type { Metadata } from "next";
import { ActionForm } from "@/components/curia/action-form";
import { PageBody, PageHeader, PageTitle } from "@/components/curia/page-header";
import { UserAvatar } from "@/components/curia/user-avatar";
import { Button } from "@/components/ui/button";
import { ROLE_LABEL, ROLES } from "@/domain/model";
import { formatDate } from "@/lib/format";
import { requireAdmin } from "@/lib/auth/session";
import { usersWithTeams } from "@/server/planning-queries";
import { setRolesAction } from "../actions";

// Per-user and session-dependent: see the note in (app)/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: "用户与角色" };

export default async function UsersPage() {
  await requireAdmin();
  const users = await usersWithTeams();
  return (
    <>
      <PageHeader help="admin#用户与角色" crumbs={[{ label: "管理" }, { label: "用户与角色" }]} />
      <PageBody>
        <PageTitle
          title="用户与角色"
          description="用户在首次用 AtomGit 登录时创建。RAT 成员可评审与排期，RAT 主持人另会收到申诉通知；管理员管理社区与系统设置。"
        />
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-b bg-subtle text-left text-xs text-muted-foreground [&>th]:px-4 [&>th]:py-2.5 [&>th]:font-medium">
                <th className="!pl-5">用户</th>
                <th>所属社区</th>
                <th>加入时间</th>
                <th>角色</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id} className="border-b last:border-0 [&>td]:px-4 [&>td]:py-2.5">
                  <td className="!pl-5">
                    <span className="flex items-center gap-2">
                      <UserAvatar name={u.name} size={26} />
                      <span className="font-medium">{u.name}</span>
                      <span className="text-muted-foreground">@{u.login}</span>
                    </span>
                  </td>
                  <td>
                    {u.teams
                      .map((t) => `${t.communityName}${t.isLiaison ? "（接口人）" : ""}`)
                      .join("、") || "—"}
                  </td>
                  <td className="num text-muted-foreground">{formatDate(u.createdAt)}</td>
                  <td>
                    <ActionForm
                      action={setRolesAction}
                      resetOnSuccess={false}
                      className="flex flex-wrap items-center gap-3"
                    >
                      <input type="hidden" name="userId" value={u.id} />
                      {ROLES.map((r) => (
                        <label key={r} className="flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            name="roles"
                            value={r}
                            defaultChecked={u.roles.includes(r)}
                            className="size-4 accent-primary"
                          />
                          {ROLE_LABEL[r]}
                        </label>
                      ))}
                      <Button type="submit" variant="outline" size="sm">
                        保存
                      </Button>
                    </ActionForm>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </PageBody>
    </>
  );
}
