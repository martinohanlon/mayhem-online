# Mayhem Online — Architecture

How the system works **now**. Rationale and history are in [DESIGN.md](DESIGN.md); the order of work is in [BUILD_PLAN.md](BUILD_PLAN.md). Where a section describes something not built yet it says **Planned**. Keep this file current: update the relevant section in the same change that alters the structure (see "Keeping this current").

Last verified against the code: 2026-12-24, at the first release (protocol 8: online play, touch, gamepad, smart respawn).

## 1. Overview

Mayhem Online is a browser rebuild of Mayhem 2, a 2–4 player gravity-flight shooter. Everything that decides what happens in a match lives in one pure, deterministic simulation. Clients and (later) a server only feed it inputs and draw or send its state.

```mermaid
flowchart LR
  subgraph core["@mayhem/core (pure)"]
    sim[sim: step] --- bot[bot]
    sim --- snap[snapshot]
    snap --- replay[replay]
  end
  shared["@mayhem/shared (protocol)"] --> core
  client["@mayhem/client (browser)"] --> core
  client --> shared
  server["@mayhem/server"] --> core
  server --> shared
```

| Package | Role | May depend on |
|---|---|---|
| `packages/core` (`@mayhem/core`) | Simulation, bots, snapshot, replay. No DOM, clock, IO or `Math.random`. | nothing |
| `packages/shared` (`@mayhem/shared`) | Wire protocol, transport interface, client prediction and session logic. No sockets, DOM or real clock. | core |
| `packages/client` (`@mayhem/client`) | Vite + Canvas2D shell: input, rendering, audio, menu, dev panel. Holds the converted assets. | core, shared |
| `packages/server` | Authoritative room server (`ws`, Node). | core, shared |
| `tools/convert_assets.py` | Converter into `packages/client/public/assets` (committed). Reads the level bitmaps from `assets-src/` first, the rest from the legacy repo. | — |

Rule: dependencies only point down this table. Core must stay compilable with no DOM lib (its tsconfig enforces this).

## 2. The simulation (`packages/core`)

### 2.1 World and step

The world is plain data (`World` in `sim.ts`): ships (each with its own bullet and debris pools), the level, ship masks, `Tunables`, the active powerup, the PRNG state, the tick counter and match-over state. There are no classes with hidden state.

`step(world, inputs)` advances exactly one tick. The tick rate is fixed at **40 Hz**; `inputs[i]` is one byte per ship (`Input` bits: LEFT, RIGHT, THRUST, SHIELD, FIRE). Order inside a tick:

1. powerup effects applied to each ship
2. commands (turn, thrust, shield, fire edge) → physics (gravity, thrust, wall/landing handling) → fuel and shield
3. `megaCollisionTest`: ship vs level, ship vs ship, bullets and debris vs ships
4. shot creation and bullet flight
5. explosion and debris steps
6. powerup spawn/pickup/expiry
7. warp zones (level 1) and horizontal wrap (levels 5–6, `wrapx`)
8. match end check, then `tick++`

The order matters for bit-exact behaviour; change it only deliberately (it breaks the golden replays, §5).

### 2.2 Determinism rules

- The sim never reads a clock, never calls `Math.random`, and never calls `Math.sin/cos/...` at step time. Trig comes from 360-entry tables rounded to 12 decimals (`tables.ts`), so every engine reads identical numbers.
- The only randomness is a seeded mulberry32 PRNG in `World.rng`, used for the powerup type.
- Ship state is floating point. Same inputs plus same build must give identical bits (verified on Node and Chromium, §5).
- Anything that is not simulation (audio, effects, HUD) is derived in the client from ship state and must not feed back into the sim.

### 2.3 Collision and levels

- Collision is pixel-perfect: a level is a 1-bit-per-pixel collision mask (`collision.bin`) plus `level.json` (size, spawns, bases, flags such as `wrapx`, warp zones). Ships have a rotated mask per angle step (`mask.ts`, `buildShipMasks`).
- Levels and masks are **configuration**, not state: they are loaded once and are not part of a snapshot.
- Six levels. Levels 5–6 wrap horizontally; level 1 has warp zones. Every platform on every level is a safe spawn (tested).

### 2.4 Tunables

All feel parameters live in `Tunables` (`tunables.ts`), never as magic numbers. `ORIGINAL_TUNABLES` is frozen and holds the original game's values; `createTunables()` copies it. The dev panel edits the live copy. Deliberate bug fixes (DESIGN Appendix A) are behaviour in the sim, not tunables.

