# 14. Game modes and scoring

- Status: Accepted
- Date: 2026-12-23

## Context

The only match rule was lives: last ship standing. The agreed menu flow ([DESIGN §13](../DESIGN.md)) adds timed games, and a rolling arena needs a game that never runs out of players. Both need a score.

## Decision

- **Two game types.** Lives (as before) and Time (2, 5 or 10 minutes). A first-to-N Kills mode was considered and left out for now.
- **Every ship counts `kills` and `deaths` in both types.** A death is counted once per explosion. A kill goes to the owner of the bullet that destroyed the ship. Wall crashes, debris, ramming and hitting yourself give nobody a kill.
- **A timed game has no lives.** Ships respawn without limit and the match ends when `tick + 1 >= timeLimitTicks`. The winner has most kills; a tie goes to fewer deaths; still tied is a draw (-1).
- **The time limit is a tunable** (`timeLimitTicks`, 0 = a lives game), like `startLives` and `wallCollision`, so it already travels in the match config, input logs and the server's `start` message.
- **Snapshot format 2** adds `kills` and `deaths` per ship; protocol version 5 stops old and new builds talking to each other. The golden logs were regenerated (inputs unchanged, hashes changed).

## Consequences

The scoreboard (3.13) has what it needs. A rolling arena (ADR to follow) is a timed game. Score is part of the deterministic state, so prediction and replay cover it. Ranking more than the winner (a full table) is not needed yet. Adding a Kills mode later is a small change in the match-end check.
