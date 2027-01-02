# AGENTS.md — guide for AI agents working on Mayhem Online

Mayhem Online is a modern rebuild of **Mayhem 2**, an Amiga-origin 2–4 player gravity-flight shooter (the legacy C++/Allegro 5 code is in the sibling repo `../mayhem`). Goal: browser first, then mobile and online play. Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how the system works now, [docs/DESIGN.md](docs/DESIGN.md) for history and decisions and [README.md](README.md) for status and controls. Update the status in docs/BUILD_PLAN.md as work lands.

## How we work

- **Human in the loop.** Martin play-tests every iteration, especially **feel**. Make a change, say how to try it, and wait for feedback. Do not start big new features unprompted.
- **Feel first, but obvious bugs get fixed.** Behaviour tunables live in `packages/core/src/tunables.ts`, not as magic numbers. `ORIGINAL_TUNABLES` is frozen; `createTunables()` copies it.
- **You can't see the canvas.** Verify with tests, typecheck and build, and say plainly when something is unverified visually.
- **Rulings are recorded** in `docs/adr/` (0008 for the bug rulings) and docs/DESIGN.md Appendix A (bug list B1–B12, quirks Q1–Q8). Check there before "fixing" something that looks odd. Q1 (holding shield blocks thrust) is intentional.
- **Out of scope for v1:** DCA turrets, commercial release. Non-commercial and OSS only.
- **Branches and releases** ([ADR 0019](docs/adr/0019-branching-releases-and-versioning.md)): `development` is the default branch and where all work goes (commit history is kept there); `main` is the deployed branch, gets one squash-merge commit per release, and is what the Pi follows. Releases are tagged `vX.Y.Z`; the version lives in the root `package.json` (`X.Y.Z-dev` on `development`); add user-visible changes under `Unreleased` in `CHANGELOG.md` as they land. After a squash merge, merge `main` back into `development` (`-s ours`). CI runs only on a push to `main`, so run `pnpm typecheck`, `pnpm test` and `pnpm build` yourself. If you change the wire protocol, bump `PROTOCOL_VERSION` in `packages/shared/src/protocol.ts` and say so (players with an old page open get "protocol mismatch").
- Never commit to `main` (squash merges, tags, anything) except on Martin's direction, even when asked to prepare a release: get the go-ahead for that step.
- Commit only when asked. `mayhem.code-workspace` is the user's file, so leave it alone.

## Commands (pnpm workspace)

```
pnpm install        # settings: copy .env.example to .env only to change a value (ports, arena); every one has a default
pnpm dev            # client and server together (one terminal); play online from the menu in two windows (?lag=100&loss=5 simulates a bad link)
pnpm dev:client     # just the Vite client at http://localhost:5173
pnpm dev:server     # just the match server on ws://localhost:8787
pnpm test           # Vitest, core + shared + server
GOLDEN_UPDATE=1 pnpm --filter @mayhem/core test replay   # regenerate packages/client/public/golden (only when sim behaviour is changed on purpose)
pnpm typecheck      # tsc for core, shared, server and client
pnpm build
node tools/e2e-pwa.mjs      # headless Edge on the built page: service worker, cache, offline (needs pnpm build and `vite preview --port 5198`; the port is E2E_PWA_PORT)
node tools/e2e-menu.mjs     # headless Edge menu walk (needs vite on 5199 and PORT=8799 pnpm dev:server; the ports are E2E_* in .env); tools/e2e-touch.mjs is the phone one (headers say how)
pnpm convert-assets # regenerate packages/client/public/assets (level bitmaps from assets-src/, the rest from ../mayhem; needs Python + Pillow)
pnpm --filter @mayhem/server exec tsx ../../tools/bot-bases.ts   # bot-vs-bot win/death share per start base (measurement)
pnpm --filter @mayhem/server exec tsx ../../tools/check-level.ts  # level rules check (docs/LEVEL_DESIGN.md); warnings only, never a gate
```

Run test, typecheck and build before reporting a change as done. Stop only dev servers you started.

## Layout

- `packages/core` (`@mayhem/core`) — the pure simulation. **No DOM, clock, IO or `Math.random`.**
  - `sim.ts` — `createWorld`, `step(world, inputs)`; the world is plain data.
  - `bot.ts` — deterministic bots (`hunter` with BFS pathfinding, `turret`). `nav.ts` — the flyable-cell grid and path distance they share with `spawn.ts`, which picks the base a ship respawns on (ADR 0017).
  - `level.ts`, `mask.ts`, `tables.ts`, `input.ts`, `tunables.ts`.
  - `snapshot.ts` — `encodeWorld` / `decodeWorld` / `hashWorld`. **Any new `Ship` or `World` state field must be added to `SHIP_NUMBERS` / `SHIP_FLAGS` / the encoder** (a guard test fails otherwise).
  - `replay.ts` — `Recorder` and `replayLog` (input log + checkpoint hashes).
  - `test/` — Vitest; `helpers.ts` loads real assets from the client's public folder.
