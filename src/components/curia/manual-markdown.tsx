import Link from "next/link";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { rehypeHeadingIds, rewriteManualHref } from "@/lib/manual/chapters";
import { cn } from "@/lib/utils";

const components: Components = {
  a: ({ href, children }) => {
    const target = rewriteManualHref(href ?? "");
    if (target.startsWith("/")) return <Link href={target}>{children}</Link>;
    if (target.startsWith("#")) return <a href={target}>{children}</a>;
    return (
      <a href={target} target="_blank" rel="noreferrer">
        {children}
      </a>
    );
  },
  table: ({ children }) => (
    <div className="overflow-x-auto">
      <table>{children}</table>
    </div>
  ),
};

/**
 * The manual's Markdown (docs/manual), which comes from the repo rather than
 * from users. Raw HTML is still not rendered (no rehype-raw); headings get
 * GitHub-style ids and chapter links become /help routes. User-authored
 * Markdown uses the sanitised <Markdown> instead.
 */
export function ManualMarkdown({ source, className }: { source: string; className?: string }) {
  return (
    <div className={cn("markdown manual text-sm leading-7", className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeHeadingIds]}
        components={components}
      >
        {source}
      </ReactMarkdown>
    </div>
  );
}