### 2.5 Match rules

Two game types ([ADR 0014](adr/0014-game-modes-and-scoring.md)). **Lives** (0–19, `timeLimitTicks` = 0): last standing wins, a simultaneous finish is a draw, a ship that runs out of lives is `out`. **Time** (`timeLimitTicks` > 0): ships always respawn and the match ends when the clock runs out; the winner has most kills, a tie goes to fewer deaths, still tied is a draw (`timedWinner`). Wall collision is on/off. Every ship counts `kills` (ships destroyed by its bullets; not by walls, debris, ramming or itself) and `deaths` in both types. The world records `over`, `winner` (−1 for a draw) and `overTick`.

### 2.5a Respawn ([ADR 0017](adr/0017-smart-respawn.md))

The first spawn of a match is fixed: ship *i* on platform *i*. A ship that comes back from an explosion (`explosionStep` in `sim.ts`) goes through `bestBase` (`spawn.ts`) when the `smartRespawn` tunable is on (it is in every real match: `createTunables()`; `ORIGINAL_TUNABLES` has it off). The candidates are the level's first four platforms. For each live enemy (not exploding, not `out`) it takes the path distance to each base from the flyable-cell grid in `nav.ts` (the grid and `bfs` the bots use, moved out of `bot.ts`; each base's distance field is worked out once per level and cached), measured from the cell nearest the enemy; no path means a straight-line distance, a little longer. It picks the base with the greatest distance to the nearest enemy, skips a base another ship is on, takes the lowest on a tie, and falls back to the ship's own base if no enemy is alive. It reads only the world, so it is deterministic and replays hold; ships respawning in one tick are handled in ship order. `?smart=0` turns it off in local play. The client predicts its own respawn from its last picture of the enemies, so it may differ from the server's and be corrected at the next snapshot.

### 2.6 Powerups

Five types, one on the map at a time, dropped by exploding ships and by timer, picked up by touching. Effects and durations are tunables. The type is chosen with the seeded PRNG.

## 3. Bots (`bot.ts`)

Bots produce the same one-byte input a human does, one tick at a time, from world state alone. They are deterministic (no randomness; a stateless hash stands in for noise), so matches with bots replay exactly.

- **Roles:** `hunter` (path-finds with BFS on an 8 px grid, chases, refuels, seeks powerups) and `turret` (stationary shooter).
- **Human limits (a rule):** bots may only press, release and re-press a key as fast as a person could. This is enforced by a minimum hold of 3 ticks on thrust and shield (`botHoldTicks`, `pressed()`), with thrust planned a few ticks ahead. Tests assert it for every skill. Bots may still crash.
- **Difficulty:** `SKILLS` (easy / normal / hard) is a table of reaction, fire rate and range, aim error, shield use, wall care, landing speed and refuel behaviour. Slow reaction delays decisions only. Travelling between fights always uses hard-level care, so low skill means sloppy fighting and landing, not an inability to get out of the base.
- **Deliberately ignored:** level 1 warp zones (tested: they made arrivals worse).
- State per bot is a small object created by `createBot`; bots keep no reference into the world between ticks beyond cached paths.

## 4. State, snapshot and replay

### 4.1 Snapshot (`snapshot.ts`)

`encodeWorld(w)` returns a `Float64Array`; `decodeWorld(w, data)` restores it into an existing world; `hashWorld` gives a 16-hex-digit hash (64-bit FNV-style over the bytes).

- Layout: header (format, ship count, tick, match state, rng, powerup), then per ship its numeric fields, a packed flag word, live bullets and active debris as (slot, fields). Free bullets and inactive debris are not stored.
- Restoring over any world (even a dirty one) yields exactly the snapshot state; continuing from it matches a run that never stopped.
- Size: about 1–2 KB for a busy 4-ship match.
- **Rule:** a new field on `Ship`, bullets, debris or `World` must be added to the encoder (`SHIP_NUMBERS`, `SHIP_FLAGS`, etc.). A guard test fails if `Ship` gains an unlisted key. Add the same care for non-`Ship` state.
- This is the basis for prediction and rollback (built, §7): the client restores the last authoritative snapshot and re-simulates the ticks since with its known inputs.

### 4.2 Input log and replay (`replay.ts`)

