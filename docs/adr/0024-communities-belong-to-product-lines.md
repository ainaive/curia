# 0024. Communities belong to product lines; "team" becomes "community"

- Status: Accepted
- Date: 2026-12-18
- Supersedes: part of [0023](0023-product-lines-and-team-aliases.md) — the decision
  that a product line is not a property of the team.

## Context

ADR 0023 made the product line a dimension of a requirement, chosen independently
of the team that raised it, and said explicitly that it was not a property of the
team. In practice every team sits inside one product line, and asking submitters
to pick both opened a contradiction: a team on one line could file a requirement
on another, and the import had to carry a product-line column that mostly
repeated what the team already implied.

The people who raise requirements are also communities in the organisation's own
vocabulary (openEuler, OpenHarmony, openJiuwen), not teams. The code and the
interface still said 提出团队, which read as the wrong concept next to 开发团队,
the teams that build AtomGit.

## Decision

- A community (`community`, formerly `requesting_team`) belongs to exactly one
  product line (`product_line_id`, not null). A requirement belongs to a
  community and **no longer carries a product line of its own**: the column
  `requirement.product_line_id` is dropped and every read joins through the
  community. Moving a community to another line moves all of its requirements.
- "Team" in the requesting sense is renamed to "community" in the interface, the
  documentation and the TypeScript identifiers (`community`, `communityAlias`,
  `communityMember`, `communityId`). 开发团队 (`dev_team`) is a different concept
  and keeps its name everywhere.
- The database tables are renamed too (`community`, `community_alias`,
  `community_member`, and `community_id` on `requirement`, `import_job` and
  `mapping_template`), in one migration. Existing rows are kept; existing
  communities are assigned to the 底座 product line, the line the source
  spreadsheet used for every requirement.
- The import drops its product-line field. A sheet's 产品线 column is ignored;
  the community column decides. The template no longer has a product-line column.
- The `team` key inside a saved mapping stays `team`, so existing mapping
  templates keep loading; only the header synonyms and labels change. Old
  header spellings such as 提出团队 remain recognised as aliases of the community
  column.
- Reference data is seeded from the requirements spreadsheet: one product line
  (底座) and 22 communities. 47 spellings in the sheet collapse to those 22; a
  spelling becomes an alias only when it is a variant of the same community
  (欧拉 → openEuler). Where a cell named two communities (Ascend/Hispark) the
  row belongs to the first and the second stays independent, because it raises
  requirements of its own and must not be swallowed as an alias.

## Consequences

- A community can no longer file requirements on more than one product line. If
  that is ever needed, split the community by product line rather than putting
  the column back.
- Renaming the tables means the migration and the new code must deploy together;
  the old code cannot run against the renamed tables. Production migrates during
  the Vercel build, so the window is the build itself.
- Any product line previously stored on a requirement is lost; it is now derived
  from the community and will agree with it.
- Aliases and the matching rules from ADR 0023 are unchanged apart from the
  rename, including the ambiguity guards and the cleanup rules for stale
  template mappings.
