# Mayhem Online — Build Plan (draft)

It refines the phases in [DESIGN.md §8](DESIGN.md) into milestones that can each be play-tested on their own. The order is a proposal. Every milestone ends with a **play-test gate**: Martin plays it and calls the feel before we move on. Size is rough effort for one person working with Claude (S ≈ a session, M ≈ a few sessions, L ≈ a week or more).

## Where we are

Done: milestones 1 and 2, and milestone 3's build (online play with hosted lobbies, a rolling timed arena, game modes and scoring, the new menu flow of [DESIGN §13](DESIGN.md), a scoreboard and a container image: items 3.1 to 3.13). Milestone 4 has begun: the phone layout and touch controls (4.1 and 4.2) are built in the browser and Martin has played them on a real phone ("it's good"); the dead zone is settled. The game is hosted on a Raspberry Pi 4 at mayhem-game.net ([HOSTING.md](HOSTING.md)) and is being player-tested with one arena; items from that testing are 3.15 and 3.16 below (rotating bases, page title) and the release cycle under "Cross-cutting". Still to do: Martin's M3 gate play-test (walk every path in the DESIGN §13.2 tables), then the rest of milestone 4.

## Milestone 1 — Complete the local game (web, 1 device)

Goal: the original's whole single-screen game is playable. This is also the test harness for everything later.

| # | Item | Size | Notes |
|---|------|------|-------|
| 1.1 | Powerups (5 types) — **done, play-tested** | M | Include the B9 (bounds) and B10 (back-shot) fixes. Needs the original's spawn rules from `../mayhem`. Powerups will be **configurable from the menu** later (on/off, which types, frequency), so build them behind a config object, not hard-coded. |
| 1.2 | **Sound effects** — **done, play-tested** | M | Port the original's six sounds (`assets/default/sfx_*.WAV`: boom, shoot, rebound, and the thrust, shield and refuel loops) through Web Audio. They are small 16-bit mono WAVs that every browser decodes, so the pipeline copies them as-is. Sound is derived from ship state each tick, as the original does (the core stays pure); the client plays it. Per-ship loops start and stop with state; sounds from other ships are attenuated. Mute and volume live in the menu (1.6). Browser autoplay rules need a first-tap unlock. |
| 1.3 | Level 1 warp zone — **done, play-tested** | S | Warps are already listed in `level.json` but unimplemented. |
| 1.4 | Levels 2–6 via the asset pipeline — **done, play-tested** | M | Extend `convert_assets.py`. Levels 5–6 wrap (`wrapx`); level 6 has a separate collision bitmap. |
| 1.5 | Game modes as the original — **built, awaiting play-test** | M | The legacy code has exactly: lives (0–19; 0 = one life), wall collision on/off, and DCA (out of v1). Last ship standing wins; simultaneous finish is a draw (B3). Score is never used. Added: game-over panel with lives left and a wins tally, Enter/R rematch, Esc back to the menu (the original returned to its menu after 2 s on its own). |
| 1.6 | **Game menu**, built to grow — **built, awaiting play-test** | M | Start screen: players/bots, controllers, level, mode, start. Data-driven (a list of screens/entries registered by feature) so later milestones add Online, Settings, etc. without rewrites. Replaces the debug panel as the normal way to start a match; the panel stays as a dev tool (Tab). Built as `menu.ts` (screens of entries; `addScreen` / `addEntry`), so gamepad, online and settings register their own entries. |
| 1.7 | Gamepad input | S | **Built and play-tested on real Xbox pads (one and two at once): works**: per-player mapping on top of the four keysets, and the menus work from the pad. Mapping and menu key repeat in `shared/src/gamepad.ts` (11 tests); `client/src/gamepad.ts` polls the pads; `tools/e2e-menu.mjs` fakes a pad for 6 checks. |
| 1.8 | Bot pass — **done** | M | **Rule (Martin): a bot may only do what a human could**, so it cannot press, release and press a key faster than a person. Done: thrust and shield are held at least `botHoldTicks` (3 ticks, 75 ms) and thrust is chosen by looking that far ahead (so bursts hit the target speed). **Difficulty levels (Easy / Normal / Hard)**, set in the menu (`?bots=easy`) and editable live in the dev panel: reaction time, fire rate and range, aim wobble, shield use, care near rock, landing speed, refuelling (floor and flight-home planning) and powerup chasing. Fixed a bug where bots hovered above their pad and ran dry. Low skill means sloppy *fighting and landing* (slow reactions, loose aim, little care near rock); when travelling between fights every bot flies as well as Hard, so none can get stuck in its base. Bots that crash again near the same spot also slow down and take more care. **Play-tested on the levels (Martin: levels seem ok); difficulty values stay open to tuning by feel.** Wrap awareness: on levels 5–6 distances, sight lines, shots and paths go the short way across the edge. Bots deliberately ignore level 1's warp zones (tried: the bottom zone is a 2 px strip and the top exit lands 1 px above it, so bots bounced back and arrived less often). Bots crashing now and then is fine (Martin), so wall and spike avoidance is not a goal. |
| 1.9 | Original-vs-fixed toggles + golden traces — **dropped** | M | Martin: the game feels right, and this is a large piece of work for marginal gain. Not doing the headless build of the original or the original-vs-fixed switches. Regression protection comes cheaply from M2: input log + replay (2.2) and the determinism check (2.3) lock our own sim's behaviour. |

