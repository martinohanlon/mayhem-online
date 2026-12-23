# 16. Rolling timed arena and the level chosen per match

- Status: Accepted
- Date: 2026-12-23

## Context

The arena was an endless lives game on one fixed level ([ADR 0013](0013-online-menu-arena-and-fill-modes.md)). The agreed design ([DESIGN §13](../DESIGN.md)) makes Quick play a rolling 5 minute game with rotating maps, and a hosted game's random level should be a new level each match ([ADR 0015](0015-lobby-host-start-and-seat-types.md) deferred that). Until now a client loaded the level once, when it was welcomed.

## Decision

- **The arena is a timed game of 5 minutes** ([ADR 0014](0014-game-modes-and-scoring.md)) that restarts 5 s after it ends, as before. It still starts with bots, never closes and stands still while nobody is in it.
- **The level is chosen per match by the room.** A fixed hosted game keeps its level; a random one (level 0) picks another level each match, never the same twice in a row; the arena rotates 1, 2, 3 ... and round again, starting at `ARENA_LEVEL`.
- **The client loads the level when `start` names one it does not have.** `ClientSession` sets `loading`, calls `prepare`, ignores snapshots and does not tick until it has loaded, then starts the match. The protocol is unchanged (the `start` message already carries the level).

## Consequences

The arena stays fresh and a solo player always finds a game with a clock. Players see a short load between matches the first time a level is used (assets are fetched then). Supersedes the arena's fixed level and endless lives in ADR 0013 (its other decisions stand), and completes the random level that ADR 0015 deferred.
