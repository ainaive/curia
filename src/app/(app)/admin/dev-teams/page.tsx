import { desc } from "drizzle-orm";
import type { Metadata } from "next";
import { ActionForm } from "@/components/curia/action-form";
import { PageBody, PageHeader, PageTitle } from "@/components/curia/page-header";
import { Button } from "@/components/ui/button";
import { db } from "@/db";
import { devTeam } from "@/db/schema";
import { requireAdmin } from "@/lib/auth/session";
import { archiveDevTeamAction, saveDevTeamAction } from "../actions";

// Per-user and session-dependent: see the note in (app)/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: "开发团队" };

const inputCls = "h-9 rounded-lg border border-input bg-card px-2.5 text-sm";

function DevTeamFields({ team }: { team?: typeof devTeam.$inferSelect }) {
  const id = team?.id ?? "new";
  return (
    <>
      {team && <input type="hidden" name="id" value={team.id} />}
      <label className="sr-only" htmlFor={`name-${id}`}>
        团队名称
      </label>
      <input
        id={`name-${id}`}
        name="name"
        defaultValue={team?.name}
        placeholder="团队名称"
        className={`${inputCls} w-32`}
      />
      <label className="sr-only" htmlFor={`repo-${id}`}>
        AtomGit 仓库
      </label>
      <input
        id={`repo-${id}`}
        name="repo"
        defaultValue={team ? `${team.repoOwner}/${team.repoName}` : ""}
        placeholder="owner/repo"
        className={`${inputCls} w-56`}
      />
      <label
        className="flex items-center gap-1 text-sm text-muted-foreground"
        htmlFor={`cap-${id}`}
      >
        容量
        <input
          id={`cap-${id}`}
          name="capacity"
          type="number"
          step="0.5"
          min="0.5"
          defaultValue={team?.capacityPerRelease ?? 10}
          className={`${inputCls} w-20`}
        />
        人周/版本
      </label>
    </>
  );
}

export default async function DevTeamsPage() {
  await requireAdmin();
  const teams = await db.select().from(devTeam).orderBy(desc(devTeam.archived), devTeam.name);
  return (
    <>
      <PageHeader help="admin#开发团队" crumbs={[{ label: "管理" }, { label: "开发团队" }]} />
      <PageBody>
        <PageTitle
          title="开发团队"
          description="排期时按开发团队拆分工作量；每个团队的子 Issue 创建在其 AtomGit 仓库中，容量用于负载计算。"
        />
        <section className="rounded-xl border bg-card p-5">
          <h2 className="mb-3 text-sm font-semibold">新增开发团队</h2>
          <ActionForm action={saveDevTeamAction} className="flex flex-wrap items-center gap-2">
            <DevTeamFields />
            <Button type="submit" className="h-9">
              新增
            </Button>
          </ActionForm>
        </section>
        <ul className="flex flex-col gap-2">
          {teams.map((t) => (
            <li
              key={t.id}
              className={`rounded-xl border bg-card p-4 ${t.archived ? "opacity-60" : ""}`}
            >
              <div className="flex flex-wrap items-center gap-2">
                <ActionForm
                  action={saveDevTeamAction}
                  resetOnSuccess={false}
                  className="flex flex-wrap items-center gap-2"
                >
                  <DevTeamFields team={t} />
                  <Button type="submit" variant="outline" size="sm" className="h-9">
                    保存
                  </Button>
                </ActionForm>
                <form action={archiveDevTeamAction} className="ml-auto">
                  <input type="hidden" name="id" value={t.id} />
                  <input type="hidden" name="archived" value={String(!t.archived)} />
                  <Button type="submit" variant="ghost" size="sm">
                    {t.archived ? "恢复" : "停用"}
                  </Button>
                </form>
              </div>
            </li>
          ))}
        </ul>
      </PageBody>
    </>
  );
}