Gate: Martin plays all 6 levels locally with 2–4 players and bots, started from the menu; feel matches the original except the agreed fixes.

## Milestone 2 — Core hardening for netcode

Goal: make the sim safe to run on a server and to roll back. No visible change; do it before any network code.

- 2.1 **State snapshot/restore** for the world (serialise and rebuild bit-for-bit). Needed for prediction and for snapshots. (S–M) — **done**: `snapshot.ts` (`encodeWorld` / `decodeWorld` / `hashWorld`); a busy 4-ship match is ≤ ~2 KB, and a guard test fails if `Ship` gains a field the snapshot does not know.
- 2.2 **Input log + replay**: record inputs and seed, replay to the same final state. Doubles as a test and bug-report tool. (S) — **done**: `replay.ts` (`Recorder`, `replayLog`); logs carry checkpoint hashes every 40 ticks so a divergence names its tick, and mid-match tunable changes are recorded.
- 2.3 Cross-platform determinism check: same trace on Node and in the browser, on Windows and Linux. (S) — **done, with a caveat**: three golden logs in `packages/client/public/golden` replay in Vitest and in the browser (`/?selftest`); verified here on Node (Windows) and headless Edge (V8). CI (`.github/workflows/ci.yml`: Linux/Windows/macOS × Node 20/22) is written but **not yet run** (no remote). Firefox and Safari are not covered.
- 2.4 Remove or isolate any client-only types from `@mayhem/core`; add a `shared` package for protocol types. (S) — **done**: core already had no DOM/Node use and now compiles with no DOM lib; `packages/shared` (`@mayhem/shared`) holds the draft wire protocol (control JSON, tick-addressed input packets, snapshot frames) with round-trip tests.

Gate: a recorded match replays identically everywhere; CI runs it. (Met locally; CI unproven until pushed.)

## Milestone 3 — Online alpha (desktop browsers)

Goal: two to four people in different places play one match. Anonymous quick play only, per the decisions.

Built and tested end to end (virtual-clock tests, real WebSockets with headless browsers, and the container). Martin play-tested two clients with simulated lag and found it ok; the gate play-test with rooms and bots is still his.

