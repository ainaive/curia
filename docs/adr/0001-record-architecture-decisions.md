# 0001. Record architecture decisions

- Status: Accepted
- Date: 2026-12-15
- Source: this ADR set

## Context

Curia's MVP was built in a few days. The reasons behind its shape (why an outbox, why webhooks
are only hints, why previews have no database) were written down only in commit bodies and code
comments. Those are easy to miss when you are about to change the thing they explain, and they
are scattered across about thirty commits.

## Decision

Keep Architecture Decision Records in `docs/adr/`, one file per decision, numbered in order and
written from [template.md](template.md).

- Write an ADR for a decision that is hard to reverse, that a reasonable newcomer would question,
  or that rules out an obvious alternative. Routine changes don't need one.
- ADRs 0002–0020 were backfilled on 2026-12-15 from the commits that made each decision, and are
  dated by those commits.
- Don't rewrite an accepted ADR when the decision changes. Add a new one and mark the old one
  `Superseded by`.

## Consequences

The "why" has a home that is linked from the architecture page and from AGENTS.md. The cost is a
short file per decision, written in the same change that makes the decision.
