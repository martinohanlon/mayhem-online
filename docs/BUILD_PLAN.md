# Mayhem Online — Build Plan (draft)

It refines the phases in [DESIGN.md §8](DESIGN.md) into milestones that can each be play-tested on their own. The order is a proposal. Every milestone ends with a **play-test gate**: Martin plays it and calls the feel before we move on. Size is rough effort for one person working with Claude (S ≈ a session, M ≈ a few sessions, L ≈ a week or more).

## Where we are

Done: milestones 1 and 2, and milestone 3 (online play with rooms, the arena, bot fill and a container image) apart from Martin's gate play-test. Next: milestone 4 (mobile).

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
| 1.7 | Gamepad input | S | Per-player mapping on top of the four keysets. |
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

How to try it: `pnpm dev:server`, `pnpm dev`, then open `http://localhost:5173/?online` in two browser windows (a lone window gets a bot after 10 s; `&lag=100&loss=5` simulates a bad link on that window). Or `docker build -t mayhem-online .` and `docker run -p 8787:8787 mayhem-online`, then `http://localhost:8787/?online`.

Gate: Martin plays across a real network with simulated 100 ms and 5% loss; own-ship feel stays close to local. Bullet hit fairness is judged here. Add lag compensation only if it is poor.

## Milestone 4 — Mobile (single player)

Goal: portrait, touch, solo against bots. Local multiplayer stays web only.

- 4.1 Portrait layout and the viewport size, which is still to be discovered. Keep it a tunable. (M)
- 4.2 Touch controls: thrust, rotate, fire and shield; design and tune by feel. (M–L)
- 4.3 Mobile audio: autoplay unlock, silent-switch and interruption handling, mixing for small speakers. (S)
- 4.4 PWA, then Capacitor wrapper for iOS/Android. (M)
- 4.5 Performance pass on a mid-range phone: mask collisions, bot pathfinding grid, canvas draw cost. (M)

Gate: Martin plays a full bot match on a phone.

## Milestone 5 — Polish and launch (non-commercial)

- 5.1 Extend the menu (from 1.6) with lobby, settings, name entry. (M)
- 5.2 Music and new OSS sound assets to replace the originals where wanted; visual refresh of art, with Lee. (L)
- 5.3 Reconnect/rejoin; spectators (the snapshot stream already serves them). (M)
- 5.4 Day-2 features, only if wanted: matchmaking, leaderboards, chat/emotes. (L)
- 5.5 Hosting decision and deployment; store submission if we go that way. (M)
- 5.7 Proximity sound: other ships' engines, shots and explosions get quieter with distance and are not heard when far away (from the play-test; needs per-source volume in `audio.ts`). (S–M)
- 5.6 Licence and credits pass: OSS licence for the repo, asset provenance, the original's shareware status noted. (S)

## Cross-cutting, from now on

- **Tests:** `pnpm test`, `typecheck` and `build` pass before each handoff. Add a core test with every sim change.
- **CI:** add GitHub Actions (typecheck, test, build) once the repo is pushed. (S)
- **Docs:** README progress log and DESIGN §10 decisions kept current. AGENTS.md updated when conventions change.
- **Commits:** Martin chooses commit points.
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