| # | Item | Size | Status |
|---|------|------|--------|
| 3.1 | Node server package, tick loop at 40 Hz, one room | M | done (`pnpm dev:server`) |
| 3.2 | Transport abstraction + WebSocket implementation | S | done (`Connection`; `ws` on the server, browser WebSocket in the client) |
| 3.3 | Protocol: input bitfield with sequence numbers and redundancy; 20 Hz snapshots | M | done (tick-addressed inputs repeating the last 6; protocol v2) |
| 3.4 | Client prediction of the own ship + reconciliation; remote ships interpolated about 100 ms behind | L | done with a change: the whole world is predicted and re-simulated per snapshot ([ADR 0011](adr/0011-server-authoritative-netcode.md)); remote ships are not interpolated (play-test with lag: ok) |
| 3.5 | Rooms: create/join by code or link; quick-match; bots fill empty slots | M | done ([ADR 0012](adr/0012-rooms-quick-match-and-bot-fill.md)): quick-match, private rooms by code or link, bots fill after 10 s or on host `go`, mid-match join/leave |
| 3.6 | Network debug overlay: ping, jitter, correction size; lag/loss simulator | S | done (bottom line in `?online`; `?lag= &jitter= &loss=`) |
| 3.7 | Container image for the small local host (decision: start local) | S | done (`Dockerfile`; one container serves client and sockets on one port; built and run here, CI job added but not run) |
| 3.8 | Play-test follow-ups: menu way in and out (Play online, online menu on Esc), empty-seat modes (auto / host / humans only), the always-on arena ([ADR 0013](adr/0013-online-menu-arena-and-fill-modes.md)); bots no longer crash by tilting over their own pad on take-off | M | done |
| 3.9 | **Game modes and scoring in the core** ([DESIGN §13.1](DESIGN.md)): per-ship kills and deaths (kill credit by bullet owner), a time limit (`timeLimitTicks` tunable, so it travels in the match config), lives as today; snapshot format 2 and protocol 5. No Kills mode (decided). Winner of a timed game: most kills, then fewer deaths, else a draw. Core only: the menu choice is 3.12, the scoreboard 3.13 | M | done ([ADR 0014](adr/0014-game-modes-and-scoring.md)): 106 core tests, golden logs regenerated |
| 3.10 | **Lobby with seat types**: the host chooses when to start; per-seat human, bot or any; remove quick-match rooms and the auto and humans-only fill modes; protocol bump | M | done ([ADR 0015](adr/0015-lobby-host-start-and-seat-types.md)): protocol 6; the host sets players, seat types, bot difficulty, level (random is picked when the room is made), Lives or Time, lives, wall collision; a basic Host a game screen and lobby screen stand in until 3.12; 25 server tests, and a real-server smoke test |
| 3.11 | **Arena as a rolling 5 minute timed game with rotating maps**: the server rotates levels and the client loads the level when a match starts, not only at the welcome | M | done ([ADR 0016](adr/0016-rolling-timed-arena-and-per-match-level.md)): the arena is a 5 minute timed game that moves to the next map every match; random hosted games pick a new level each match; the client loads the new level when `start` names it (3 new server tests) |
| 3.12 | **Menu rebuild** to the tables in [DESIGN §13.2](DESIGN.md): Main, Online play, Start game, Lobby (code, copy link, seat count, host Start), an in-game Esc menu, a real code-entry field instead of `prompt()`. Keyboard and touch use the same flow (moved from 5.1) | M–L | done: the menus follow the DESIGN §13.2 tables (Main, Online play, Start game shared by local and host, Join with a real text field, Lobby with code, copy link, seat list and host Start, a game menu on Esc, Settings with Controls, Credits placeholder); Local play is hidden on phones; a failed join returns to the menu with Esc; `tools/e2e-menu.mjs` drives it in headless Edge (30 checks) |
| 3.13 | **Scoreboard**: one line across the top, lives or kills and deaths per ship, plus the clock in timed games | S | done, then revised after play-testing: online a strip across the top of your one view (no minimap), local in the middle column (clock above the minimap, scores below); bigger text; a large centred winner panel; Game type is Lives or Time with the time length as its own option (2 minutes default) |
| 3.14 | **Proximity sound online** (moved up from 5.7: it gives a sense of where people are): other ships' engines, shields, shots and explosions get quieter with distance and are silent beyond 500 px (shots carry further, 800 px), panned to the side they are on; your own ship is full and centred; local play is unchanged | S | done: `proximity()` in `shared` (4 tests), a mixer channel per ship in `audio.ts`, `listener` set online; checked in the arena by `tools/e2e-menu.mjs`. Tune `HEAR_DISTANCE` and `SHOT_HEAR_DISTANCE` by ear |
| 3.15 | **Rotating bases**: players do not always start on the same base, because the bases at the bottom of a level seem to give an advantage. The sim already takes a platform per ship (`World.spawns`, and a ship respawns on its own), but the server and the local game always give ship *i* platform *i*. Each match (online, arena and hosted, and local play) shuffles which platform each ship gets, or rotates it by one each match, with the seeded PRNG so replays stay exact; the chosen `spawns` already travel in the `start` config, so the protocol does not change. **Only the first four platforms of a level are start bases** (the ones ships start on today); the other platforms in a level are never spawn points, so ships are shuffled or rotated among those four only. **Measured (2026-12-24, `tools/bot-bases.ts`, 80 two-minute matches per level at easy and at hard, four hunter bots, bases shuffled):** the lowest base wins about 1.4 times its fair share on average (36% against 25%), but it is the best base on only some levels. The difference between bases is far bigger than the height effect: on levels 1, 2 and 5 two bases take most of the wins and the other two almost never win (level 2: P1 and P3 about 53% and 43%, P0 and P2 about 2% each), and the weak ones also die the most (level 6 P3: 14 to 16 deaths a match). So the case for rotating is stronger than the height hypothesis suggested. Open points: random shuffle or fixed rotation (rotation is fairer over a session); whether a hosted game can pin bases; judge the result by feel | S | not started |
| 3.16 | **Page title**: remove "spike 1" from the web page title, which is still "Mayhem Online — spike 1" (`<title>` in `packages/client/index.html`). It should read "Mayhem Online" | XS | not started |
| 3.17 | **Kick idle players**: a player who is connected but not playing (walked away, phone locked, tab in the background) holds a ship in the arena or a hosted game. The server watches for input: a player who sends no thrust, turn, fire or shield for a set time (tunable, a minute or two) gets a warning banner, then is removed, and the arena puts a bot in the ship as it does when someone leaves. The client returns to the main menu with a message ("Removed for inactivity"). Open points: what counts as activity (any key press versus only game inputs; a ship that is dead and waiting to respawn should not count against the player); the limit for a hosted game against the arena; whether the host of a lobby is exempt while waiting to start; and idle connections that sit in menus or a lobby, which need a longer limit. Server side, so it needs a test on the virtual clock; the `who` message already tells other players a bot took over. Probably a protocol bump for the warning and the kick reason | S–M | not started |
| 3.18 | **Drop level 4**: levels 4 and 6 are basically the same map, and 6 is the updated version of 4, so level 4 goes and 6 stays. What to do: remove it from `LEVELS` in `tools/convert_assets.py` and from `levels.json`, delete `packages/client/public/assets/level4/` and `assets-src/level4/`, and take it out of the level pickers and the random pick (arena rotation, hosted random, local). Open points: renumber the remaining five (ids and the "Level N" names are used by the menu's level list, the `?level=` URL and the `level` number in a hosted game's config) or keep the ids 1, 2, 3, 5, 6 with a gap; `packages/server/test/lobby.test.ts` asks for `level: 4`, which needs another number; the golden determinism logs and any test that loads a level by number (check `core/test/helpers.ts` and `selftest.ts`) need to still point at a level that exists, and regenerate the logs only if the level they use changes. Check the arena rotation still cycles all the remaining maps | XS–S | not started |

