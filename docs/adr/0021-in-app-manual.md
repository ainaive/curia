# 0021. The Chinese manual lives in the repo and is served in the app

- Status: Accepted
- Date: 2026-12-15
- Source: the commits that add `docs/manual/` and `/help`

## Context

Curia's users are AtomGit staff working in a Chinese UI. They need help at the moment they are
looking at a screen: what 待澄清 asks of them, what an import error means. A wiki or a separate
docs site would drift from the deployed version and send people elsewhere. The repo is public,
but most users never open GitHub.

## Decision

- Write the user and admin manual in Chinese as Markdown in `docs/manual/`, one file per
  chapter. Chapters link to each other with relative `.md` links, so they read correctly on
  GitHub too.
- Serve them in the app at `/help` and `/help/<chapter>`:
  - the `*.md` Turbopack rule (`type: "text"`) bundles the files as strings, so nothing reads
    the filesystem at runtime;
  - `src/app/(app)/help/content.ts` maps chapters to sources;
  - `src/lib/manual/chapters.ts` holds the chapter list, GitHub-compatible heading ids and the
    link rewriting.
- Render them with react-markdown and remark-gfm, without raw HTML. This content comes from the
  repo, but there is no reason to allow HTML in it either.
- Link every screen to its chapter through `PageHeader`'s `help` prop, and add 帮助 to the
  sidebar.
- `src/lib/manual/chapters.test.ts` fails `bun run test`, and so `bun run verify` and CI, when
  a chapter file, title, cross-link, anchor or page `help` target goes missing. `next build`
  alone doesn't run it.
- Developer documentation stays in English in `docs/`. Deployment and environment setup belong
  there, not in the in-app manual.

## Consequences

- The manual ships with the code it describes, so a UI change and its manual update land in the
  same PR (AGENTS.md asks for it).
- Mermaid isn't rendered in the app, so manual chapters draw flows as text or tables.
- Headings must stay plain text, because the table of contents and the rendered ids are computed
  separately (the test enforces this).
- Moving off Turbopack would need an equivalent raw-text import, or a build step that generates
  `content.ts`.