A match is a pure function of its `MatchConfig` (level, ships, spawns, seed, tunables) and the per-tick inputs. `Recorder.step` wraps `step` and records inputs, mid-match tunable changes and a checkpoint hash every 40 ticks. `replayLog(log, makeWorld)` rebuilds the world, replays, verifies each checkpoint and reports the first diverging tick. Logs are JSON, usable as regression tests and bug reports.

## 5. Determinism checking and CI

- Four golden logs live in `packages/client/public/golden/` (duel, four-player, wrap level, and `smart-four-level6`, which exercises smart respawn) with an `index.json`. A scenario in `replay.test.ts` sets `smart` to turn smart respawn on; the older three run with it off.
- Vitest replays them (`packages/core/test/replay.test.ts`). The client replays them in the browser at `/?selftest` (`selftest.ts`), which prints PASS/FAIL and sets the page title.
- Intentionally changing sim behaviour makes the golden replays fail. Regenerate with `GOLDEN_UPDATE=1 pnpm --filter @mayhem/core test replay`, and say so in the change.
- `.github/workflows/ci.yml` runs typecheck, tests and build on Linux and Windows with Node 20 and 22 (macOS was dropped: its runners queue for 15 minutes and fail the run). It runs only on a push to `main` (a release), plus a `docker build`, so run `pnpm typecheck`, `pnpm test` and `pnpm build` before merging. Verified so far: Node on Windows and headless Edge (V8). Firefox and Safari are not covered.

## 6. Client (`packages/client`)

- **Loop:** a fixed 40 Hz accumulator calls `step(world, sampleInputs())`; rendering runs per animation frame and interpolates between the last two ticks.
- **Setup and flow (`main.ts`):** a `Setup` object (players, per-player controller human/hunter/turret, bot difficulty, level, lives, wall collision) is edited through the menu, then `restart()` builds a world with `createWorld` and creates bots. URL options: `?room=CODE` (an invite link, joins a hosted game), `?lag= &jitter= &loss=`, `?touch` and `?selftest` are always read. The developer options are read only when the URL also has `?testing`: `?level`, `?players`, `?bots`, `?spawns`, `?smart=0`, `?server=host:port` and the touch tuning `?dead=`, `?autofire=`, `?tap=`. Without `?testing` they are ignored.
- **Menu (`menu.ts`):** data-driven; screens of entries, extended with `addScreen` / `addEntry`. Esc opens it in a match; its Leave game opens a Yes/No confirmation (`confirmleave`).
- **Rendering:** Canvas2D split-screen, one view per ship, shared minimap in the centre column, wrapped drawing for `wrapx` levels. Levels load on demand and are cached.
- **Audio (`audio.ts`):** Web Audio effects derived from ship state each tick; loops ride through gaps shorter than `sound.loopHoldTicks` so flickering thrust does not stutter. Online, `Sfx.listener` is your ship: every other ship has its own gain and pan (`proximity()` in `shared`), quieter with distance and silent beyond `HEAR_DISTANCE` (500 px), except shots, which carry to `SHOT_HEAR_DISTANCE` (800 px) because gunfire is the danger; local play has no listener and plays everything at full volume. Online, other ships are predicted from their last input, so their "fire pressed" edge and first explosion tick can be skipped by a snapshot; the audio instead spots a new bullet near a ship (`firedThisTick`, with a 4-tick gap per ship) and a ship that newly exploded.
- **Touch (`touch.ts`, `shared/src/touch.ts`, DESIGN §14):** a phone (`pointer: coarse`) or `?touch` on a desktop gets one view that fills the width and the height above a control band (a quarter of the screen, 150 to 260 px), drawn 1:1, no minimap, the scoreboard as the strip across the top, Local play hidden. The band is a DOM overlay of two invisible catch zones with no box of their own: a slide pad (left, two arrow buttons with the dead zone as the gap between them) and a cluster (Fire | Fire + Thrust | Thrust | Shield). Each zone is one element that captures the finger, so a thumb can slide across it, and each button lights by itself (`TouchState.held()`; Fire stays lit between its automatic shots). `shared/src/touch.ts` holds the maths (`padBits`, `clusterBits`, `autoFire`, `TouchState`, unit tested); the client adds `TouchState.bits()` to the keyboard bits for the human ship, locally and online, so the sim, server and protocol are unchanged. The sim fires on the press edge only, so holding Fire pulses the bit (2 ticks on, 10 ticks between shots) and a latch keeps even a very short tap up long enough for the 40 Hz sampling. The phone's Back button is Esc (a `popstate` handler; one history entry is added at the next touch after each Back, since browsers only honour entries a touch created) and menus get a tappable Back row. `?dead=`, `?autofire=` and `?tap=` try other dead zone, auto-fire and tap values; `window.__touch` is for tests. **A tap on the slide pad is one step:** the sim turns 8 degrees (one `angleStep`) per tick while a rotate bit is held, and a finger tap lasts 2 to 4 ticks, which was too coarse to aim with. A touch that ends within `tapMs` (50 ms by default, set by feel on a phone) turns the ship exactly one step, however long it lasted (`TouchState` keeps the one-step bit until a tick has sampled it, so even a very short tap is seen once); a touch held past `tapMs` turns continuously from there. Sliding to the other side starts a new tap. `?tap=0` is the old behaviour.
- **Dev panel (`panel.ts`):** Tab toggles it, in local play only and only with `?testing` in the URL (online the server sets the rules, so the panel does not apply); edits tunables and live bot skills.
- **Input:** keyboard sets per player, a standard-layout gamepad (below), and on a phone the on-screen controls (see Touch below).
- **Gamepad (`gamepad.ts`, `shared/src/gamepad.ts`):** the client polls `navigator.getGamepads()` each frame and keeps pads with the standard mapping. `padInputBits` turns one into the same five input bits as the keys (left stick or D-pad turn, A or LT thrust, X or RT fire, B or LB shield; the right bumper is unused; a stick dead zone of 0.35, a trigger counts past half way), so nothing changes in the sim, the protocol or the server. Pad *i* (in connection order) is ship *i*'s with several humans, and a lone human, or an online player, gets every pad. Pads are ignored while a menu is up. In menus `padMenuHeld` maps the stick or D-pad and A and B to the keyboard's `ArrowUp`, `Enter`, `Escape` codes, a `MenuRepeater` adds key repeat, and the menu receives them through `Menu.key()`; Start opens or closes the game menu. In a game only A's Enter jobs remain (restart a finished local match, start a waiting online one), because B is the shield. A pad button is not a user gesture to a browser, so the audio unlocks on the first key press or click.
- **Online mode:** see §7.