Order: 3.9, then 3.10 and 3.11 (server side), then 3.12 and 3.13 (what the player sees). The open questions in [DESIGN §13.4](DESIGN.md) are settled (2026-12-23).

How to try it: `pnpm dev:server`, `pnpm dev`, then open `http://localhost:5173/?online` in two browser windows (a lone window gets a bot after 10 s; `&lag=100&loss=5` simulates a bad link on that window). Or `docker build -t mayhem-online .` and `docker run -p 8787:8787 mayhem-online`, then `http://localhost:8787/?online`.

Gate: Martin plays across a real network with simulated 100 ms and 5% loss; own-ship feel stays close to local. Bullet hit fairness is judged here. Add lag compensation only if it is poor. The new flow is also part of the gate: Martin walks every path in the menu tables (Quick play, Local play, Host, Join, in-game Esc).

## Milestone 4 — Mobile (single player)

Goal: portrait, touch, solo against bots. Local multiplayer stays web only. On a phone the way in is Quick play (and hosting or joining a game); Local play is hidden ([DESIGN §13.4](DESIGN.md), question 8).

- 4.1 Portrait layout and the viewport size, which is still to be discovered. Keep it a tunable. **Built: the view fills the screen width above the control band.** (M)
- 4.2 Touch controls: thrust, rotate, fire and shield; design and tune by feel (layout and controls: [DESIGN §14](DESIGN.md)). **Built in the browser and play-tested on a real phone: good.** (M–L)
- 4.3 Mobile audio: autoplay unlock, silent-switch and interruption handling, mixing for small speakers. (S)
- 4.4 PWA (manifest, service worker, install to home screen, full screen portrait). Native app versions come later: Martin has an Android developer account but no Apple one, so a Capacitor wrapper would be Android first (Google Play), and iOS users stay on the PWA until there is an Apple account. (M)
- 4.5 Performance pass on a mid-range phone: mask collisions, bot pathfinding grid, canvas draw cost. (M)
- 4.6 Download performance and file sizes: how long the game takes to load on a phone over mobile data, through the Cloudflare Tunnel from the Pi. Measure first (browser network panel and Lighthouse on a throttled connection: total bytes, number of requests, time to the main menu, time to the first level). Then look at the JS bundle size (what Vite ships, tree-shaking, code splitting so the menu loads before the game), the level images and masks, the sound files (format and bitrate), compression (gzip or brotli from the Node server or at Cloudflare), cache headers on hashed assets so a return visit loads nothing, and loading each level only when it is needed (the arena already loads one per match). Set a budget once the numbers are known. (S–M)

