# 15. Lobby with host start and seat types

- Status: Accepted
- Date: 2026-12-23

## Context

Rooms started by themselves: quick-match paired strangers, and empty seats filled with bots after a countdown or on the host's Enter ([ADR 0012](0012-rooms-quick-match-and-bot-fill.md), [0013](0013-online-menu-arena-and-fill-modes.md)). Martin found the menus disjointed and wants the host to decide when a game starts and who plays each seat ([DESIGN §13](../DESIGN.md)).

## Decision

- **A hosted game is a lobby the host starts.** Nothing starts by itself, even when the room is full. The host (the lowest seated slot) sends `go`. It is accepted when every `human` seat is filled and everyone present is ready; seats nobody holds are then played by bots.
- **Each seat has a type.** `human`: reserved for a person, the game cannot start until one takes it. `bot`: always a bot, a person cannot take it. `any`: open to a person, otherwise a bot. Seat 0 is the host and always human. People fill human seats first, then any seats.
- **After the start only `any` seats can be taken**, over from their bot. A seat left by a person is flown by a bot for the rest of the match, and a `human` seat is not retaken.
- **Settings come from the host** in the `hello` (`GameSettings`: seats, bot skill, level, lives, minutes, wall collision) and the server clamps all of it. They become the match tunables (`startLives`, `wallCollision`, `timeLimitTicks`, [ADR 0014](0014-game-modes-and-scoring.md)).
- **Quick-match, the fill countdown and the fill modes (auto, host, none) are removed.** A `hello` must say arena, create or join. The arena is unchanged for now (all seats `any`) and becomes a rolling timed game in 3.11.
- **Random level** is picked by the server when it makes the room, because the client loads the level when it is welcomed. Picking it at the start of each match comes with 3.11, when the client learns to load a level at match start.
- Protocol version 6.

## Consequences

The host has full control and a lobby that shows who is here. A hosted game of two friends is: host, share the code, friend joins, host presses Start. Playing with strangers online is only possible through the arena until a public listing exists. Supersedes the quick-match, fill-timer and fill-mode parts of ADR 0012 and 0013; their other decisions (rooms and codes, the arena, bot take-over, the online menu on Esc) stand.