## 7. Network play (M3)

Decision records: [0011](adr/0011-server-authoritative-netcode.md) (netcode), [0012](adr/0012-rooms-quick-match-and-bot-fill.md) (rooms and bots), [0013](adr/0013-online-menu-arena-and-fill-modes.md) (menu, arena, empty-seat modes). Status: complete for the M3 gate pending Martin's play-test.

**Server (`packages/server`)**
- `Lobby` (`lobby.ts`) routes a new connection by its `hello` (arena, create a hosted game with its settings, join by code; there is no quick-match), makes and deletes rooms, owns the always-on arena room, and ticks them all.
- `Room` (`room.ts`) is one match: seats, readiness, the world, and `tick()`. It has no timers or sockets. Per tick it takes each human's input for that tick (repeating the last known one if it is missing) or a bot's, steps, and every 2nd tick sends a snapshot to the humans playing. Each seat has a type ([ADR 0015](adr/0015-lobby-host-start-and-seat-types.md)): `human` (a person must take it), `bot`, or `any` (a person, else a bot). Nothing starts by itself: the host (the lowest seated slot) sends `go`, which is accepted once every human seat is filled and everyone present is ready; seats nobody holds get bots. People fill human seats first, then any seats. After the start only an `any` seat can be taken, over from its bot (the living one with most lives); a leaver is replaced by a bot; a finished match restarts after 5 s on the next level (fixed games keep their level, random games pick another, the arena goes 1, 2, 3 ... and round again). The room builds the match tunables from its settings (lives, wall collision, time limit). A `persistent` room (the arena: all seats `any`, a 5 minute timed game) starts at once with bots, never closes, and does not tick while no human is in it.
- `main.ts` is the host: one http server that serves the built client (`STATIC`) and `/health`, plus the `ws` server on the same port, a drift-correcting 40 Hz timer, and a ping/pong keepalive. `assets.ts` builds worlds from the converted assets. Run with `pnpm dev:server` (or `pnpm dev` for the Vite client and the server together). `config.ts` reads every setting once from the environment, after loading a `.env` in the repository root if there is one (variables already set win), validates it and names the variable in the error; each has a default, so a `.env` only changes values. The list is in [.env.example](../.env.example) (development and tests) and [deploy/.env.example](../deploy/.env.example) (the Pi); a test checks that the examples show the defaults ([ADR 0018](adr/0018-configuration-by-environment-variables.md)). The client dev server reads `CLIENT_PORT` and `PORT` (the server it connects to) through `vite.config.ts`.
- `Dockerfile`: one image with the built client and the server; `docker run -p 8787:8787 mayhem-online`, then open `/`. The build id on the main menu (`version 0.0.1 (commit, date)`) is made by `packages/client/vite.config.ts` from the root `package.json` version, `git rev-parse` and the date; the image has no `.git`, so pass the commit as the `GIT_SHA` build argument (`deploy/docker-compose.yml` does, from the environment). `deploy/` holds the compose file for the Raspberry Pi (game plus Cloudflare Tunnel, [HOSTING.md](HOSTING.md)).

