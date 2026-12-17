import { Download } from "lucide-react";
import type { Metadata } from "next";
import { PageBody, PageHeader, PageTitle } from "@/components/curia/page-header";
import { Button } from "@/components/ui/button";
import { isLiaisonUser, isRatUser, requireUser } from "@/lib/auth/session";
import {
  listDevTeams,
  listProductLines,
  listRequestingTeams,
  listRequirements,
  parseListFilters,
  type ListTab,
} from "@/server/queries";
import { bulkConfirm } from "./actions";
import { FilterBar, Pagination, QuickTabs, RequirementTable, listHref } from "./list-parts";

// Per-user and session-dependent: see the note in (app)/layout.tsx.
export const instant = false;

export const metadata: Metadata = { title: "需求列表" };

export default async function RequirementsPage(props: PageProps<"/requirements">) {
  const [user, params] = await Promise.all([requireUser(), props.searchParams]);
  const filters = parseListFilters(params);
  const [{ rows, total, counts }, teams, productLines, devTeams] = await Promise.all([
    listRequirements(user, filters),
    listRequestingTeams(),
    listProductLines(),
    listDevTeams(),
  ]);

  const tabs: ListTab[] = ["all", "mine", "team"];
  if (isLiaisonUser(user)) tabs.push("confirm");
  if (isRatUser(user)) tabs.push("review");
  tabs.push("overdue");

  const bulk = filters.tab === "confirm" && isLiaisonUser(user) && rows.length > 0;
  const exportHref = listHref(filters, { page: null }).replace("/requirements", "/api/export");

  return (
    <>
      <PageHeader help="submit#需求列表" crumbs={[{ label: "工作台" }, { label: "需求列表" }]} />
      <PageBody>
        <PageTitle
          title="需求列表"
          description={
            <>
              筛选结果 <span className="num">{total}</span> 条 / 共{" "}
              <span className="num">{counts.all}</span> 条
            </>
          }
          actions={
            <Button asChild variant="outline" className="h-10">
              <a href={exportHref}>
                <Download className="size-4" aria-hidden />
                导出 Excel
              </a>
            </Button>
          }
        />
        <QuickTabs filters={filters} counts={counts} tabs={tabs} />
        <FilterBar
          filters={filters}
          teams={teams}
          productLines={productLines}
          devTeams={devTeams}
        />
        {bulk ? (
          <form action={bulkConfirm} className="flex flex-col gap-3">
            <div className="flex items-center gap-3 rounded-lg bg-[#EEF1FB] px-4 py-2.5 text-sm">
              勾选需求后可批量确认，确认后进入 RAT 待评审池。
              <Button type="submit" size="sm" className="ml-auto">
                确认所选需求
              </Button>
            </div>
            <RequirementTable rows={rows} selectable />
          </form>
        ) : (
          <RequirementTable rows={rows} />
        )}
        <Pagination filters={filters} total={total} />
      </PageBody>
    </>
  );
}
