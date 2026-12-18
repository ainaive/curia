# Excel import

Teams already collect requirements in spreadsheets, so the MVP can import them. The wizard has
the four steps from the design: 上传文件 → 字段映射 → 预览与校验 → 确认导入. Its whole state lives
in one `import_job` row, so a refresh or a second visit loses nothing.

| Layer      | File                                         | Owns                                                                                                                |
| ---------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Pure rules | `src/domain/import.ts`                       | Header auto-mapping, title fallback, value/status mappings, date parsing, external refs, row validation, duplicates |
| Service    | `src/server/import.ts`                       | Parsing the workbook, permissions, persisting the wizard state, the commit transaction                              |
| Workbooks  | `src/server/excel.ts`                        | The template, the error report and the list export (exceljs, kept out of the bundle via `serverExternalPackages`)   |
| UI         | `src/app/(app)/import/`                      | The upload form and the wizard page                                                                                 |
| Routes     | `src/app/api/import/…`, `src/app/api/export` | Upload, template, error report, list export                                                                         |

Only liaisons (for their liaison communities) and admins (for every community) can import. `/import` 404s
for everyone else, and every service call re-checks that the job belongs to its creator or the
caller is an admin.

## Steps

```mermaid
stateDiagram-v2
  [*] --> mapping: upload (POST /api/import/upload)
  mapping --> review: save mapping
  review --> review: fix a row · resolve a duplicate · re-apply the mapping
  review --> done: commit
  done --> [*]
```

### 1 · Upload

The file goes as multipart to `/api/import/upload`; it is not uploaded to Blob. Limits:

- **Size:** 4 MB, which stays inside Vercel's 4.5 MB body limit.
- **Shape:** the first visible sheet that has a header row and at least one data row is used, up
  to 30 columns and 1000 rows. Hidden worksheets are skipped, and a sheet named 说明/选项 is
  skipped only when its header row is exactly the generated helper structure (only 字段/说明
  and for 选项 either 社区 or the legacy 团队/产品线 pair), so a community's own sheet with those names — or with extra columns —
  still imports.
- **Format:** dates are converted to ISO, Excel hyperlinks are kept with their cell values, and a
  file that isn't `.xlsx` is rejected with a readable error.

`createImportJob` checks the user's rights for the chosen community, then auto-maps the columns: the
community's saved `mapping_template` first, then header synonyms (需求名称/邮件名称 → 标题, 期望上线时间 →
期望交付日期, …). For the history format it also recognises 驺吾需求名称 as the title fallback,
提出社区 as the community, AtomGit需求状态 as the source-status column,
and 驺吾编号/RR单/用户issue as external refs.

Automatic matching ignores trailing 必填 and 选填 labels. Legacy headers such as 所属部门,
申请团队 and 团队（必填） identify the requesting community. Contact headers are excluded
from community matching. Explicit submitters, including 提交人（姓名）, take precedence
over 负责人 and other contact columns in either order. Contact fallback only considers
columns left unmapped by the template and the normal matching passes.

Existing templates and jobs can contain a retired `productLine` column and value mapping.
The wizard ignores these keys when reading saved JSON. A legacy 提出团队 column still maps
to `team`, and the matched community supplies the product line. Communities created through
the wizard start on 未分类 until an admin assigns them.

### 2 · Field mapping

The user maps each column to a Curia field, or to 不导入. The rules:

- `title` must be mapped; one optional `titleFallback` column is used when the primary cell is
  empty;
- each field comes from one column, except `externalRefs`, which may collect several columns.
  Their header text labels each reference, and any Excel hyperlink is kept beside its value;
- The value-mapping step shows unresolved values (支付组, 部分, …) plus every choice already
  saved. Re-saving therefore keeps mappings even when their source value no longer appears as
  unresolved, and selecting the empty option clears a choice.
- admins can also map a source-status column (`status`) and choose a Curia target for each raw
  value. The allowed targets are `submitted`, `pending_review`, `accepted`, `scheduled`,
  `delivered` and `rejected`; the column and its value map are deliberately not saved in the
  mapping template. These are the only fields whose permissions depend on the caller.
- every non-empty source status needs an explicit value mapping. A raw cell that happens to
  equal a Curia status key is not accepted without one.
- admins see the unmapped community values and may create those communities in bulk. Communities are matched
  case-insensitively; multi-value cells remain an admin decision, and no members or liaisons are
  added automatically.
- a community's aliases (managed on the community page, and optionally saved from a community value mapping in
  this wizard) participate in the same exact/folded-name matching. This is how spellings such as
  `openjiuwen社区` reach the canonical community; case-only variants need no alias. Aliases are
  validated against all community names and aliases so two communities cannot claim one spelling.
