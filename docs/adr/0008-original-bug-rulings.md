# 8. Rulings on the original's bugs and quirks

- Status: Accepted
- Date: 2026-12-22 (recorded; the decision was taken earlier in the project)

## Context

Reading the legacy code found suspected bugs and quirks (DESIGN Appendix A). The stance is feel first: fix obvious bugs, keep quirks that affect feel.

## Decision

Fix B1 (shield knock-back kept as float), B3 (draw on simultaneous or equal finish), B6 (single landing window in degrees), B9 (powerup bounds), B10 (back shot works) and B13 (powerup effects derived each tick, found during the port). B4/B5: horizontal wrapping applies only on levels flagged `wrapx`, equally to ships, bullets and debris, using modular arithmetic. Keep Q1 (holding shield prevents thrust, any state), Q2 (take-off grace near a platform) and Q3 (fire on press edge, no auto-fire, works with no fuel). B2 is moot (ADR 0007). Q4–Q8 default to keep.

## Consequences

Behaviour is documented and tested. Before "fixing" something odd, check Appendix A in DESIGN.md. Any further ruling is recorded as a new ADR rather than by editing this one.