Gate: Martin plays a full bot match on a phone.

## Milestone 5 — Polish and launch (non-commercial)

- 5.1 *(moved to 3.12; name entry is dropped from the flow for now)*
- 5.2 Music and new OSS sound assets to replace the originals where wanted; visual refresh of art, with Lee. (L)
- 5.3 Reconnect/rejoin; spectators (the snapshot stream already serves them). (M)
- 5.4 Day-2 features, only if wanted: matchmaking, leaderboards, chat/emotes. (L)
- 5.5 Hosting decision and deployment; store submission if we go that way. (M)
- 5.6 Licence and credits pass: OSS licence for the repo, asset provenance, the original's shareware status noted. (S)
- 5.7 *(moved up and done as 3.14: proximity sound)*

## Cross-cutting, from now on

- **Tests:** `pnpm test`, `typecheck` and `build` pass before each handoff. Add a core test with every sim change.
- **CI:** done. GitHub Actions (typecheck, test, build on Ubuntu and Windows, Node 20 and 22, plus a Docker build) runs only on a push to `main`, so run the checks locally before merging a release.
- **Docs:** README progress log and DESIGN §10 decisions kept current. AGENTS.md updated when conventions change.
- **Commits:** Martin chooses commit points.
- **Releases and the `main` branch** (not started, M). Today all work is on `development` and the Pi follows `development`, so `main` is behind and has no `deploy/` folder. Move to a proper cycle:
  1. **First release:** merge `development` into `main` by pull request (run `pnpm typecheck`, `pnpm test` and `pnpm build` yourself first: CI only runs once the merge lands on `main`), tag it `v0.1.0`, and switch the Pi to follow `main` (`git checkout main`, then the update steps in [HOSTING.md](HOSTING.md)). The Pi then only ever runs a released version.
  2. **Cycle from then on:** work on `development` (or short feature branches into it); a release is a PR from `development` to `main`, a version bump, a tag `vX.Y.Z` and a GitHub release with short notes. Players see the version on the main menu (`version 0.1.0 (commit, date)`), so a bug report names the build.
  3. **Version numbers:** semantic: the minor number goes up for a release with new features, the patch number for fixes. The root `package.json` version is the one the menu shows, so bump it in the release PR. A release that changes the wire protocol (`PROTOCOL_VERSION`) says so in its notes, since players with an old page open get "protocol mismatch" until they reload.
  4. **Rules for `main`:** branch protection (PR required, no direct pushes; CI cannot be a required check because it only runs after the merge, so a red run on `main` means fix forward or revert). Hotfixes: a branch off `main`, a PR into `main`, then merge `main` back into `development`.
  5. **Docs:** a short release checklist (tests, e2e scripts, version bump, tag, update the Pi, check the version on the menu), and HOSTING.md changed to say `git clone --branch main` and to update from tags.
- **Feel loop:** one change at a time, short note on how to try it, then wait for feedback.

## Risks to watch

| Risk | Mitigation |
|------|------------|
| Pixel-mask collision differs slightly from Allegro's rasteriser | Martin judged the feel right; accept small differences. (Golden traces dropped, see 1.9.) |
| Prediction on a pixel-perfect, 40 Hz sim feels off or desyncs | Milestone 2 first; snapshot/restore and replay tests; start with full snapshots. |
| Touch controls can't match the keyboard's precision | Prototype early in Milestone 4; consider assists such as auto-level, as a tunable. |
| Bots too weak or too brutal | Difficulty levels and per-bot tunables. |
| Scope creep (powerups, modes, social) | Each milestone has a gate; day-2 items are explicitly deferred. |

## Decisions on this plan (Martin)

1. **Online (M3) before mobile (M4).** Keep the order.
2. **All 6 levels in M1**, plus a game menu that adapts as the game develops (item 1.6).
3. **Gamepad stays in M1** (item 1.7).
4. **No dates.** It's for fun; it's ready when it's ready. Milestone gates are the only checkpoints.