- community matching tries an exact (case/width-insensitive) name first, then a unique match after
  folding spaces and punctuation. A value that matches several communities after folding is left for
  manual value mapping instead of being assigned to an arbitrary community. The same applies when
  several distinct source names fold to the same key (C++ and C# both fold to `c`): even if only
  one of those communities exists, the unmatched name stays unresolved for manual mapping. A value
  whose folded key is empty (only punctuation) is never fuzzy-matched; an exact name or alias
  can still match it.

The 保存为本社区映射模板 checkbox (on by default) upserts the community's template, keyed by header
text so that reordered columns still match. Template filtering calls the same resolver as row
validation, both when a template is saved and when it is loaded. A community value mapping is left
out only when a current community name or alias resolves its value (exactly or by a unique
punctuation-folded match) to the same community the mapping names: such an entry only restates the
table. A mapping that selects a different community is a manual choice; it is written, kept and
effective. So is a mapping for a genuinely ambiguous folded name.
The current name/alias table therefore wins: saving an alias does not also bake its raw value
into the template, and deleting or reassigning an alias changes how the next import routes that
value. Adding an alias removes a stored mapping only when the alias is what made its value
resolvable: the raw value is spelled by the alias, does not resolve to one community without it, and
afterwards resolves to exactly one community other than the stored one. A value the real worksheet
kept ambiguous (QA-Test and QA Test fold alike) may look unique against the table alone, so the
comparison is against the table without the changed alias. Deleting an alias never removes a
stored mapping.

Retaining an entry and routing by it are separate questions. When a template is loaded, an
entry is dropped only if the names/aliases resolve its value to the same community the entry names;
such an entry only restates the table. An entry that resolves to a different community is a manual
choice and is kept, and it routes the value. This is what keeps a choice valid after an alias
is deleted: "A B" may then resolve uniquely to A_B, but the admin mapped it elsewhere on
purpose, and the worksheet that made it ambiguous is no longer available to prove it.

Coming back to change which column feeds which field clears every row's 合并两行 and +1 decision,
because the new titles can match different rows or requirements. Skips and 仍然导入 stay, as do
decisions when only value mappings change.

Row edits and mapping saves both rewrite the job's JSON, so each runs in a transaction that locks
the `import_job` row (`FOR UPDATE`). Saves from two tabs queue instead of one overwriting the
other with an older copy.

### 3 · Preview and validation

`validateRows()` checks every row and gives it one outcome: `ok`, `error`, `duplicate` or `skip`.

| Check                                | Rule                                                                                                                                                  |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Required fields                      | `title` (at most 60 characters); `expectedDate` is optional                                                                                           |
| Defaults for blank cells             | value 3, impact 本团队, urgency 中, type 新功能                                                                                                       |
| Dates                                | `2027-02-28`, `2027/2/28`, `2027.2.28`, `2027年2月28日`, Excel serials, US `2/28/2027`; not `下季度`                                                  |
| Community                            | A canonical community name or an admin-managed alias; ambiguous folded matches need manual mapping. The requirement's product line is the community's |
| Submitter                            | Matched to a user by name or login. If there is no match, the importer becomes the submitter and the text goes to `on_behalf_of`                      |
| Source status                        | Every non-empty value must be mapped by an admin to an allowed target status; empty means `submitted`                                                 |
| External refs                        | Every non-empty cell of an `externalRefs` column becomes `{ label, value, url }`, using the header and Excel hyperlink                                |
| Duplicate of an existing requirement | Similarity ≥ 0.5 ([requirement-workflow.md](requirement-workflow.md#duplicate-detection))                                                             |
| Duplicate within the file            | Title similarity ≥ 0.8 with an earlier row                                                                                                            |

Rows can be fixed inline (a per-field override), skipped, turned into a +1 on the existing
requirement, kept anyway, or merged with their in-file twin. Every resolution can be undone.
`/api/import/[id]/errors` downloads an error report of the rows that still have problems.

### 4 · Commit

`commitImport()` re-validates from the stored rows. It refuses when the job is already done,
when any duplicate is unresolved, or when no rows are valid. In one transaction it then:

- by default creates each valid row as a requirement in **`submitted`** (待接口人确认) with its
  suggested score, even when a liaison imports. A spreadsheet collected from many people still
  deserves the liaison's row-by-row look, and bulk confirm makes that cheap
  ([ADR 0018](../adr/0018-confirmation-bypass.md));
- when an admin maps a source-status column, creates the row in that target status instead. This
  is an explicit historical-import exception: it does not invent releases, allocations or RAT
  decisions, it records the raw status in the `import` event, and only rows landing in
  `submitted` notify liaisons ([ADR 0022](../adr/0022-historical-excel-import.md)). Normal
  imports remain unchanged;
- writes an `import` history event (with the source status when present) and adds the submitter
  and the importer as watchers;
- stores each row's external references on the requirement. Merged rows append their refs too;
  a +1 row puts them in its generated comment;
- appends merged rows to the surviving row's description. Only an imported row can take them,
  so `validateRows()` sends a merged row back to `duplicate` when its twin won't be imported (an
  error, a skip, a +1 or another merge) or when it no longer has a twin (a remapped column
  changed the titles). The commit refuses with the row numbers until it is resolved;
- for rows resolved as +1, adds a `plus_one` and a comment on the existing requirement;
- a +1 row's comment keeps each external reference's label, text and validated http(s) link;
- notifies each affected community's liaisons once for rows landing in `submitted`, excluding the
  importer;
- marks the job `done` with `{ imported, skipped, plusOnes, byStatus }`.

## Template and export

- **The template**, at `/api/import/template`, has dropdown validations on rows 2–500 (including
  communities) backed by a hidden "选项" sheet, plus a "说明" sheet explaining every field and
  its default. Using a cell range keeps names with commas or quotes out of the validation
  formula.
- **The list export**, at `/api/export`, applies the same URL filters as 需求列表 across all
  pages, up to 5000 rows.

## Tests

- `src/domain/import.test.ts` covers mapping, parsing and validation.
- `src/server/import.test.ts` covers the service against real Postgres.
- `e2e/full-loop.spec.ts` imports the sample workbook built by `test/sample-import.ts`. The run exercises value
  mapping, an inline date fix, a skip, a merge and a +1, and lands 7 rows for confirmation.
- `test/sample-import.ts` also builds a small history-format workbook, covering title fallback,
  source-status mapping, external refs with hyperlinks, notification rules and the admin-only
  status mapping, plus a workbook with a product-line column.
