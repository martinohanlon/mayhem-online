# Mayhem Online — Architecture

How the system works **now**. Rationale and history are in [DESIGN.md](DESIGN.md); the order of work is in [BUILD_PLAN.md](BUILD_PLAN.md). Where a section describes something not built yet it says **Planned**. Keep this file current: update the relevant section in the same change that alters the structure (see "Keeping this current").

Last verified against the code: M3 first cut (two clients over a network).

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
| `tools/convert_assets.py` | One-off converter from the legacy repo into `packages/client/public/assets` (committed). | — |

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

Lives (0–19), wall collision on/off, last standing wins, simultaneous finish is a draw. A ship that runs out of lives is `out`; the world records `over`, `winner` (−1 for a draw) and `overTick`.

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
- This is the basis for prediction and rollback (Planned, M3): re-simulate from the last authoritative snapshot plus known inputs.

### 4.2 Input log and replay (`replay.ts`)

A match is a pure function of its `MatchConfig` (level, ships, spawns, seed, tunables) and the per-tick inputs. `Recorder.step` wraps `step` and records inputs, mid-match tunable changes and a checkpoint hash every 40 ticks. `replayLog(log, makeWorld)` rebuilds the world, replays, verifies each checkpoint and reports the first diverging tick. Logs are JSON, usable as regression tests and bug reports.

## 5. Determinism checking and CI

- Three golden logs live in `packages/client/public/golden/` (duel, four-player, wrap level) with an `index.json`.
- Vitest replays them (`packages/core/test/replay.test.ts`). The client replays them in the browser at `/?selftest` (`selftest.ts`), which prints PASS/FAIL and sets the page title.
- Intentionally changing sim behaviour makes the golden replays fail. Regenerate with `GOLDEN_UPDATE=1 pnpm --filter @mayhem/core test replay`, and say so in the change.
- `.github/workflows/ci.yml` runs typecheck, tests and build on Linux, Windows and macOS with Node 20 and 22. **Not yet run (no remote).** Verified so far: Node on Windows and headless Edge (V8). Firefox and Safari are not covered.

## 6. Client (`packages/client`)

- **Loop:** a fixed 40 Hz accumulator calls `step(world, sampleInputs())`; rendering runs per animation frame and interpolates between the last two ticks.
- **Setup and flow (`main.ts`):** a `Setup` object (players, per-player controller human/hunter/turret, bot difficulty, level, lives, wall collision) is edited through the menu, then `restart()` builds a world with `createWorld` and creates bots. Query params (`?level`, `?players`, `?bots`, `?spawns`, `?selftest`) override defaults.
- **Menu (`menu.ts`):** data-driven; screens of entries, extended with `addScreen` / `addEntry`. Esc opens it in a match.
- **Rendering:** Canvas2D split-screen, one view per ship, shared minimap in the centre column, wrapped drawing for `wrapx` levels. Levels load on demand and are cached.
- **Audio (`audio.ts`):** Web Audio effects derived from ship state each tick; loops ride through gaps shorter than `sound.loopHoldTicks` so flickering thrust does not stutter.
- **Dev panel (`panel.ts`):** Tab toggles it; edits tunables and live bot skills.
- **Input:** keyboard sets per player. Gamepad and touch are **Planned**.
- **Online mode:** see §7.

## 7. Network play (M3)

Decision records: [0011](adr/0011-server-authoritative-netcode.md) (netcode), [0012](adr/0012-rooms-quick-match-and-bot-fill.md) (rooms and bots), [0013](adr/0013-online-menu-arena-and-fill-modes.md) (menu, arena, empty-seat modes). Status: complete for the M3 gate pending Martin's play-test.

**Server (`packages/server`)**
- `Lobby` (`lobby.ts`) routes a new connection by its `hello` (arena, quick-match, create, join by code), makes and deletes rooms, owns the always-on arena room, and ticks them all.
- `Room` (`room.ts`) is one match: seats, readiness, the world, and `tick()`. It has no timers or sockets. Per tick it takes each human's input for that tick (repeating the last known one if it is missing) or a bot's, steps, and every 2nd tick sends a snapshot to the humans playing. Start rules depend on the room's fill mode: `auto` starts when full, on host `go`, or when the fill timer runs out; `host` when full or on host `go`; `none` only when full. A joiner during a match takes over a bot's ship (the living one with most lives); a leaver is replaced by a bot; a finished match restarts after 5 s. A `persistent` room (the arena) starts at once with bots, never closes, and does not tick while no human is in it.
- `main.ts` is the host: one http server that serves the built client (`STATIC`) and `/health`, plus the `ws` server on the same port, a drift-correcting 40 Hz timer, and a ping/pong keepalive. `assets.ts` builds worlds from the converted assets. Run with `pnpm dev:server` (env `PORT`, `FILL_SECONDS`, `MAX_ROOMS`, `ASSETS`, `STATIC`, `ARENA_LEVEL`).
- `Dockerfile`: one image with the built client and the server; `docker run -p 8787:8787 mayhem-online`, then open `/?online`.

