import { CircleHelp, Plus, Search } from "lucide-react";
import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { findChapter, manualHref, type ManualTarget } from "@/lib/manual/chapters";

export interface Crumb {
  label: string;
  href?: string;
}

/**
 * The white top bar from the design: breadcrumb, global search, an optional
 * link to this page's manual chapter, and the submit button.
 */
export function PageHeader({
  crumbs,
  actions,
  help,
}: {
  crumbs: Crumb[];
  actions?: ReactNode;
  /** Manual chapter (optionally `chapter#heading`) explaining this page. */
  help?: ManualTarget;
}) {
  const helpTitle = help ? findChapter(help.split("#")[0])?.title : undefined;
  return (
    <header className="flex min-h-16 flex-wrap items-center gap-4 border-b bg-card px-8 py-3 max-sm:px-4">
      <nav aria-label="面包屑" className="text-sm text-muted-foreground">
        {crumbs.map((c, i) => (
          <Fragment key={`${c.label}-${i}`}>
            {i > 0 && " / "}
            {c.href ? (
              <Link href={c.href} className="text-muted-foreground no-underline hover:text-primary">
                {c.label}
              </Link>
            ) : (
              <span className="font-medium text-foreground">{c.label}</span>
            )}
          </Fragment>
        ))}
      </nav>
      <div className="flex-1" />
      <form action="/requirements" role="search" className="w-80 max-w-full">
        <label className="flex h-10 items-center gap-2 rounded-lg border bg-subtle px-3 text-muted-foreground">
          <Search className="size-4" aria-hidden />
          <input
            type="search"
            name="q"
            aria-label="搜索需求"
            placeholder="搜索编号、标题或团队"
            className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none"
          />
        </label>
      </form>
      {help && (
        <Link
          href={manualHref(help)}
          aria-label={`帮助：${helpTitle ?? "使用手册"}`}
          title="查看本页的使用说明"
          className="flex h-10 items-center gap-1.5 rounded-lg px-2.5 text-sm text-muted-foreground no-underline hover:bg-muted hover:text-primary"
        >
          <CircleHelp className="size-4" aria-hidden />
          <span className="max-sm:hidden">帮助</span>
        </Link>
      )}
      {actions ?? (
        <Button asChild className="h-10">
          <Link href="/requirements/new">
            <Plus className="size-4" aria-hidden />
            提交需求
          </Link>
        </Button>
      )}
    </header>
  );
}

/** Page body wrapper: the design's 28/32px padding and 1400px max width. */
export function PageBody({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-4 px-8 pt-7 pb-12 max-sm:px-4">
      {children}
    </div>
  );
}

export function PageTitle({
  title,
  description,
  actions,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl leading-8 font-bold">{title}</h1>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
