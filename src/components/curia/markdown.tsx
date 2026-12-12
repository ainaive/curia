import ReactMarkdown from "react-markdown";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/utils";

/**
 * User-authored Markdown (descriptions, comments). Sanitised: raw HTML in the
 * source is dropped, so a requirement can't inject script into the page.
 */
export function Markdown({ source, className }: { source: string; className?: string }) {
  return (
    <div className={cn("markdown text-sm leading-6", className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeSanitize]}>
        {source}
      </ReactMarkdown>
    </div>
  );
}
