# 7. DCA turrets are out of v1

- Status: Accepted
- Date: 2026-12-22 (recorded; the decision was taken earlier in the project)

## Context

DCA turrets are an optional feature that was never in the original and carry a known bug (B2: their speed and fire rate scale with the number of players).

## Decision

Do not implement DCA turrets in v1. If added later, update each turret once per tick, not once per ship.

## Consequences

Less scope and no B2 to resolve now. The game modes match the original (last ship standing, optional wall collision).