**Shared (`packages/shared`)**
- `protocol.ts` (version 8): JSON control messages (`hello` with a join request: arena, create with `GameSettings`, or join by code; `welcome` with room code and seat types; `wait` with who holds which seat and whether the host may start; `ready`, `go`, `start` with tick and bot flags, `who` (the new bot flags when someone joins or leaves a running match), `ping`/`pong`, `error`, `bye`); binary input packets (type, slot, ack tick, first tick, count, inputs; the last 6 are repeated) and snapshot frames (tick, per-ship acked tick and last applied input, world doubles, 8-byte aligned).
- `transport.ts`: the `Connection` interface, an in-memory pair, and `troubledConnection` (delay, jitter and loss of binary messages) for the lag simulator and tests.
- `prediction.ts`: `Predictor` runs the predicted ticks, records own inputs, and on a snapshot restores the world and re-simulates the ticks since.
- `session.ts`: `ClientSession` is the whole client side (handshake, clock sync, ready, ticking, sending inputs) with no DOM and an injected clock.

**Flow:** hello → welcome (slot, level, room, seats) → client loads the level and pings → ready → (wait) → start → play. When a `start` names another level (a rematch on a new map) the session sets `loading`, loads it through `prepare`, ignores snapshots and does not tick until it is ready, then begins the match. The client's tick follows `serverTick + rtt/2 (snapshot age) + rtt/2 (input travel) + 3` using a smoothed offset; a mid-match joiner waits for its first snapshot before ticking. The clock sample for a `start` uses the moment the message arrived, not the moment a new level finished loading (taking it after the load left the client a second behind the server, so its inputs were dropped as late for a few seconds).

