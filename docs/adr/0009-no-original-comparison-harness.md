# 9. Drop the original-vs-fixed toggles and golden traces against the C++ original

- Status: Accepted
- Date: 2026-12-22 (recorded; the decision was taken earlier in the project)

## Context

The plan included a headless build of the original and per-bug switches to compare feel and behaviour against it.

## Decision

Not doing it. Martin judged that the game feels right and the work is large for marginal gain. Regression protection comes from our own replay and golden logs (ADR 0004).

## Consequences

No A/B switching between original and fixed behaviour and no numeric comparison with the legacy game. Feel is judged by Martin play-testing each iteration.