**Shared (`packages/shared`)**
- `protocol.ts` (version 4): JSON control messages (`hello` with join request and fill mode, `welcome` with room code, `wait`, `ready`, `go`, `start` with tick and bot flags, `ping`/`pong`, `error`, `bye`); binary input packets (type, slot, ack tick, first tick, count, inputs; the last 6 are repeated) and snapshot frames (tick, per-ship acked tick and last applied input, world doubles, 8-byte aligned).
- `transport.ts`: the `Connection` interface, an in-memory pair, and `troubledConnection` (delay, jitter and loss of binary messages) for the lag simulator and tests.
- `prediction.ts`: `Predictor` runs the predicted ticks, records own inputs, and on a snapshot restores the world and re-simulates the ticks since.
- `session.ts`: `ClientSession` is the whole client side (handshake, clock sync, ready, ticking, sending inputs) with no DOM and an injected clock.

**Flow:** hello → welcome (slot, level, room) → client loads the level and pings → ready → (wait) → start → play. The client's tick follows `serverTick + rtt/2 (snapshot age) + rtt/2 (input travel) + 3` using a smoothed offset; a mid-match joiner waits for its first snapshot before ticking.

**Client:** the main menu's Play online screen (arena, quick match, host, join by code) is the normal way in; Esc during an online game opens the online menu (resume, leave). URLs also work: `?online` quick-matches (`&ships=2..4 &level=1..6 &fill=auto|host|none` to ask for others); `&arena` joins the arena; `&create` makes a private room; `&room=CODE` joins one. `?online=host:port` names a server (default: the page's host, or port 8787 under Vite). While waiting it shows the room code, seats, the bot countdown and an invite link; Enter starts now (host, unless the room is humans-only). In play the bottom line shows ping, jitter, ticks ahead of the last snapshot, the last correction in px and ticks replayed, and the snapshot count. `?lag=<ms round trip>&jitter=<ms>&loss=<percent>` adds a simulated bad link on this client. `window.__session` exposes the session for tests.

**Known limits:** remote ships are predicted, not interpolated (judged fine in play-testing, ADR 0011); loss simulation drops binary messages while real WebSocket stalls instead; no reconnect; rooms live in one process's memory; bot difficulty is fixed at normal.

## 8. Testing

| Kind | Where | Protects |
|---|---|---|
| Sim unit tests | `core/test/sim, combat, powerup, modes, levels` | physics, combat, rules, every spawn on every level |
| Bot tests | `core/test/difficulty` | human input limit, crash rates, refuelling, no waggle, determinism |
| Snapshot tests | `core/test/snapshot` | bit-exact restore, rollback, field-coverage guard |
| Replay and golden tests | `core/test/replay` + `client/public/golden` | behaviour lock, cross-machine determinism |
| Protocol and transport tests | `shared/test` | packet round trips, link simulator |
| Netcode tests | `server/test` | room rules, lobby routing, bot fill and takeover, clock lead, prediction accuracy over a virtual lossy link |

`pnpm typecheck`, `pnpm test` (core + shared) and `pnpm build` must pass. The suite takes about a minute. Feel is judged by play-testing, not tests.

## 9. Extension checklists

- **New tunable:** add to `Tunables` and `ORIGINAL_TUNABLES`; add a panel row if it should be live-editable. Tunable values are part of `MatchConfig`, so replays carry them.
- **New sim state (a field on Ship/World):** add to the snapshot encoder; if behaviour changes, regenerate golden logs.
- **New level:** convert assets; add the level to `levels.json`; the level test will check its spawns.
- **New powerup:** extend the type list, effect application and tunables; add a test in `powerup.test.ts`; check the snapshot covers any new state.
- **New bot skill/behaviour:** keep the human-input-rate rule; add a test in `difficulty.test.ts`.
- **New protocol message:** define it in `shared`, add a round-trip test, bump `PROTOCOL_VERSION` if the layout changes.

## 10. Keeping this current

- Update the relevant section in the same change as the code. A milestone is not done until this file matches.
- Record *why* a structural choice was made as an ADR ([docs/adr/](adr/README.md)) and link it from here rather than explaining it here. Key ones: determinism rules [0003](adr/0003-fixed-step-deterministic-core.md), snapshot and replay [0004](adr/0004-snapshot-and-replay-as-determinism-contract.md), bot input limits [0010](adr/0010-bots-obey-human-input-limits.md).
- Planned items stay marked **Planned** until they exist.
