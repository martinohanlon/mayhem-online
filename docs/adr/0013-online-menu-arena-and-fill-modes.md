# 13. Online menu, the always-on arena and empty-seat modes

- Status: Accepted; the empty-seat modes superseded in part by 0015, the fixed-level endless arena by 0016
- Date: 2026-12-22

## Context

Play-testing the first rooms showed that bots joined without being asked, there was no way to host or join from the game, Esc did nothing online, and Martin liked the idea of an always-running room that anyone can join. This extends ADR 0012 (rooms and bot fill), which stays as written.

## Decision

- **Empty seats have three modes** (`fill` in the join request): `auto` (bots join after a 10 s countdown; the quick-match default), `host` (the host presses Enter to start with bots in the empty seats; the default for a hosted room), `none` (humans only, never starts with bots). Rooms with different modes never share quick-match.
- **The arena** is an always-on public room (code `ARENA`, 4 ships, one level, `ARENA_LEVEL`, 0 turns it off). It starts at once with four bots, never closes, and stands still while no human is in it, so it costs nothing when empty and always shows a match in progress when someone arrives. Humans drop in by taking over a bot's ship; a newcomer gets the ship that is still alive with the most lives. A leaver is replaced by a bot. It is not found by quick-match.
- **The menu is the way in.** Main menu, Play online: join the arena, quick match, host a private room, join by code (a browser prompt), with players, level and empty-seat mode. During an online game Esc opens an online menu (resume, room code, leave, settings); leaving returns to the local menu. URLs still work: `?online&arena`, `?online&room=CODE`, `?online&create&ships=3&level=2&fill=none`.
- Protocol version 4 carries `fill` in `hello` and `wait`.

## Consequences

Solo players always have a game (the arena or the quick-match countdown) and friends can play without bots. The arena level is fixed per server for now; rotating levels would need the client to load a level when a match starts, not only at the welcome. Arena matches are bots-only until someone joins, so the arena's pace and difficulty are the normal bot's.
