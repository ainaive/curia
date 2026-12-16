import Link from "next/link";
import { ManualMarkdown } from "@/components/curia/manual-markdown";
import { PageBody, PageHeader } from "@/components/curia/page-header";
import {
  extractHeadings,
  manualHref,
  MANUAL_CHAPTERS,
  MANUAL_GROUPS,
  type ManualChapter,
} from "@/lib/manual/chapters";
import { cn } from "@/lib/utils";
import { MANUAL_SOURCE } from "./content";
import { ScrollToHash } from "./scroll-to-hash";

/** One manual chapter: chapter list, the chapter itself, and its table of contents. */
export function ChapterView({ chapter }: { chapter: ManualChapter }) {
  const source = MANUAL_SOURCE[chapter.slug];
  const toc = extractHeadings(source).filter((h) => h.depth === 2);
  return (
    <>
      <PageHeader
        crumbs={
          chapter.slug === ""
            ? [{ label: "帮助" }]
            : [{ label: "帮助", href: "/help" }, { label: chapter.title }]
        }
      />
      <PageBody>
        <div className="grid items-start gap-6 lg:grid-cols-[208px_minmax(0,1fr)] xl:grid-cols-[208px_minmax(0,1fr)_200px]">
          <nav
            aria-label="手册章节"
            className="flex flex-col gap-4 max-lg:flex-row max-lg:flex-wrap lg:sticky lg:top-6"
          >
            {MANUAL_GROUPS.map((group) => (
              <div key={group} className="flex flex-col gap-0.5 max-lg:flex-row max-lg:flex-wrap">
                <div className="px-3 pb-1 text-xs text-muted-foreground max-lg:hidden">{group}</div>
                {MANUAL_CHAPTERS.filter((c) => c.group === group).map((c) => (
                  <Link
                    key={c.slug}
                    href={manualHref(c.slug)}
                    aria-current={c.slug === chapter.slug ? "page" : undefined}
                    className={cn(
                      "rounded-lg px-3 py-1.5 text-sm text-foreground no-underline hover:bg-muted",
                      c.slug === chapter.slug && "bg-muted font-medium text-primary",
                    )}
                  >
                    {c.title}
                  </Link>
                ))}
              </div>
            ))}
          </nav>
          <article className="min-w-0 rounded-xl border bg-card p-8 max-sm:p-5">
            <ManualMarkdown source={source} />
            <ScrollToHash />
          </article>
          {toc.length > 1 && (
            <nav aria-label="本页目录" className="sticky top-6 hidden flex-col gap-1 xl:flex">
              <div className="pb-1 text-xs text-muted-foreground">本页目录</div>
              {toc.map((h) => (
                <a
                  key={h.id}
                  href={`#${h.id}`}
                  className="text-sm text-muted-foreground no-underline hover:text-primary"
                >
                  {h.text}
                </a>
              ))}
            </nav>
          )}
        </div>
      </PageBody>
    </>
  );
}
