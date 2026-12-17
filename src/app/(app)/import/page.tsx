import { Download } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageBody, PageHeader, PageTitle } from "@/components/curia/page-header";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/format";
import { isLiaisonUser, requireUser } from "@/lib/auth/session";
import { recentImports } from "@/server/import";
import { listRequestingTeams } from "@/server/queries";
import { UploadForm } from "./upload-form";

// Per-user and session-dependent: see the note in (app)/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: "Excel 导入" };

export default async function ImportPage() {
  const user = await requireUser();
  const isAdmin = user.roles.includes("admin");
  if (!isAdmin && !isLiaisonUser(user)) notFound();
  const [allTeams, jobs] = await Promise.all([listRequestingTeams(), recentImports(user)]);
  const teams = isAdmin ? allTeams : user.teams.filter((t) => t.isLiaison);

  return (
    <>
      <PageHeader
        help="import"
        crumbs={[{ label: "工作台" }, { label: "Excel 导入" }]}
        actions={
          <Button asChild variant="outline" className="h-10">
            <a href="/api/import/template">
              <Download className="size-4" aria-hidden />
              下载导入模板
            </a>
          </Button>
        }
      />
      <PageBody>
        <PageTitle
          title="Excel 导入"
          description="批量导入团队需求。普通导入以「待接口人确认」进入列表；管理员导入历史台账时可按原状态导入。"
        />
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
          <section className="rounded-xl border bg-card p-6">
            <h2 className="mb-4 text-base font-semibold">1 · 上传文件</h2>
            <UploadForm teams={teams.map((t) => ({ id: t.id, name: t.name }))} />
          </section>
          <section className="rounded-xl border bg-card p-6">
            <h2 className="mb-3 text-base font-semibold">最近的导入</h2>
            {jobs.length === 0 ? (
              <p className="text-sm text-muted-foreground">还没有导入记录。</p>
            ) : (
              <ul className="flex flex-col gap-2 text-sm">
                {jobs.map((j) => (
                  <li key={j.id}>
                    <Link href={`/import/${j.id}`} className="font-medium text-primary">
                      {j.fileName}
                    </Link>
                    <div className="text-xs text-muted-foreground">
                      {formatDateTime(j.createdAt)} ·{" "}
                      {j.status === "done"
                        ? `已导入 ${j.result?.imported ?? 0} 条`
                        : j.status === "review"
                          ? "待确认"
                          : "待映射字段"}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </PageBody>
    </>
  );
}
