# 0025. Preserve compatibility during the community rollout

- Status: Accepted
- Date: 2026-12-18
- Supersedes the physical renames and column removal in [0024](0024-communities-belong-to-product-lines.md).

## Context

Production migrations run before the build. During that build and after a failed deploy,
the previous application still reads membership and writes requirements using the 0005 schema.

## Decision

Keep the existing physical names for tables, indexes and team IDs. Use community names
in Drizzle and the UI. Migration 0006 adds a required foreign key to `requesting_team`.
Its PostgreSQL default finds or creates 底座, preserving any existing ID. The default applies
to existing rows and to communities created by the previous app during deployment.
The migration runner installs the function before running Drizzle and initializes the first
line on empty installations. New writers supply the selected line explicitly.

Keep `requirement.product_line_id` and its existing values for old clients. Current reads
derive the line from the community. The old field can be stale or null on rollback.
No migration copies a community reassignment into individual requirements.

## Consequences

An application rollback requires no reverse migration. Defer removal of the legacy field
and default until the last old deployment has retired and its rollback window has closed.
Review existing community assignments after upgrade. Administrators can move whole
communities from 底座 without editing requirements individually.
