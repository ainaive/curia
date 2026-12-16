# 0003. A pure domain layer, and one path for every status change

- Status: Accepted
- Date: 2026-12-12
- Source: 337be91, f9e5311

## Context

The workflow is the product. Who may confirm, what a RAT decision needs, when delivery happens:
these rules would drift if they were checked separately in each page, action and job.

## Decision

- `src/domain/` is pure TypeScript with no database, Next.js or React imports.
  `src/domain/workflow.ts` holds the state machine as `transition(req, action, actor)`, which
  returns the target status, the fields to change and the history reason, or an error.
- Every status change goes through `transitionRequirement()` in `src/server/requirements.ts`. It
  locks the row, runs `transition()`, and in **one transaction** applies the patch, appends the
  `requirement_event`, writes the decision, maintains allocations, notifies people and enqueues
  sync jobs.
- The detail page's buttons come from `availableActions()`, the same rules the service enforces.
- System actions (cron resume, automatic delivery) use a `{ kind: "system" }` actor, through the
  same path.

## Consequences

- The rules are unit-tested without a database (`workflow.test.ts`), and the UI can't offer an
  action the service would refuse.
- Adding a transition means touching `FROM`, `can()` and `transition()` in the domain, plus
  notifications and history labels. Nothing else may update `requirement.status` directly.