- `packages/shared` (`@mayhem/shared`) — wire protocol, `Connection` transport interface, `Predictor` and `ClientSession` (client netcode). No sockets, DOM or real clock.
- `packages/server` (`@mayhem/server`) — `Lobby` (routing) and `Room` (match logic, no timers/sockets; tested on a virtual clock), and `main.ts` (http + ws host). `Dockerfile` at the repo root; `deploy/` is the Raspberry Pi compose file (game plus Cloudflare Tunnel, docs/HOSTING.md). The arena's bots are easy (`ARENA_SKILL`).
- `packages/client` (`@mayhem/client`) — Vite + Canvas2D shell: input, split-screen rendering, debug panel (`panel.ts`), render interpolation, touch controls (`touch.ts`, maths in `shared/src/touch.ts`), gamepads (`gamepad.ts`, mapping and menu key repeat in `shared/src/gamepad.ts`), the data-driven menu (`menu.ts`). `vite.config.ts` makes the build id shown on the main menu. `assets-src/` keeps the original level collision bitmaps (rebuild with `tools/convert_assets.py`; see its README).
- `tools/convert_assets.py` — converts the legacy assets into `packages/client/public/assets/` (committed).

## Rules for the core sim

- **Fixed 40 Hz step.** One tick is the original's 0.025 s; every `dt/0.025` in the C++ is 1. Never couple the simulation to frame rate; interpolate in the renderer.
- **Deterministic.** Same inputs give the same world. Bots included (no randomness). Keep the determinism tests passing.
- Trig comes from the 360-entry tables (`sinDeg`/`cosDeg`), not `Math.sin`, in anything that affects sim state. Bots may use `Math` for decisions only.
- Collision is pixel-perfect: a level pixel is solid if non-black. Ship masks are 46 rotation frames of 32×32. Order per ship is debris → bullets → terrain, then ship↔ship kills both.
- Wrapping applies only on maps flagged `wrapx`, and consistently to ships, bullets and debris. Level 1 does not wrap.
- Keep core free of client concerns so it can run on a server later (server-authoritative netcode with client prediction is the plan).

## Testing gotchas

- Level 1's walls are dense. For open-space tests use coordinates inside the clear box at about (530,660), e.g. ships at (560,725), (576,725), (540,700), (620,700). Random positions are often inside rock and explode immediately.
- The spawn pair `[0,1]` is far apart (over 700 px), which is good for pathfinding tests.
- After changing physics or collisions, add or update a test in `sim.test.ts` or `combat.test.ts`.

## Client conventions

- One view per ship (bots included): 2 ships side by side, 3–4 in a 2×2 grid, with a shared minimap in the centre. Players always see every ship.
- Keysets: P1 `Z X C V G`; P2 arrows + Space; P3 `B N , M L`; P4 `Y U O I 0`. Other keys: `R` restart, `P` pause, `T` slow-mo, `\` single-step. Only with `?testing` in the URL (local play): `1`–`4` cycle controllers, `+`/`-` players, `[`/`]` level, `Tab` panel. Don't reuse a key that clashes with a keyset.
- Mobile is portrait and single player; local multiplayer is web only (Local play is hidden on a phone). On a phone (`pointer: coarse` or `?touch`) there is one view, a control band and no minimap. The scoreboard shows a person or robot head per ship.

## Status and next steps

Done: spike 1 (physics, landing, fuel, shield), debris, bullets, ship↔ship collisions, hunter/turret bots, split-screen, debug panel with tunables, powerups (5 types, configurable via tunables), sound effects, all 6 levels with the level 1 warp zone and wrapping view for levels 5–6, match modes (lives, wall collision, last standing, draw) with a game-over panel, and the game menu (`packages/client/src/menu.ts`: screens of entries; features register with `addScreen` / `addEntry`).

Bot rule (Martin): bots must only produce inputs a human could, e.g. no pressing, releasing and pressing thrust faster than a person can (`botHoldTicks`, enforced in `bot.ts` by `pressed()`; a test checks it). Do not tune bots by breaking this.

Bot skills live in `SKILLS` in `bot.ts` (easy/normal/hard, tuned by feel in the dev panel); every skill must keep the human-rate rule.

M2 done: snapshot/restore, replay, golden determinism logs (`/?selftest` in the browser), shared protocol package, CI workflow (runs on a push to `main`, Linux and Windows). Changing sim behaviour breaks the golden replays by design: regenerate them and say so. M3 done pending the gate play-test: online play with rooms, the always-on arena, bot fill modes and a container image (ARCHITECTURE §7, ADRs 0011-0013). Touch controls and the phone layout are built (DESIGN §14), and the game is hosted (docs/HOSTING.md). Also built: gamepad input, tap-to-turn on the phone slide pad (`tapMs`), smart respawn (ADR 0017, protocol 8: a ship respawns on the base farthest by path from the enemies; the first spawn is fixed), Time as the default game type. Not yet: reconnect, mobile sound, the PWA wrapper, kicking idle players (3.17), dropping level 4 (3.18). The first release (development into `main`, v0.1.0) is Martin's to do. **Start a new session at the "Where we are" and "Open items" parts of [docs/BUILD_PLAN.md](docs/BUILD_PLAN.md)**; Martin picks commit points.

Prefer small, reviewable changes. If you hit a decision that is Martin's to make (feel, scope, licensing), ask rather than guess. Record hard-to-reverse decisions as a new ADR in docs/adr (see docs/adr/README.md); ADRs are immutable, supersede instead of editing.
