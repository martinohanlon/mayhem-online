# 10. Bots may only produce inputs a human could

- Status: Accepted
- Date: 2026-12-22 (recorded; the decision was taken earlier in the project)

## Context

Bot thrust flickered on and off faster than a person can tap, which sounded wrong and made bots unrealistically precise. Smoothing the sound or adding hysteresis did not fix it and caused navigation traps.

## Decision

Bots output the same input byte as a human and may not press, release and press again faster than a person can. This is enforced with a minimum hold of 3 ticks (75 ms) on thrust and shield (`botHoldTicks`, `pressed()` in `bot.ts`) and tested for every difficulty; thrust is planned a few ticks ahead to work within it. Occasional bot crashes are acceptable, so perfect wall and spike avoidance is not a goal.

## Consequences

Believable bots and stable audio. Bots can never be a superhuman tuning reference. Difficulty comes from the `SKILLS` table (reaction, fire rate, aim, care when fighting and landing), not from breaking this rule.