**Scoreboard** (`drawScoreboard`): each ship has a head icon in its colour, a person or a bot (`drawHead`; online from `session.bots`, locally from the controller), then its score; a joiner or leaver replaces the strip with a banner for 3.5 s (`drawNotice`, fed by the server's `who` message, protocol 7). A lives game shows lives left per ship, a timed game kills, deaths and the time left. Online there is one view and no minimap (it will not fit a phone), so the scoreboard is a strip (`SCORE_H`) across the top of that view with your ship marked. Local play puts it in the middle column: the clock above the minimap and the scores below. The match-end panel (`drawGameOver`) is large and centred in the winner's colour. The dev info line at the bottom shows online (ping, correction) and, locally, only while paused or with the Tab panel open.

**Client menus** ([DESIGN §13.2](DESIGN.md) is the source of truth; `menu.ts` is the data-driven menu, `main.ts` registers the screens): Main (Quick play joins the arena; "Local play - split screen"; Online play; Settings with Controls and sound; Credits; the version line as small print underneath, `MenuScreen.footer`), Online play (Host a game, Join a game), the Start game menu shared by Local play and hosting (players, a type per player, bot difficulty, level or random, Lives or Time, lives, wall collision; local offers human and bot, hosting offers any, human and bot), Join (a real text input, letters only, so a phone shows its keyboard), the Lobby (code, invite link with a copy button, "Waiting for players have/need", each seat, host-only Start; Esc leaves) and the game menu on Esc (Resume, Leave game, Settings; it pauses a local game). Local play is hidden on touch devices. After a failed join or a lost connection Esc returns to the main menu. `?room=CODE` joins a hosted game (the lobby's invite link). The menus are the only other way in; `?testing&server=host:port` points them at another game server (the e2e test uses it; the default is the page's host, or port 8787 under Vite). The lobby screen shows the code, "Waiting for players have/need", each seat, and an invite link; Enter starts the game (host, once every human seat is filled). In play the bottom line shows ping, jitter, ticks ahead of the last snapshot, the last correction in px and ticks replayed, and the snapshot count. `?lag=<ms round trip>&jitter=<ms>&loss=<percent>` adds a simulated bad link on this client. `window.__session` exposes the session for tests.

**Known limits:** remote ships are predicted, not interpolated (judged fine in play-testing, ADR 0011); loss simulation drops binary messages while real WebSocket stalls instead; no reconnect; rooms live in one process's memory; no idle kick yet (BUILD_PLAN 3.17); bots in a hosted game use the difficulty the host chose, and the arena's are easy (`ARENA_SKILL`).

## 8. Testing

| Kind | Where | Protects |
|---|---|---|
| Sim unit tests | `core/test/sim, combat, powerup, modes, levels` | physics, combat, rules, every spawn on every level |
| Bot tests | `core/test/difficulty` | human input limit, crash rates, refuelling, no waggle, determinism |
| Snapshot tests | `core/test/snapshot` | bit-exact restore, rollback, field-coverage guard |
| Replay and golden tests | `core/test/replay` + `client/public/golden` | behaviour lock, cross-machine determinism |
| Protocol and transport tests | `shared/test` | packet round trips, link simulator |
| Netcode tests | `server/test` | room rules, lobby routing, bot fill and takeover, clock lead, prediction accuracy over a virtual lossy link |
| Touch maths | `shared/test/touch` | dead zone and slide, cluster targets, auto-fire timing, two thumbs, short taps (tap-to-turn) |
| Gamepad maths | `shared/test/gamepad` | button and stick mapping, dead zone, menu keys and repeat |
| Smart respawn | `core/test/spawn` | farthest base by an independent BFS, never an occupied base, fallbacks, determinism, tunable off |
| Bot base balance (a measurement, not a test) | `tools/bot-bases.ts`: `pnpm --filter @mayhem/server exec tsx ../../tools/bot-bases.ts [games] [skill] [minutes] [levels]` | per-base wins, kills and deaths with four hunter bots; how smart respawn was judged |
| Phone layout and controls | `tools/e2e-touch.mjs` (run by hand: needs the client on port 5199, headless Edge as a 390x844 touch phone) | layout, slide pad, cluster targets, auto-fire against tapping, two thumbs, menu button, menu Back row, the phone's Back button |
| Menu and lobby UI | `tools/e2e-menu.mjs` (run by hand: needs the client and a server on port 8799, headless Edge, muted) | every menu screen and path, code entry, lobby host start, game menu, failed join, Quick play, local play |

`pnpm typecheck`, `pnpm test` (core, shared and server) and `pnpm build` must pass. The suite takes two minutes or more. Run the two e2e scripts too when menus, touch or the pad change. Feel is judged by play-testing, not tests.

## 9. Extension checklists

- **New tunable:** add to `Tunables` and `ORIGINAL_TUNABLES`; add a panel row if it should be live-editable. Tunable values are part of `MatchConfig`, so replays carry them.
- **New sim state (a field on Ship/World):** add to the snapshot encoder; if behaviour changes, regenerate golden logs.
- **New level:** put its collision and art bitmaps in `assets-src/` (see its README), convert assets; add the level to `levels.json`; the level test will check its spawns. Smart respawn uses only the first four platforms, so put the start bases first. To remove a level see BUILD_PLAN 3.18.
- **New powerup:** extend the type list, effect application and tunables; add a test in `powerup.test.ts`; check the snapshot covers any new state.
- **New bot skill/behaviour:** keep the human-input-rate rule; add a test in `difficulty.test.ts`.
- **New protocol message:** define it in `shared`, add a round-trip test, bump `PROTOCOL_VERSION` if the layout changes.

## 10. Keeping this current

- Update the relevant section in the same change as the code. A milestone is not done until this file matches.
- Record *why* a structural choice was made as an ADR ([docs/adr/](adr/README.md)) and link it from here rather than explaining it here. Key ones: determinism rules [0003](adr/0003-fixed-step-deterministic-core.md), snapshot and replay [0004](adr/0004-snapshot-and-replay-as-determinism-contract.md), bot input limits [0010](adr/0010-bots-obey-human-input-limits.md).
- Planned items stay marked **Planned** until they exist.
