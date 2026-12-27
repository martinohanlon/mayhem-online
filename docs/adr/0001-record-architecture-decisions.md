# 1. Record architecture decisions as ADRs

- Status: Accepted
- Date: 2026-12-22 (recorded; the decision was taken earlier in the project)

## Context

Decisions were collected in `docs/DESIGN.md` §10, a single table that cannot be numbered, superseded or linked to individually. Work spans many sessions with context resets, so the reasons for a choice get lost and get re-argued.

## Decision

Record decisions that are hard to reverse as short, numbered ADRs in `docs/adr/` (`NNNN-short-title.md`, template in `0000-template.md`). An accepted ADR is immutable apart from its Status line: to change a decision, write a new ADR that supersedes it and mark the old one `Superseded by NNNN`. Feel and tuning choices are not ADRs; they stay in tunables and play-testing. `docs/ARCHITECTURE.md` links to ADRs instead of restating their reasoning.

## Consequences

Reasons survive across sessions and are cheap to find. A small writing cost per significant decision. `DESIGN.md` §10 stays as the original record; new decisions go in ADRs.
