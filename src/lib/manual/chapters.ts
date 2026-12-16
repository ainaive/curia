/**
 * The in-app manual (/help): which chapters exist, and the helpers that turn
 * docs/manual/*.md into pages. The Markdown itself is bundled by
 * src/app/(app)/help/content.ts; this module stays free of it so Bun tests
 * can import it.
 *
 * Chapters link to each other with relative links (`./submit.md#谁可以编辑`)
 * so they read on GitHub too; `rewriteManualHref` turns those into /help
 * routes, and heading ids follow GitHub's anchor rules so one anchor works in
 * both places.
 */

export const MANUAL_GROUPS = ["使用指南", "按角色", "管理"] as const;
export type ManualGroup = (typeof MANUAL_GROUPS)[number];

/** In reading order. `slug: ""` is the index at /help (docs/manual/README.md). */
export const MANUAL_CHAPTERS = [
  { slug: "", title: "帮助中心", group: "使用指南" },
  { slug: "getting-started", title: "快速上手", group: "使用指南" },
  { slug: "submit", title: "提交与跟踪需求", group: "使用指南" },
  { slug: "statuses", title: "需求状态说明", group: "使用指南" },
  { slug: "notifications", title: "通知", group: "使用指南" },
  { slug: "faq", title: "常见问题", group: "使用指南" },
  { slug: "liaison", title: "接口人工作指南", group: "按角色" },
  { slug: "import", title: "Excel 导入", group: "按角色" },
  { slug: "review", title: "RAT 评审", group: "按角色" },
  { slug: "releases", title: "版本排期与交付", group: "按角色" },
  { slug: "admin", title: "管理员手册", group: "管理" },
] as const satisfies readonly { slug: string; title: string; group: ManualGroup }[];

export type ManualChapter = (typeof MANUAL_CHAPTERS)[number];
export type ManualSlug = ManualChapter["slug"];
/** What a page can link its help icon to: a chapter, optionally with a heading anchor. */
export type ManualTarget = Exclude<ManualSlug, ""> | `${Exclude<ManualSlug, "">}#${string}`;

export function findChapter(slug: string): ManualChapter | undefined {
  return MANUAL_CHAPTERS.find((c) => c.slug === slug);
}

/** File name under docs/manual/ for a chapter. */
export function chapterFile(slug: ManualSlug): string {
  return slug === "" ? "README.md" : `${slug}.md`;
}

/** App path for a chapter or help target, e.g. "/help/submit#谁可以编辑". */
export function manualHref(target: ManualSlug | ManualTarget): string {
  const [slug, anchor] = target.split("#", 2);
  return `/help${slug ? `/${slug}` : ""}${anchor ? `#${anchor}` : ""}`;
}

/**
 * The heading id a `location.hash` points at, or null when there is none or
 * it is malformed (`#%` makes decodeURIComponent throw).
 */
export function hashTarget(hash: string): string | null {
  try {
    return decodeURIComponent(hash.replace(/^#/, "")) || null;
  } catch {
    return null;
  }
}

const CHAPTER_LINK = /^(?:\.\/)?([a-z0-9-]+|README)\.md(#.*)?$/;

/**
 * Maps a link inside the manual to where it should go in the app. Chapter
 * links (`./x.md#a`, `x.md`) become /help routes; anchors and absolute URLs
 * are returned unchanged.
 */
export function rewriteManualHref(href: string): string {
  const m = CHAPTER_LINK.exec(href);
  if (!m) return href;
  const slug = m[1] === "README" ? "" : m[1];
  return `/help${slug ? `/${slug}` : ""}${m[2] ?? ""}`;
}

/** The chapter slug and anchor a manual link points at, or null if it isn't a chapter link. */
export function parseChapterLink(href: string): { slug: string; anchor: string | null } | null {
  const m = CHAPTER_LINK.exec(href);
  if (!m) return null;
  return { slug: m[1] === "README" ? "" : m[1], anchor: m[2] ? m[2].slice(1) : null };
}

/**
 * GitHub's heading anchor rule (as in github-slugger): lower-case, drop
 * everything but letters, marks, numbers, connector punctuation, spaces and
 * hyphens, then turn spaces into hyphens. Repeats get -1, -2, … suffixes, so
 * use one slugger per document.
 */
export function createSlugger(): (text: string) => string {
  const seen = new Map<string, number>();
  return (text) => {
    const base = text
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "")
      .replace(/ /g, "-");
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}-${count}`;
  };
}

export interface ManualHeading {
  depth: number;
  text: string;
  id: string;
}

/**
 * ATX headings in document order, skipping fenced code. Prettier rewrites
 * setext headings as ATX, and the manual's headings are plain text (the test
 * enforces it), so these ids match the ones `rehypeHeadingIds` assigns.
 */
export function extractHeadings(markdown: string): ManualHeading[] {
  const slug = createSlugger();
  const out: ManualHeading[] = [];
  let fence: string | null = null;
  for (const line of markdown.split("\n")) {
    const f = /^\s*(`{3,}|~{3,})/.exec(line);
    if (f) {
      if (!fence) fence = f[1][0];
      else if (f[1][0] === fence) fence = null;
      continue;
    }
    if (fence) continue;
    const h = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (h) {
      const text = h[2].trim();
      out.push({ depth: h[1].length, text, id: slug(text) });
    }
  }
  return out;
}

interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

function textOf(node: HastNode): string {
  if (node.type === "text") return node.value ?? "";
  return (node.children ?? []).map(textOf).join("");
}

/** Rehype plugin: gives every heading the GitHub-style id of its text. */
export function rehypeHeadingIds() {
  return (tree: HastNode) => {
    const slug = createSlugger();
    const walk = (node: HastNode) => {
      if (node.type === "element" && node.tagName && /^h[1-6]$/.test(node.tagName)) {
        node.properties = { ...node.properties, id: slug(textOf(node).trim()) };
      }
      node.children?.forEach(walk);
    };
    walk(tree);
  };
}
