# 3. Fixed 40 Hz deterministic simulation in a pure core package

- Status: Accepted
- Date: 2026-12-22 (recorded; the decision was taken earlier in the project)

## Context

The original ties behaviour to frame rate (DESIGN §2.4, B7). Online play needs a server-authoritative sim with client prediction and replays, which only work if the sim is a pure function of its state and inputs.

## Decision

`@mayhem/core` advances in fixed 40 Hz ticks with `step(world, inputs)`. It has no DOM, clock, IO or `Math.random`; trig comes from canonicalised 360-entry tables rounded to 12 decimals and the sim never calls `Math.sin/cos` at step time; the only randomness is a seeded mulberry32 PRNG in the world. Rendering is decoupled and interpolates between ticks. The step rate is tuned to preserve the original's 40 Hz feel.

## Consequences

Snapshots, replays, rollback and a headless server all become possible (see ADR 0004 and ARCHITECTURE §4–5). Any new code in core must respect the rules; a compile without the DOM lib and the golden replays catch many violations. Changing sim behaviour breaks golden logs by design.
