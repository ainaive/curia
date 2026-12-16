import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  chapterFile,
  createSlugger,
  extractHeadings,
  findChapter,
  hashTarget,
  manualHref,
  MANUAL_CHAPTERS,
  parseChapterLink,
  rehypeHeadingIds,
  rewriteManualHref,
} from "./chapters";

const ROOT = join(import.meta.dir, "../../..");
const MANUAL_DIR = join(ROOT, "docs/manual");

const sources = new Map(
  MANUAL_CHAPTERS.map((c) => [c.slug, readFileSync(join(MANUAL_DIR, chapterFile(c.slug)), "utf8")]),
);
const anchors = new Map(
  [...sources].map(([slug, md]) => [slug, new Set(extractHeadings(md).map((h) => h.id))]),
);

/** Markdown link destinations outside fenced code. */
function links(markdown: string): string[] {
  const out: string[] = [];
  let inFence = false;
  for (const line of markdown.split("\n")) {
    if (/^\s*(`{3,}|~{3,})/.test(line)) inFence = !inFence;
    if (inFence) continue;
    for (const m of line.matchAll(/\]\(([^)\s]+)\)/g)) out.push(m[1]);
  }
  return out;
}

function resolves(slug: string, anchor: string | null): boolean {
  if (!sources.has(slug as never)) return false;
  return anchor === null || anchors.get(slug as never)!.has(decodeURIComponent(anchor));
}

describe("manual files", () => {
  test("every chapter has a file and every file is a chapter", () => {
    const files = readdirSync(MANUAL_DIR)
      .filter((f) => f.endsWith(".md"))
      .sort();
    expect(files).toEqual(MANUAL_CHAPTERS.map((c) => chapterFile(c.slug)).sort());
  });

  test("each file starts with its chapter title", () => {
    for (const c of MANUAL_CHAPTERS) {
      expect(sources.get(c.slug)!.split("\n")[0]).toBe(`# ${c.title}`);
    }
  });

  test("headings are plain text, so extracted ids match rendered ones", () => {
    for (const [slug, md] of sources) {
      for (const h of extractHeadings(md)) {
        expect({ slug, heading: h.text, markup: /[`*_[\]<>]/.test(h.text) }).toEqual({
          slug,
          heading: h.text,
          markup: false,
        });
      }
    }
  });

  test("every link points at a chapter and heading that exist", () => {
    const broken: string[] = [];
    for (const [slug, md] of sources) {
      for (const href of links(md)) {
        if (/^https?:\/\//.test(href)) continue;
        if (href.startsWith("#")) {
          if (!resolves(slug, href.slice(1))) broken.push(`${chapterFile(slug)}: ${href}`);
          continue;
        }
        const target = parseChapterLink(href);
        if (!target || !resolves(target.slug, target.anchor)) {
          broken.push(`${chapterFile(slug)}: ${href}`);
        }
      }
    }
    expect(broken).toEqual([]);
  });
});

describe("help links from pages", () => {
  test('every help="…" target in src/app resolves', () => {
    const appDir = join(ROOT, "src/app");
    const broken: string[] = [];
    for (const file of readdirSync(appDir, { recursive: true }) as string[]) {
      if (!file.endsWith(".tsx")) continue;
      const code = readFileSync(join(appDir, file), "utf8");
      for (const m of code.matchAll(/\bhelp="([^"]+)"/g)) {
        const [slug, anchor] = m[1].split("#", 2);
        if (!slug || !resolves(slug, anchor ?? null)) broken.push(`${file}: ${m[1]}`);
      }
    }
    expect(broken).toEqual([]);
  });
});

describe("slugs and links", () => {
  test("headings slug like GitHub's anchors", () => {
    const slug = createSlugger();
    expect(slug("AtomGit Issue")).toBe("atomgit-issue");
    expect(slug("第 1 步：上传文件")).toBe("第-1-步上传文件");
    expect(slug("+1、关注与评论")).toBe("1关注与评论");
    expect(slug("谁可以编辑")).toBe("谁可以编辑");
    expect(slug("谁可以编辑")).toBe("谁可以编辑-1");
  });

  test("extractHeadings skips fenced code", () => {
    const md = "# 标题\n\n```\n# 不是标题\n```\n\n## 小节\n## 小节";
    expect(extractHeadings(md)).toEqual([
      { depth: 1, text: "标题", id: "标题" },
      { depth: 2, text: "小节", id: "小节" },
      { depth: 2, text: "小节", id: "小节-1" },
    ]);
  });

  test("chapter links become /help routes; everything else is left alone", () => {
    expect(rewriteManualHref("./submit.md")).toBe("/help/submit");
    expect(rewriteManualHref("submit.md#谁可以编辑")).toBe("/help/submit#谁可以编辑");
    expect(rewriteManualHref("./README.md")).toBe("/help");
    expect(rewriteManualHref("#建议优先级")).toBe("#建议优先级");
    expect(rewriteManualHref("https://example.com/a.md")).toBe("https://example.com/a.md");
    expect(rewriteManualHref("../operations.md")).toBe("../operations.md");
  });

  test("hashTarget decodes a fragment and ignores malformed ones", () => {
    expect(hashTarget("#%E9%9C%80%E6%B1%82%E5%88%97%E8%A1%A8")).toBe("需求列表");
    expect(hashTarget("#谁可以编辑")).toBe("谁可以编辑");
    expect(hashTarget("#%")).toBeNull();
    expect(hashTarget("#")).toBeNull();
    expect(hashTarget("")).toBeNull();
  });

  test("manualHref builds chapter paths", () => {
    expect(manualHref("")).toBe("/help");
    expect(manualHref("admin#系统设置")).toBe("/help/admin#系统设置");
    expect(findChapter("review")?.title).toBe("RAT 评审");
    expect(findChapter("nope")).toBeUndefined();
  });

  test("rehypeHeadingIds gives headings the same ids extractHeadings does", () => {
    const tree = {
      type: "root",
      children: [
        { type: "element", tagName: "h2", children: [{ type: "text", value: "小节" }] },
        { type: "element", tagName: "p", children: [{ type: "text", value: "正文" }] },
        { type: "element", tagName: "h2", children: [{ type: "text", value: "小节" }] },
      ],
    };
    rehypeHeadingIds()(tree);
    expect(
      tree.children.map((n) => (n as { properties?: { id?: string } }).properties?.id),
    ).toEqual(["小节", undefined, "小节-1"]);
  });
});
