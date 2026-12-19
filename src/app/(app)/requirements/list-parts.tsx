import Link from "next/link";
import { PriorityBadge, StatusChip } from "@/components/curia/status-chip";
import { PRIORITIES, STATUSES, STATUS_LABEL, type Status } from "@/domain/model";
import { daysLate, isOverdue } from "@/domain/workflow";
import { formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";
import { PAGE_SIZE, today, type ListFilters, type ListRow, type ListTab } from "@/server/queries";

const TAB_LABEL: Record<ListTab, string> = {
  all: "全部",
  mine: "我提交的",
  team: "我的社区",
  confirm: "待我确认",
  review: "待评审",
  overdue: "已逾期",
};

/** Builds a list URL from the current filters with some keys replaced. */
export function listHref(f: ListFilters, patch: Partial<Record<string, string | null>>): string {
  const params = new URLSearchParams();
  const base: Record<string, string | null> = {
    tab: f.tab === "all" ? null : f.tab,
    status: f.status.join(",") || null,
    team: f.communityId,
    product: f.productLineId,
    devTeam: f.devTeamId,
    priority: f.priority,
    q: f.q || null,
    from: f.from,
    to: f.to,
    sort: f.sort === "updated" ? null : f.sort,
    page: f.page > 1 ? String(f.page) : null,
  };
  for (const [k, v] of Object.entries({ ...base, ...patch })) if (v) params.set(k, v);
  const qs = params.toString();
  return qs ? `/requirements?${qs}` : "/requirements";
}

export function QuickTabs({
  filters,
  counts,
  tabs,
}: {
  filters: ListFilters;
  counts: Record<ListTab, number>;
  tabs: ListTab[];
}) {
  return (
    <nav aria-label="快捷筛选" className="flex flex-wrap gap-6 border-b">
      {tabs.map((tab) => {
        const active = filters.tab === tab;
        return (
          <Link
            key={tab}
            href={listHref(filters, { tab: tab === "all" ? null : tab, page: null })}
            aria-current={active ? "page" : undefined}
            className={cn(
              "inline-flex h-10 items-center gap-1.5 border-b-2 border-transparent px-1 text-sm text-muted-foreground no-underline hover:text-foreground",
              active && "border-primary font-semibold text-foreground",
            )}
          >
            {TAB_LABEL[tab]}
            <span className="num rounded-full bg-hairline px-1.5 text-xs font-medium text-[#475569]">
              {counts[tab]}
            </span>
          </Link>
        );
      })}
    </nav>
  );
}

const selectCls =
  "h-9 rounded-lg border border-input bg-card px-2.5 text-[13px] text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function FilterBar({
  filters,
  teams,
  productLines,
  devTeams,
}: {
  filters: ListFilters;
  teams: { id: string; name: string }[];
  productLines: { id: string; name: string }[];
  devTeams: { id: string; name: string }[];
}) {
  return (
    <form action="/requirements" className="flex flex-wrap items-center gap-2" aria-label="筛选">
      {filters.tab !== "all" && <input type="hidden" name="tab" value={filters.tab} />}
      {filters.q && <input type="hidden" name="q" value={filters.q} />}
      <label className="sr-only" htmlFor="f-status">
        状态
      </label>
      <select
        id="f-status"
        name="status"
        defaultValue={filters.status[0] ?? ""}
        className={selectCls}
      >
        <option value="">状态：全部</option>
        {STATUSES.filter((s: Status) => s !== "draft").map((s) => (
          <option key={s} value={s}>
            {STATUS_LABEL[s]}
          </option>
        ))}
      </select>
      <label className="sr-only" htmlFor="f-team">
        提出社区
      </label>
      <select
        id="f-team"
        name="team"
        defaultValue={filters.communityId ?? ""}
        className={selectCls}
      >
        <option value="">提出社区：全部</option>
        {teams.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
      </select>
      <label className="sr-only" htmlFor="f-product">
        产品线
      </label>
      <select
        id="f-product"
        name="product"
        defaultValue={filters.productLineId ?? ""}
        className={selectCls}
      >
        <option value="">产品线：全部</option>
        {productLines.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      <label className="sr-only" htmlFor="f-dev">
        开发团队
      </label>
      <select
        id="f-dev"
        name="devTeam"
        defaultValue={filters.devTeamId ?? ""}
        className={selectCls}
      >
        <option value="">开发团队：全部</option>
        {devTeams.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
      </select>
      <label className="sr-only" htmlFor="f-pri">
        优先级
      </label>
      <select
        id="f-pri"
        name="priority"
        defaultValue={filters.priority ?? ""}
        className={selectCls}
      >
        <option value="">优先级：全部</option>
        {PRIORITIES.map((p) => (
          <option key={p} value={p}>
            {p}
          </option>
        ))}
      </select>
      <span className="flex items-center gap-1 text-[13px] text-muted-foreground">
        期望交付
        <input
          type="date"
          name="from"
          aria-label="期望交付起"
          defaultValue={filters.from ?? ""}
          className={selectCls}
        />
        ~
        <input
          type="date"
          name="to"
          aria-label="期望交付止"
          defaultValue={filters.to ?? ""}
          className={selectCls}
        />
      </span>
      <label className="sr-only" htmlFor="f-sort">
        排序
      </label>
      <select id="f-sort" name="sort" defaultValue={filters.sort} className={selectCls}>
        <option value="updated">排序：最近更新</option>
        <option value="created">排序：最新提交</option>
        <option value="priority">排序：优先级</option>
        <option value="expected">排序：期望交付</option>
        <option value="plusone">排序：+1 最多</option>
      </select>
      <button
        type="submit"
        className="h-9 rounded-lg bg-primary px-3 text-[13px] font-medium text-primary-foreground hover:bg-primary-hover"
      >
        筛选
      </button>
      <Link
        href={filters.tab === "all" ? "/requirements" : `/requirements?tab=${filters.tab}`}
        className="text-[13px] text-primary"
      >
        清空
      </Link>
    </form>
  );
}

function ExpectedCell({ row }: { row: ListRow }) {
  if (!row.expectedDate) return <span className="text-muted-foreground">—</span>;
  const t = today();
  if (isOverdue(row.expectedDate, row.status, t)) {
    return (
      <span className="num">
        {row.expectedDate}
        <span className="font-semibold text-late"> · 逾期 {daysLate(row.expectedDate, t)} 天</span>
      </span>
    );
  }
  return <span className="num">{row.expectedDate}</span>;
}

export function RequirementTable({ rows, selectable }: { rows: ListRow[]; selectable?: boolean }) {
  if (rows.length === 0) {
    return (
      <div className="rounded-xl border bg-card px-6 py-16 text-center text-sm text-muted-foreground">
        没有符合条件的需求。
      </div>
    );
  }
  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <table className="w-full min-w-[1040px] border-separate border-spacing-0 text-sm">
        <thead>
          <tr className="[&>th]:border-b [&>th]:bg-subtle [&>th]:px-3 [&>th]:py-2.5 [&>th]:text-left [&>th]:text-xs [&>th]:font-medium [&>th]:whitespace-nowrap [&>th]:text-muted-foreground">
            {selectable && (
              <th className="w-10 !pl-5">
                <span className="sr-only">选择</span>
              </th>
            )}
            <th className={cn(!selectable && "!pl-5")}>编号</th>
            <th>需求标题</th>
            <th>社区</th>
            <th>产品线</th>
            <th>状态</th>
            <th>优先级</th>
            <th>期望交付</th>
            <th>排期</th>
            <th className="text-right">+1</th>
            <th>更新</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.id}
              className="[&:last-child>td]:border-b-0 [&>td]:border-b [&>td]:border-hairline [&>td]:px-3 [&>td]:py-3 hover:[&>td]:bg-subtle"
            >
              {selectable && (
                <td className="!pl-5">
                  <input
                    type="checkbox"
                    name="ids"
                    value={row.id}
                    aria-label={`选择 ${row.code}`}
                    className="size-4 accent-primary"
                  />
                </td>
              )}
              <td
                className={cn(
                  "num whitespace-nowrap text-muted-foreground",
                  !selectable && "!pl-5",
                )}
              >
                {row.code}
              </td>
              <td className="max-w-[360px]">
                <Link
                  href={`/requirements/${row.code}`}
                  className="font-medium text-foreground no-underline hover:text-primary hover:underline"
                >
                  {row.title}
                </Link>
              </td>
              <td className="whitespace-nowrap">{row.communityName}</td>
              <td className="whitespace-nowrap">{row.productLineName ?? "—"}</td>
              <td>
                <StatusChip status={row.status} />
              </td>
              <td>
                <PriorityBadge priority={row.priority} suggested={!row.priorityConfirmed} />
              </td>
              <td className="whitespace-nowrap">
                <ExpectedCell row={row} />
              </td>
              <td className="whitespace-nowrap">
                {row.releaseName ?? (row.status === "accepted" ? "待排期" : "—")}
              </td>
              <td className="num text-right">{row.plusOneCount}</td>
              <td className="whitespace-nowrap text-muted-foreground">
                {formatRelative(row.updatedAt)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Pagination({ filters, total }: { filters: ListFilters; total: number }) {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (pages <= 1) return null;
  const start = (filters.page - 1) * PAGE_SIZE + 1;
  const end = Math.min(total, filters.page * PAGE_SIZE);
  const link = (page: number, label: string, disabled = false) =>
    disabled ? (
      <span className="flex h-8 min-w-8 items-center justify-center rounded-md px-2 text-muted-foreground/50">
        {label}
      </span>
    ) : (
      <Link
        href={listHref(filters, { page: page > 1 ? String(page) : null })}
        aria-current={page === filters.page ? "page" : undefined}
        className={cn(
          "flex h-8 min-w-8 items-center justify-center rounded-md px-2 text-foreground no-underline hover:bg-accent",
          page === filters.page && "bg-primary text-primary-foreground hover:bg-primary",
        )}
      >
        {label}
      </Link>
    );
  const around = [...new Set([1, filters.page - 1, filters.page, filters.page + 1, pages])]
    .filter((p) => p >= 1 && p <= pages)
    .sort((a, b) => a - b);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
      <span>
        第 {start}–{end} 条，共 {total} 条
      </span>
      <nav aria-label="分页" className="flex items-center gap-1">
        {link(filters.page - 1, "‹", filters.page === 1)}
        {around.map((p, i) => (
          <span key={p} className="flex items-center gap-1">
            {i > 0 && p - around[i - 1] > 1 && <span>…</span>}
            {link(p, String(p))}
          </span>
        ))}
        {link(filters.page + 1, "›", filters.page === pages)}
      </nav>
    </div>
  );
}
