import { Plus, Search } from "lucide-react";
import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import { Button } from "@/components/ui/button";

export interface Crumb {
  label: string;
  href?: string;
}

/** The white top bar from the design: breadcrumb, global search and the submit button. */
export function PageHeader({ crumbs, actions }: { crumbs: Crumb[]; actions?: ReactNode }) {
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
