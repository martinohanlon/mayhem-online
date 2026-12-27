# 12. Rooms, quick-match and bot fill

- Status: Accepted; quick-match and the fill timer superseded in part by 0015
- Date: 2026-12-22

## Context

M3 needs anonymous play: people should get into a match without accounts, with friends by link, and alone. Matches have 2-4 ships. Bots already exist and obey human input limits (ADR 0010).

## Decision

- A `Lobby` routes each new connection by its `hello`: **quick-match** joins the fullest open public room asking for the same seats and level (default 2 seats, level 1) or makes one; **create** makes a private room; **join** enters a room by its 4-letter code. Codes avoid I and O. `?online`, `?online&create&ships=3&level=2` and `?online&room=ABCD` are the client forms.
- A room starts when every seat is filled and ready, when its host (the lowest seated slot) sends `go`, or when a fill timer runs out (10 s after the first player is ready; `FILL_SECONDS`). Empty seats are played by server-side `hunter` bots at normal difficulty.
- A human who joins a running match takes over a bot's ship at once, starting from the next snapshot. A human who leaves is replaced by a bot. The room closes when the last human leaves.
- Limits: 100 rooms (`MAX_ROOMS`), 4 KB messages, a ping/pong keepalive that frees dead seats.
- One container serves the built client and the game sockets on a single port; the client uses the page's own address, except under the Vite dev server, which uses port 8787.

## Consequences

No lobby UI is needed to get a match: open the link. A solo player always gets a game. Rooms are in one process's memory, so a restart ends all matches and scaling past one process needs a shared directory (not planned). Bot difficulty is fixed for now. Quick-match groups by settings, so different level or seat requests never mix.
