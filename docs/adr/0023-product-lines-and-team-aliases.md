# 0023. Product lines are requirement-level master data; team spellings are explicit aliases

- Status: Accepted; partly superseded by [0024](0024-communities-belong-to-product-lines.md), which makes the product line a property of the community and renames the team to community
- Date: 2026-12-17
- Source: the commits that add product lines and team aliases

## Context

Requirements need a product line dimension in addition to the team that raised
them. The product line is organizational reference data, not a property of a
particular requirement or of the team: two requirements from one team can
belong to different lines, and a team can change over time. Existing
requirements and historical imports have no product line, so making it
mandatory now would break the workflow and require a data backfill.

Spreadsheet team values also contain legitimate variation and typos. The
openjiuwen workbook has `openjiuwen`, `openJiuwen` and `openjiuwen社区`, all of
which mean one team. Case and width differences are safe to normalise, but
automatically removing suffixes or guessing edits would silently merge teams
that are genuinely distinct. A typo should be an explicit mapping, not a
heuristic.

## Decision

- Add a `product_line` table with an admin-managed name. `requirement` has an
  optional `product_line_id`; it is not inherited from the requesting team and
  existing rows stay null. Product lines are managed under
  `/admin/product-lines`, chosen on the submission/edit form, shown in lists
  and detail, and available to list filters, search, export and import value
  mapping.
- Add a `requesting_team_alias` table for global team spellings. Aliases are
  admin-managed on the team page. Team names and aliases share one
  case/width-normalised namespace, guarded by the existing team-name
  transaction lock; an alias cannot equal a team name or another alias.
- The import resolver includes team names and aliases, exact matches first and
  then a unique punctuation/space-folded match. It still requires manual value
  mapping when several candidates fold to the same key, and when the sheet has
  several distinct names folding to one key.
- Administrators may save a team value mapping from the import wizard as an
  alias for the chosen team. The raw value is stored as data; no suffix
  stripping or spelling heuristic is built into the code.
- Product line values in imports use the same explicit value-mapping step.
  Imports do not create product lines or merge existing duplicate teams.

## Consequences

- Existing requirements render with no product line until an admin or editor
  fills it in; imports without a product-line column also leave it empty.
- Future imports recognise the configured aliases without a manual mapping,
  while an unknown spelling still asks for a decision. Team value mappings
  that current names or aliases resolve (exactly or by a unique folded match)
  are kept out of reusable mapping templates; genuinely ambiguous manual
  mappings remain. Stored mappings for an alias-resolved value are ignored
  when a template is loaded, and when an alias is added or deleted only the
  mappings whose raw value that alias matches are removed — the sheet's source
  names are gone by then, so re-resolving every mapping would erase manual
  choices saved precisely because several spellings folded together.
- The specific aliases (`openjiuwen社区` → `openJiuwen`, and so on) are data an
  administrator adds. Case-only variants already match without an alias.
- Existing duplicate team records and their requirements are not moved or
  merged by this change; consolidating them is a separate operation.
- Product lines and aliases now have an owner (the admin pages) and clear
  audit points in requirement history and imports.
