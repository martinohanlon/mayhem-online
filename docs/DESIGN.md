# Mayhem Online — Initial Design Thoughts

Status: **design history and rationale, brought up to date 2026-12-24.** The stack and architecture are now decided (ADRs 0002 to 0019) and described as built in [ARCHITECTURE.md](ARCHITECTURE.md); the order of work is [BUILD_PLAN.md](BUILD_PLAN.md). Product decisions are in §10, menus and modes in §13, the phone layout in §14. Sections 1 to 9 are the original thinking, kept as written except for status notes marked *Update*.

Source material: the existing C++/Allegro 5 code base at `../mayhem` (~5.5k lines, reviewed in full for the simulation parts; menus/intro/input mapping skimmed).

---

## 1. Goals

1. Mayhem playable on **modern hardware and platforms**, especially **mobile** (iOS / Android) and **the browser**.
2. **Online multiplayer** (2–4 players) as a first-class feature, not a bolt-on. The original only did local split-screen (the `netgame.cpp` UDP code is a dead stub, guarded by `#ifdef __NETSUPPORT__`).
3. **Feel like Mayhem.** The thrust/gravity/inertia handling is the game. It must be preserved, not "improved".
4. Keep the game small, fast to load, and cheap to host.

Non-goals (for now): new game modes, 3D, persistent accounts/progression, monetisation. Worth revisiting once the core is fun online.

---

## 2. What exists today (code review summary)

### 2.1 Game in one paragraph
2–4 ships fly in a gravity well over a tall pixel-art level (792×1200). Controls are five buttons: rotate left, rotate right, thrust, shield, fire. Fuel drains on thrust, refills on landing pads ("platforms"). Shield blocks bullets but drains and disables thrust. Last ship with lives wins. Powerups drop when a ship dies. Optional "DCA" turrets shoot ships that get near. Some levels wrap horizontally.

### 2.2 Code map

| File | Responsibility | Port relevance |
|---|---|---|
| `physics.cpp` | Ship integration (gravity, thrust, friction, impact), landing test | **Core sim — port exactly** |
| `command.cpp` | Turns 5 booleans into ship state changes (rotate, thrust, shield, fire) | **Core sim** |
| `vaisseau_data.*` | Ship state + tuning constants; fuel/shield drain/refill; per-angle collision masks | **Core sim** |
| `collision.cpp` | Pixel-perfect ship↔level, ship↔ship, bullet/debris/DCA↔ship | **Core sim** |
| `player_view.cpp` | Despite the name, also holds bullets, debris, DCA, warps, explosions (mixed with rendering) | **Core sim logic tangled with drawing — needs untangling** |
| `option.cpp` | Powerups (5 types) | **Core sim** |
| `platform_data.*` | Level definition + loading | Becomes data files |
| `battle_sequence.cpp` | Match setup, the per-tick update order, split-screen layout, hard-coded level tables | Orchestration + **level data to extract** |
| `game_mgr.cpp` | Allegro init, event loop, fixed-ish ~65 FPS tick | Replaced |
| `intro_sequence.cpp`, `menuhandler.cpp` | Menus/intro | Rebuilt as UI |
| `mapping_*.cpp`, `xc.cpp`, `player_input.cpp` | Keyboard/XInput mapping | Replaced by input layer |
| `soundfx.cpp` | Looping + one-shot SFX | Replaced |
| `netgame.cpp` | Windows-only UDP stub | Discard |
| `allegro_compatibility.*` | Shims; the "fixed-point" functions are actually `double` | Discard |

### 2.3 Simulation facts that matter for the port

These are the details a re-implementation must pin down.

**Tuning constants** (`battle_sequence.cpp`, `vaisseau_data.h`, `option.h`):
- Physics: `g=0.07`, x/y friction `0.984 / 0.99`, accel and velocity coefficients all `0.6`, shot-impact coefficient `0.2`.
- Ship: thrust `0.32` (`0.47` with thrust powerup), rotation `8°` per tick, fuel `1284` (−1/tick thrusting, +8/tick refuelling, −3 per shot), shield `214` (−2/tick, +2/tick recharge; −1 with slow-shield powerup).
- Bullets: speed `5.1` px/tick + ship velocity/3.5; max 50 per ship; 1-pixel-ish hit test on the ship mask. DCA bullets speed `1.1`, max 3 per turret.
- Powerups: appear 49 ticks after a death, live 150 ticks, held 1500 ticks. Five types (max fuel, slow shield, back shot, triple shot, thrust).
- Landing: must be over a platform's x-range, within 0–3 px of its y, moving down, angle within ±20°; bounces at `vy/1.2`, `vx/1.1`; "landed" when |v| < 1.

**Time base is 0.025 s (40 Hz).** Everything is written as "per 0.025 s tick" and then multiplied by `dt/0.025` where `dt` is the real frame delta (clamped to 0.1 s). The loop runs at a target of 65 FPS.

**Collision is pixel-perfect and central to the feel.**
- The level is a 792×1200 bitmap; "solid" = any non-black pixel (levels 1–5 use the art itself, level 6 has a separate collision bitmap).
- Each ship has a precomputed 32×32 mask for each of 46 rotation frames (360/8 + 1).
- Ship↔ship is bounding-box then per-pixel mask overlap.
- Bullets test a 2×2 pixel area against the level and a ~4-pixel neighbourhood against ship masks.

**Levels** are 6 hard-coded tables in `battle_sequence.cpp`: platform rectangles, DCA positions/ranges, edge/wrap config, and level 1 has a hard-coded warp zone (two teleport boxes). Per-level asset paths for art, minimap, collision bitmap.

**Presentation** is split-screen: each player gets a viewport that follows their ship, with a shared minimap in the centre. Particles/bullets are drawn as 2×2 pixels directly into the level buffer.

### 2.4 Problems in the existing code that shape the new design

1. **Simulation is frame-rate dependent and non-deterministic.** Acceleration and position are scaled by `dt/0.025`, but friction is applied once per frame *unscaled*, so the game plays differently at 60 vs 144 Hz. Bullets and debris use inconsistent scaling. This is incompatible with networked play and prediction, and is the single most important thing to fix. The fix is a **fixed 40 Hz simulation step** with rendering interpolated between steps — which also matches how the physics were originally tuned.
2. **Simulation and rendering are intermingled.** e.g. `plot_tir` draws pixels into the level buffer while moving bullets; `draw_debris`, `draw_explosion`, `gestion_option` all both update and draw. The new sim must be a pure function of state + inputs with zero graphics dependency.
3. **Quirks and probable bugs** — the full triaged list is in **Appendix A**; examples:
   - `init_vaisseau_data` assigns `speed_shield_force_up = speed_shield_force_down` (works only because both are `2`).
   - `test_collision` uses `(angle & 0xff) <= 12 || >= 243`, a leftover from the Amiga's 0–255 angle unit, applied to angle in degrees — the "safe landing" window is effectively wrong in degrees. `test_landed` uses `≤20 / ≥340`.
   - `InitMappingAndControls` calls `init_mapping_joy(..., playercontrols[joystickno] % 4)` — indexed by joystick number rather than player number, which looks wrong. (Input mapping is being replaced anyway.)
   - `vaisseau->angle = angle_precise` truncates, so angle is effectively integer degrees while mask frame is `angle / 8` (integer division).
   - `mega_collision_test` order matters (debris → DCA → backshot → shot → terrain), and a ship killed earlier in the order can't be killed again; ship↔ship kills both.
   - Debris physics has hacks (adds fractions of the dead ship's velocity, then zeroes it).
4. **Hard-coded data**: levels, assets, platform tables → must be data files.
5. **Original assets are 8-bit paletted BMPs** with black as the transparency colour. Need conversion.

### 2.5 Things that are *good* and should be kept
- Tiny rule set, five inputs — perfect for touch.
- Tiny state: 4 ships, ≤ ~200 bullets, 8 debris per ship, a handful of powerups. A full world snapshot is well under a kilobyte or two. This is great for networking.
- Fully fixed-size level (no procedural content, no big world streaming).

---

## 3. Key architectural ideas

### 3.1 Separate the game into three layers

```
┌─────────────────────────────────────────────────────┐
│ Client shell: UI, menus, rendering, audio, input    │  platform-specific / swappable
├─────────────────────────────────────────────────────┤
│ Net layer: transport, lobby, prediction, interp     │
├─────────────────────────────────────────────────────┤
│ Core sim ("mayhem-core"): pure, deterministic,      │  runs identically on client AND server
│ fixed-step, no I/O, no graphics, no clock           │  (and in tests, and in bots)
└─────────────────────────────────────────────────────┘
```

`step(state, inputs[4]) -> state'` at a fixed 40 Hz, with level data passed in. Everything else hangs off that. This one decision gives us: server authority, client-side prediction, replays, bots, automated tests, and the freedom to change renderer or platform later.

### 3.2 Determinism
Use the sim on both client and server, so it should be deterministic *enough* that prediction rarely diverges, and exactly reproducible on the server. Concerns:
- JS/TS numbers are IEEE doubles; basic arithmetic is deterministic across engines, but `Math.sin/cos/acos` results are **implementation-defined** and can differ between V8, JavaScriptCore (iOS) and SpiderMonkey in the last bits.
- Mitigation is easy here: angles move in whole degrees, so **precompute sin/cos tables at build time** (360 entries) and use only `+ − × ÷`. Fixed-point integers are the stricter alternative if we later want bit-exact rollback.
- Random numbers (powerup type) use a seeded PRNG in sim state, not `Math.random`.

### 3.3 Level & asset pipeline
A build-time tool turns the legacy assets into runtime assets:
- BMP → PNG/WebP (black → alpha).
- Level collision bitmap → 1-bit mask (792×1200 ≈ 119 KB packed, trivially compressible).
- Ship masks → generated at build/load for the 46 rotation frames from the sprites (same way the original does it), or pre-baked.
- Level tables from `battle_sequence.cpp` → `levels/levelN.json` (platforms, DCA, wrap, warps, spawn points, asset refs).
- WAV → OGG/AAC (iOS Safari wants AAC/MP4 or WAV; plan for both).

### 3.4 Rendering on modern screens
- Native resolution is low (sprite 32 px, level 792×1200). Keep the pixel-art look: render at logical resolution and integer-scale / nearest-neighbour upscale. Do not re-author art yet.
- Original is **portrait-tall level, landscape split-screen**. On a phone the sensible layout is a **single camera following the local player** with a small minimap/radar and on-screen HUD (fuel, shield, lives). Split screen is kept for local/hotseat on tablets/desktop only (if at all).
- Bullets/debris drawn as sprites/points in the renderer, not burned into the level bitmap.

### 3.5 Input
Five actions → very touch-friendly: two thumbs, left = rotate L/R, right = thrust/shield/fire. Keyboard mappings carry over from the old defaults (README table). Gamepad (Xbox layout): left stick or D-pad turns, A or the left trigger thrusts, X or the right trigger fires, B or the left bumper shields, Start is the menu; the first pad is ship 1's, and so on. Input is sampled once per sim tick and sent as a 5-bit bitfield, which is also the entire network input payload. On a phone see §14.

---

## 4. Technology options

### Option A — TypeScript everywhere (recommended starting point)
- **Core sim**: TypeScript package, shared by client and server.
- **Client**: PixiJS (WebGL, with Canvas fallback) or plain Canvas2D; Web Audio. Ships as a **PWA** (installable, offline-capable for local/bot play) and wrapped with **Capacitor** for App Store / Play Store.
- **Server**: Node.js running the same sim. Either a framework like [Colyseus](https://colyseus.io/) (open-source, TypeScript, room-based; gives rooms, matchmaking, state sync) or a small custom WebSocket server (the game is small enough that this is realistic).
- Pros: one language, **same sim code on both ends** (the main prize), zero-install browser play, trivial sharing of a link to join a room, fast iteration, cheap hosting.
- Cons: JS performance ceiling (not a concern at this scale — pixel mask tests on 4 ships are cheap); App Store wrapper quirks; audio latency/autoplay rules on iOS Safari.

### Option B — Godot 4
- Good native mobile export, built-in editor, input/touch handling, audio.
- Web export exists, but its [docs](https://docs.godotengine.org/en/4.8/tutorials/networking/webrtc.html) note that browsers only expose WebSocket and WebRTC (no raw UDP/TCP), and web builds are heavier to download than a hand-written JS bundle (*I did not verify mobile-browser performance — worth a spike if we pick this*).
- Server could be a headless Godot build running the same GDScript sim, which keeps "same code both ends", but cloud hosting/ops story is less standard than Node.
- Reasonable if we mostly care about native apps and want an editor; weaker for "click a link and play".

### Option C — Rust core → WASM (+ thin web/native shells)
- Strictest determinism (integers/fixed-point, no engine variance), best server performance, one sim shared with native iOS/Android via FFI.
- Highest complexity and slowest iteration. Not justified by this game's scale. Can be a later optimisation: if the sim is pure and well-tested in TS, porting it is mechanical.

### Option D — Unity / similar
Strengths: mature mobile export (iOS/Android), editor tooling, audio/input/touch handled, big ecosystem, netcode packages (Netcode for GameObjects, third-party like Photon/Mirror-style stacks).

Why it's a weaker fit *for this project* (judgement, not benchmarked):
- **Browser-first is a stated priority.** Unity WebGL builds have a large download and slow startup, and mobile-browser support is the weakest part of Unity's platform story. A TS bundle is small and loads near-instantly from a link.
- **Server = same sim.** With TS the exact simulation code runs in Node on the server. In Unity the server is a headless Unity build (heavy, costlier to host) or you re-implement the sim in another language and keep both in sync — the exact drift we want to avoid.
- **Determinism and pixel-perfect collision** are things we want full control over; engine physics/floating point/rendering pipelines are mostly in the way for a game whose core is a bespoke 40 Hz pixel-mask sim.
- **Dev loop and testing:** a pure TS sim is unit-testable in milliseconds and runs in CI; no editor/scene files, trivially diffable in git, friendly to AI-assisted workflows.
- **Hosting/cost:** a small Node container vs headless Unity instances; matches the "small local container to start" plan.
- **Licensing/terms** of a commercial engine are an ongoing dependency (this is a hobby/OSS project).

Where Unity would win: if native mobile polish (haptics, store features, native audio, advanced rendering/effects) became the priority over browser reach, or you wanted a full visual editor for level/art work. Neither is a v1 need, and because the core sim is engine-independent, a Unity (or Godot) *client* could still be added later against the same server.

**Recommendation:** Option A, with the core sim kept dependency-free so a port (Rust/WASM) or renderer swap stays possible. Prove it with a spike (§8) before committing.

---

## 5. Networking

### 5.1 Constraints
- Browser clients: only **WebSocket (TCP)**, **WebRTC DataChannel** (can be unreliable/UDP-like), or **WebTransport** (QUIC datagrams). Raw UDP is not available. Current guides in 2026 describe WebTransport as promising but with browser support still settling; WebSocket is the safe baseline ([overview](https://app.cinevva.com/guides/multiplayer-browser-game)). *(Secondary sources — verify browser support, esp. Safari/iOS, before relying on it.)*
- 2–4 players, small state, fast gameplay (bullets move 5 px/tick, ships turn 8°/tick ⇒ latency is felt).

### 5.2 Model options

| Model | How it works | Fit |
|---|---|---|
| **Server-authoritative + client prediction + reconciliation** | Clients send input; server runs the sim and broadcasts snapshots; client predicts own ship immediately, rewinds/replays inputs on correction, interpolates remote ships | Standard, cheat-resistant, works over a relay server, tolerant of jitter. **Recommended.** |
| **Deterministic lockstep / rollback (GGPO-style)** | Everyone runs the sim, exchange only inputs, predict remote input and roll back when wrong | Elegant for this game (tiny state, 5-bit inputs, 4 players) *but* needs bit-exact determinism across all platforms, and is cheat-prone without an authority. Rollback is a peer-to-peer technique distinct from server-authoritative prediction. |
| Lockstep with input delay | Wait for everyone's input | Latency felt on every action. No. |

Because the sim is tiny, a **hybrid** is attractive: the server is authoritative, and clients do prediction by **re-simulating the whole world** (not just their own ship) from the last server snapshot plus known inputs — that is effectively rollback with the server as referee, and it handles ship↔ship collisions and bullets better than "predict only my ship".

### 5.3 Proposed approach (v1)
- Server tick: 40 Hz (matches the sim). Snapshots to clients at 20 Hz (every 2nd tick) first; tune later. Full-state snapshots to start (they're small), delta-compress only if needed.
- Client → server: input bitfield per tick with sequence number (plus redundancy of the last N inputs to survive loss).
- Client: predict own ship; render remote ships ~100 ms in the past with interpolation.
- Server validates and arbitrates deaths/kills; the shooter's client does not decide hits. Consider small lag-compensation for bullets later, if hit feel is poor.
- Transport v1: **WebSocket** (works everywhere, simplest). Abstract the transport so WebRTC/WebTransport can be added later for lower tail latency, since TCP head-of-line blocking hurts on lossy mobile networks.
- Rooms: create/join by short code or link, plus quick-match. Bots to fill empty slots are cheap given a pure sim.
- Host: Node on any container host or edge platform; one process can run many rooms. Pick region(s) for latency. *(Hosting choice deferred — see open questions.)*

### 5.4 Other online features to think about (later)
Reconnect/rejoin, spectators (snapshot stream is already the protocol), replays (inputs + seed), ranked/leaderboards, text/emote chat, cheating (authoritative server covers most of it), abuse/moderation if there's free text.

---

## 6. Proposed repo structure (indicative)

*Update: built as `packages/core`, `shared`, `client`, `server` (pnpm workspace), with `tools/convert_assets.py` instead of an `assets-tool` package, converted assets in `packages/client/public/assets`, the original level bitmaps in `assets-src/`, and `deploy/` for hosting. See [ARCHITECTURE.md](ARCHITECTURE.md) §1.* The sketch below is the original proposal.

```
mayhem-online/
  docs/DESIGN.md
  packages/
    core/        # pure sim, level data types, tests (no DOM, no Node APIs)
    assets-tool/ # legacy BMP/WAV -> PNG/OGG/JSON converter
    client/      # renderer, input, audio, UI, net client
    server/      # room/game server using core
  assets/        # converted runtime assets (+ source/legacy ref)
  levels/        # level JSON
```
Monorepo, TypeScript, simple tooling (pnpm + Vite + Vitest). Details to be agreed.

---

## 7. Fidelity & testing strategy

*Update: step 2 (a headless build of the original and golden traces against it) was dropped: the game feels right and it was a large piece of work for little gain ([ADR 0009](adr/0009-no-original-comparison-harness.md)). Regression protection is the input-log replay with golden logs of our own sim ([ADR 0004](adr/0004-snapshot-and-replay-as-determinism-contract.md)); bug rulings are in [ADR 0008](adr/0008-original-bug-rulings.md). Martin's play-testing remains the judge of feel.*

Preserving the feel is the risk. Proposed:
1. Write the new sim from the C++ code, line-by-line first, **refactor only after parity**.
2. Build a **headless reference build** of the original (strip Allegro rendering, keep physics/collision), or instrument the existing game, to dump per-tick traces (positions/velocities for scripted input sequences at a fixed 0.025 s step). Compare to the TS sim's traces ("golden tests"). Because the original is frame-rate dependent we pin the reference to a fixed dt.
3. Explicitly decide on each quirk in §2.4 (keep vs fix) and record it.
4. Side-by-side play-test by Martin: the final judge of "feels right".

---

## 8. Suggested phases

*Update (2026-12-24): phases 0 to 3 are done and the game is hosted (milestones 1 to 3 in the build plan). Phase 4 (mobile) has the phone layout and touch controls built and play-tested; PWA, mobile audio and performance are open. Phase 5: the lobby, sound and menus are done; matchmaking, reconnect and store submission are not. Gamepad input, smart respawn and the rolling arena were added along the way. Status and numbering: [BUILD_PLAN.md](BUILD_PLAN.md).*

0. **Decisions** (this doc): stack, scope, art/licence questions below.
1. **Spike (days):** core sim for one ship + level 1 + a Canvas renderer in the browser; keyboard; prove physics parity and 40 Hz fixed step with interpolated rendering.
2. **Full single-device sim:** all ship mechanics, bullets, debris, powerups, wrap/warps, all 6 levels via the asset pipeline; 2–4 player local multiplayer on one screen (web/desktop; also the test harness); first bot opponent (also the mobile single-player mode).
3. **Online alpha:** Node server, WebSocket, rooms, prediction/reconciliation, 2–4 players, desktop browsers.
4. **Mobile:** touch controls, layout, PWA, then Capacitor wrapper; audio/autoplay handling; performance on mid-range phones.
5. **Polish & launch:** matchmaking, lobby, reconnect, sound, menus, tuning, store submission.

---

## 9. Risks

| Risk | Mitigation |
|---|---|
| Feel drifts from the original | Fixed step, replay-locked golden logs of our own sim, and Martin play-tests early (original-trace comparison dropped, ADR 0009) |
| Latency on mobile/TCP makes combat feel bad | Prediction; transport abstraction; early real-device network testing; consider WebRTC/WebTransport |
| Cross-engine float differences cause desync | No trig in sim (tables), server authoritative, optionally move to fixed-point |
| iOS Safari quirks (audio unlock, PWA limits, WebTransport support) | Capacitor wrapper; test on real devices early |
| Licensing of legacy art/sound | Non-commercial, treated as fair use, original author unreachable — accepted risk; revisit if scope changes |
| Scope creep (modes, progression, accounts) | Hold the line at "Mayhem, online, on a phone" for v1 |

---

## 10. Decisions (from Martin) and remaining open questions

### Decided
| Topic | Decision |
|---|---|
| Licensing / provenance | Original game is 35+ years old, distributed as shareware; original developer contacted with no response; treated as fair use. All new assets (Martin / Lee) are OSS. **Non-commercial release only** — this removes the main licensing risk; if that ever changes, revisit. |
| Platform priority | **Browser first** for development and testing; mobile wrapper later. |
| Fidelity | **Feel first.** Obvious bugs get fixed (see §2.4); quirks that affect feel are kept unless clearly wrong. |
| Frame-rate coupling | **Remove it.** Fixed-step simulation, rendering decoupled. Feel is preserved by tuning the step to match the original 40 Hz behaviour. |
| Mobile layout | **Vertical (portrait) screen** — the maps are portrait by design. Viewport size sits between the original's small view and the rewrite's screen-dependent view; **to be discovered during development** (make it a tunable). |
| Player model | **Anonymous quick play** first. Matchmaking, leaderboards, accounts are "day 2". |
| Local play | **2–4 player local play: web (desktop/large screen) only.** **Mobile is single player** (vs bots / online). |
| Bots | **In scope; start simple** (enough to enable testing). Also serve mobile single player and empty online slots later. |
| DCA turrets | **Out of v1.** Optional feature never in the original; maybe added back later. |
| Stack | **Node + TypeScript** confirmed. |
| Bug triage | Rulings recorded in Appendix A (✅ Ruling). |
| Working style | Martin **play-tests every iteration, particularly for feel.** Work in small, runnable increments with a playable build each time (see §12). |
| Game modes | Same as original (last ship standing; wall-collision option; DCA deferred, see above). |
| Hosting / budget | Started with a small local container; **now a Raspberry Pi 4 in Docker behind a Cloudflare Tunnel at mayhem-game.net** ([HOSTING.md](HOSTING.md)). |
| Name | "Mayhem Online". |
| Art | Visual refresh later; pixel-faithful for now. |

### Still open
1. **Remaining Appendix A items without a ruling:** B11/B12 vanish with the rewrite; Q4–Q8 default to *keep* — flag if you disagree.
2. **Viewport size** on portrait mobile — a tunable to find in dev.
3. **Bot behaviour** — built (hunter and turret, three difficulties, human-input-rate rule: [ADR 0010](adr/0010-bots-obey-human-input-limits.md)); difficulty values stay open to tuning by feel.

---

## 11. Sources / further reading

- Godot networking via WebRTC and web export limits: <https://docs.godotengine.org/en/4.8/tutorials/networking/webrtc.html>
- Colyseus (TypeScript multiplayer framework): <https://colyseus.io/>
- 2026 overview of browser multiplayer options (WebSocket / WebRTC / WebTransport, Colyseus, Nakama, geckos.io): <https://app.cinevva.com/guides/multiplayer-browser-game>
- Rollback netcode vs authoritative prediction: <https://crux.supercraft.host/blog/rollback-netcode-explained/>, <https://edgegap.com/blog/how-to-mitigate-latency-in-multiplayer-games-input-delay-vs-rollback>
- Unity Netcode prediction notes (determinism caveats): <https://docs.unity3d.com/Packages/com.unity.netcode@1.5/manual/prediction-details.html>

*Web sources above came from quick searches, are mostly secondary, and should be verified before any decision depends on them.*

---

## 12. Working agreement: iterate on feel

- Martin play-tests **every iteration**; feel is the acceptance test, not unit tests alone.
- Every increment ends in something **playable in the browser** (one command to run, ideally a hosted dev URL or `pnpm dev`).
- All feel-relevant numbers (gravity, friction, thrust, rotation step, landing window, viewport size, bullet speed, DCA rate...) live in **one tunables file** with a live debug panel to adjust at runtime, plus a "reset to original" button.
- **Original vs fixed toggles** for each Appendix A item that changes feel, so a bug fix can be A/B tested in seconds.
- Changes are small and described in terms of what Martin should notice ("landing window now ±20°"), so feedback maps to a change.
- Golden-trace tests protect the settled behaviour once Martin signs it off; regressions in feel are then caught automatically.

## 13. Game modes, scoring and menu flow (agreed 2026-12-23)

This section is the source of truth for what the player sees and how a match is scored. It replaces the menus built so far (a flat local menu plus a Play online screen), which were disjointed. How it is built is in [BUILD_PLAN.md](BUILD_PLAN.md) (3.9 to 3.13); each decision that is hard to reverse gets an ADR.

### 13.1 Game modes

| Mode | Settings | The match ends when | Respawn |
|---|---|---|---|
| **Lives** (as today) | 0 to 19 lives each | one ship is left standing (simultaneous finish is a draw) | until lives run out |
| **Time** | 2, 5 or 10 minutes | the clock runs out; most kills wins, a tie goes to fewer deaths, still tied is a draw | always |

A first-to-N Kills mode was considered and left out for now (decided 2026-12-23).

Every ship keeps **kills** and **deaths** in every mode. Wall collision is the **Hardcore** setting: Off (bounce, the default) or Crash! (a wall kills, as the original). The arena is Hardcore Off.

**Scoreboard** (revised 2026-12-23 after play-testing): Lives mode shows lives left per ship; Time mode shows kills and deaths per ship and the time left. Each ship shows a **head icon in its colour, a person or a robot**, instead of "P1", so you can see who is a bot (built 2026-12-23). When a person joins a running match (taking a bot's ship) or leaves (a bot takes over) the scoreboard is replaced for a few seconds by a banner in that ship's colour: "Player 3 joined", "Player 3 left, a bot takes over". **Online** (one view, phone-sized): one strip across the top of your view, your own ship marked, and no minimap. **Local** (split screen): in the middle column, the clock above the minimap and the scores below it, so it is never hidden under a player's view. Ship colours as in the rest of the game. Text is large enough to read at the default size; the match-end panel is large, centred and in the winner's colour.

### 13.2 Menu flow

```mermaid
flowchart TD
  main[Main menu] --> quick[Quick play] --> game
  main --> local[Local play] --> startL[Start game menu] --> game[Game]
  main --> online[Online play]
  online --> host[Host a game] --> startH[Start game menu] --> lobby[Lobby] --> game
  online --> join[Join a game: enter code] --> lobby
  main --> settings[Settings]
  main --> credits[Credits]
```

**Main menu**

| Entry | What it does | Goes to |
|---|---|---|
| Quick play | Join the arena: players and bots (easy bots), 5 minute matches, rolling maps, instant action | straight into the game |
| Local play - split screen | Split-screen multiplayer on this device (hidden on a phone) | Start game menu |
| Online play | Host or join a game | Online play menu |
| Settings | to be decided | Settings |
| Credits | "Mayhem Online: a rebuild of Mayhem 2, a rebuild of Mayhem, the Amiga shareware game." Names to be added | Credits |

The main menu also shows the **build id** as small print under the key hint: `version 0.0.1 (commit, date)`, so a bug report names the build.

**Online play menu**

| Entry | What it does | Goes to |
|---|---|---|
| Host a game | Create your own game | Start game menu, then the lobby |
| Join a game | Got a code? | code entry, then the lobby |

**Start game menu** (shared by local play and hosting)

| Entry | Choices | Notes |
|---|---|---|
| Start game | | local: starts the split-screen game. Host: opens the lobby |
| Players | 2 to 4 | |
| Player types | human, bot or any, per player | `any`: a seat a person can take, else a bot (online only; see open question 4) |
| Bot difficulty | easy, normal, hard | |
| Level | 1 to 6, or random | |
| Game type | lives or time | with its own option: Lives (0 to 19), or Time (2, 5 or 10 minutes; 2 is the default) |
| Hardcore | Off (default: walls bounce and cost shield, ADR 0020) or Crash! (a wall kills) | |

**Lobby** (hosted games)

| Part | What it shows or does |
|---|---|
| Code | the room code, XXXX, and a Copy invite link button (the link itself is not shown) |
| Waiting for players | how many of the seats have a person: 1/X |
| Start | host only: the host chooses when to start; seats nobody took are played by bots. There is no automatic start |

### 13.3 What this changes in what exists

| Today | Becomes |
|---|---|
| Arena: always-on, four bots, one level, no end ([ADR 0013](adr/0013-online-menu-arena-and-fill-modes.md)) | a rolling 5 minute timed game that changes map each match; reached by Quick play |
| Quick match by settings; empty seats fill with bots after a countdown, or on host Enter, or never ([ADR 0012](adr/0012-rooms-quick-match-and-bot-fill.md), 0013) | no quick-match rooms and no countdown; the host starts the game and per-seat player types decide who plays each seat |
| Menus: a long local menu with a Play online screen | the tables above |
| Match rules: lives only | two modes (Lives, Time), with kills and deaths counted in both |
| Name entry (old plan 5.1) | not in this flow: dropped for now |

### 13.4 Decisions on the open questions (Martin, 2026-12-23)

1. **Winner of a Time game:** most kills; a tie goes to fewer deaths; still tied is a draw. Built in 3.9 (`timedWinner`).
2. **Kills mode:** not in v1. The game types are Lives and Time.
3. **Kill credit:** a kill is a ship destroyed by another ship's bullet. A wall crash, debris, ramming and hitting yourself count as a death and give nobody a kill. Built in 3.9.
4. **Player types:** Human = a person on this device (local) or a seat reserved for a person (online); Bot; Any = open, a person may take it before the host starts, otherwise a bot plays it. Local play offers only human and bot. (3.10)
5. **Joining a hosted game that has started:** allowed only into seats set to `any`; `bot` and `human` seats stay as they are. (3.10)
6. **In-game menu:** Esc opens Resume, Leave to the main menu, Settings; in local play it also pauses. Leave game asks "Leave the game?" with Yes, leave (the first row, so Enter confirms) and No, keep playing. (3.12)
7. **Random level:** in a hosted game the server picks when the game starts and the lobby shows it; in local play it is picked at start. (3.12)
8. **Mobile:** Quick play is the phone's way in and Local play is hidden on phones, as ADR 0006 says. (M4)

---

## 14. Mobile layout and touch controls (proposed 2026-12-23, from Martin's sketch)

Status: built in the browser (milestone 4.1 and 4.2, see ARCHITECTURE section 6, Touch) and now being tuned by feel. The numbers are starting points: `?dead=`, `?autofire=` and `?tap=` try other values. A quick tap on the slide pad turns the ship exactly one step (8 degrees), so small taps aim; a finger held longer than the tap time (50 ms, set by feel on a phone) turns continuously. Added when building: the phone's Back button acts as Esc, and menus get a tappable Back row.

### 14.1 Layout

Portrait only. The game view fills the top of the screen and the controls sit in a band along the bottom, where both thumbs rest. There is no minimap on a phone (as decided for online play in 13.2); the one-line scoreboard strip across the top is the only HUD apart from the ship's own fuel and shield gauges.

```
+--------------------------------+
| 0:42   K 3  D 1  K 0  D 2   [=]|  <- strip: clock, scores, pause/menu
|--------------------------------|
|                                |
|                                |
|                                |
|          GAME VIEW             |
|     (one camera, follows       |
|      your ship; portrait)      |
|                                |
|                                |
|                                |
|   fuel ||||||||   shield |||   |  <- gauges (drawn over the view)
+--------------------------------+
|  <-  |  ->      F  [F+T]  T   S |
| (    :    )    (  )(  )(  ) ( ) |  <- control band, about 25% of height
+--------------------------------+
  slide pad          fire cluster
```

Zoomed in on the control band (Martin's sketch, tidied):

```
 LEFT THUMB                        RIGHT THUMB

 +---------------------+         ___     ___
 |  <--    dead   -->  |        /   \___/   \     ___
 |  LEFT   zone  RIGHT |       |  F  | * |  T |   /   \
 |  ...slide across... |        \___/ ___ \___/   | S |
 +---------------------+            ^              \___/
                              combo: fire + thrust
```

- Left thumb: one wide pad. The thumb can start on either side and slide across without lifting; the pad behaves like a single control with three states: left, none (dead zone in the middle), right. It is not two buttons, so rolling the thumb from left to right never has a gap where neither is pressed except the dead zone itself.
- Right thumb, left to right: **Fire**, **Thrust**, **Shield**. Fire and Thrust touch in the middle and the overlap is a fourth, combined target: **Thrust + Fire**, so a ship can thrust and shoot at once with one thumb.
- A small pause/menu button in the top-right of the strip opens the in-game menu of 13.2 (Resume, Leave game, Settings).

### 14.2 Behaviour

| Control | Rule |
|---|---|
| Slide pad | Position of the finger decides the state. Left of the dead zone = rotate left, right of it = rotate right, inside it = nothing. The dead zone is the small gap between the two arrows, the same 8 px gap as between every other pair of buttons (about 8% of the pad on a phone; it was 20% until 2027-01-01, when the arrows were made bigger), centred. The finger is captured on touch-down, so sliding past the edge of the pad stays at left or right. Starts as an absolute pad (the centre is always the centre); a relative pad whose centre is where the thumb lands is an alternative to try if absolute feels cramped |
| Thrust | Held while touched |
| Shield | Held while touched. Shield stops thrust and fire in the sim already (Q1 and Q3), so a thumb rolling from Thrust onto Shield behaves as expected |
| Fire | A touch fires once at once; keeping it held then **auto-fires** at a slower rate than a person can tap by hand, so tapping faster beats holding. Starting values: first shot on touch-down, then one shot every 10 ticks (4 a second); a quick tapper can manage about 6 to 8 a second |
| Thrust + Fire | Holds Thrust and auto-fire together |

Sim constraint that shapes this: the sim fires only on the **press edge** of the fire bit (Q3, kept), and each shot costs fuel. Auto-fire is therefore a client-side pulse: the client sets the fire bit for 2 ticks, clears it for the rest of the interval, and sends that. The network input is still the same 5-bit field and the sim and server do not change; the pulse obeys the same human-rate rule as bots (bots may only produce inputs a human could), because it is no faster than a thumb can tap.

Both thumbs work at once, so the input code needs per-finger tracking (pointer events with capture), `touch-action: none`, no page scroll, zoom or long-press menu, and a re-check when a finger slides off one target onto another (Thrust to Shield, Fire or Thrust to Thrust + Fire).

### 14.3 Open points to settle by playing

1. Auto-fire interval: 10 ticks to start; the fuel cost per shot makes holding fire expensive, so it may want to be slower still.
2. Size of the dead zone, and absolute versus relative slide pad.
3. Button sizes and spacing for small hands and big phones; the overlap target for Thrust + Fire is the fiddly one.
4. A left-handed setting that mirrors the bands (slide pad right, fire cluster left): cheap to add, can wait.
5. Whether to show faint labels (L, R, F, T, S) on the controls or icons only.
6. Haptic tick on press where the browser allows it.
7. Landscape on a phone is out of scope for v1: the maps are portrait.

**Settled by play-testing (2026-12-24):** absolute pad with a dead zone (good on a real phone); a short tap on the pad is one 8 degree step (`tapMs`, 50 ms), because a 2 to 4 tick tap turned too far to aim. Still open: 1, 3 to 6.

---

## Appendix A. Suspected bugs / quirks — keep or fix?

Found by reading the code, **not yet confirmed by running the original**. "Rec." is my recommendation; **Martin's rulings are marked ✅ Ruling**. IDs are for reference in discussion and tests. Where a fix changes feel, we flag it and play-test per §12.

### Fix (clear bugs)

| ID | Where | What | Rec. |
|---|---|---|---|
| B1 | `collision.cpp` `collision_*_ship` (`impactx = shoot->dx`) | Shield knock-back is stored in `int impactx/impacty`, so the bullet/debris/DCA velocity is **truncated toward zero** (e.g. 0.7 → 0, 3.6 → 3). Knock-back direction is quantised and weak diagonal hits do nothing. | Fix: keep as float. Tune `coeffimpact` if it feels different. **✅ Ruling: fix.** |
| B2 | `battle_sequence.cpp` / `player_view.cpp` `gestion_dca` | `gestion_dca` is called **once per ship**, and each call advances DCA bullets and the reload counter. So with N players the turrets' **bullet speed and fire rate scale with N** (and bullets aren't `dt`-scaled at all). | Fix: update each turret once per tick. Decide the "correct" speed — the 2-player behaviour is the best baseline. **✅ Ruling: do not implement. DCA is an optional feature never in the original; out of v1, maybe back later (then update once per tick, not per ship).** |
| B3 | `battle_sequence.cpp` game-over | Winner = highest `nblives`, ties go to the lowest index. If both players die at once (ship↔ship collision, or the last two shots), **Player 1 "wins"**; "Draw" only appears if all lives < −1, which can't happen. | Fix: draw when simultaneous / equal at game over. **✅ Ruling: fix — draw on simultaneous/equal finish.** |
| B4 | `player_view.cpp` `gestion_warps` | Ship horizontal wrapping ignores `edgedata.wrapx`; **ships wrap on every level** but bullets, debris, DCA bullets and the camera only wrap when `wrapx` is true. Hidden on levels with edge walls, wrong if not. | Fix: one wrap rule, per level, applied to everything. **✅ Ruling: one consistent rule: wrap only on maps flagged as wrapping, and then for ships, bullets, debris etc. equally.** |
| B5 | `player_view.cpp` `gestion_warps` | Wrapping snaps to exactly `leftx/rightx`, discarding the overshoot, and collision/ship↔ship/bullet hits are not tested across the seam (a ship straddling the edge is only tested on one side). | Fix when implementing wrap properly (modular arithmetic). **✅ Ruling: same as B4; use modular arithmetic.** |
| B6 | `collision.cpp` `test_collision` | Platform-safe window `(angle & 0xff) <= 12 \|\| >= 243` is an Amiga 0–255 angle test applied to degrees. Since `a & 0xff` wraps at 256, "safe" means 0–12° **and 243–268°** (a ship lying on its side, near 256°) — upright-ish (340–359°) is *not* safe. So a sideways ship touching a platform isn't killed by it, while a slightly left-tilted upright one can be. `test_landed` uses ±20° (`<=20 \|\| >=340`), so the two checks disagree. | Fix: one landing/safe window in degrees (±20°, matches `test_landed`). Play-test the number. **✅ Ruling: fix; little practical change expected.** |
| B7 | `physics.cpp`, `player_view.cpp`, `command.cpp` | **Frame-rate coupling** (decided: remove). Friction applied unscaled per frame; debris acceleration and DCA bullets unscaled; `game_over_timer` ticks per frame so its 2 s depends on FPS; high `dt` (up to 0.1 s) can step a falling ship through a platform's 4 px landing window. | Fixed by design: fixed 40 Hz step. |
| B8 | `vaisseau_data.cpp` `init_vaisseau_data` | `speed_shield_force_up = speed_shield_force_down` (copy/paste; masked because both are 2). | Fix trivially. |
| B9 | `option.cpp` `test_pos_option` | Reads the collision bitmap at `x+col, y+row` with no bounds check, so a powerup near the map edge reads outside the bitmap. Also the `continue` in `init_option` does nothing and, if the position is blocked, the powerup is silently dropped with stale x/y/type set. | Fix: bounds-check; define "blocked" behaviour (retry nearby or skip). **✅ Ruling: fix.** **Done:** out-of-bounds counts as blocked; a blocked drop is skipped cleanly (no stale state). |
| B10 | `player_view.cpp` `init_tir` | Triple shot loop returns early when bullets run out, so the **back-shot never fires**; and the back-shot mirror uses `xpos+16` while the muzzle uses `xpos+15` (1 px off), and is derived from the *last* triple-shot bullet (angle+2°) not the centre one. Back bullets also ignore ship velocity (front ones add v/3.5). | Fix: compute back-shot from the centre bullet; decide on velocity inheritance. **✅ Ruling: fix.** **Done:** back shot mirrors the centre bullet about the muzzle pivot, fires independently of the triple shot, and inherits ship velocity (tunable `backShotInherit`, default on). |
| B11 | `battle_sequence.cpp` | Player/view/sound counts are conflated (`nb_views` vs `nb_players`), handling for players 3–4 conditional on `nb_views`; `mega_collision_test` loops over `nb_views`. Only correct while the two are equal. | Disappears with the rewrite. |
| B12 | `battle_sequence.cpp` `InitMappingAndControls` | `init_mapping_joy(..., playercontrols[joystickno] % 4)` indexes by joystick not player. | Disappears (input rewritten). |
| B13 | `option.cpp` `attrib_option` | New find while porting: picking up a powerup while holding another leaves the old effect behind (e.g. thrust boost never reset, because the reset only runs for the type currently held). | Fixed by construction: effects are derived from the held type every tick. |

### Judgement calls (feel — decide and record)

| ID | What | Rec. |
|---|---|---|
| Q1 | Holding **shield with an empty shield** still disables thrust (`cmd->shield` sets thrust to 0 regardless of `shield_force`). You can sit with no protection and no engine. | Probably fix: if shield force is 0 the button should do nothing (thrust works). Play-test. **✅ Ruling: keep — holding shield (any state) prevents thrust. Intentional: forces players to release shield to thrust/recharge.** |
| Q2 | Thrusting within ±1 px of a platform surface disables terrain collision at **any angle** (take-off grace). | Keep (it's what makes launching feel forgiving); make explicit in the spec. **✅ Ruling: keep.** |
| Q3 | Firing is on the press edge only (no auto-fire), costs 3 fuel per shot, and works at zero fuel. | Keep. **✅ Ruling: keep.** |
| Q4 | `test_collision` checks a 31×31 area; ship↔ship uses 32×32. Bullets hit a ~2×2 neighbourhood of the ship mask. | Keep for now; normalise later if hit feel is off. |
| Q5 | `mega_collision_test` order (debris → DCA → back shot → shot → terrain). A ship already dead can't be killed again; ship↔ship kills both. | Keep, but order should be defined (or made order-independent) for the server. |
| Q6 | Out-of-bounds: bullets treat outside the map as solid, ships treat it as empty. | Pick one (probably: bounds are solid unless the level wraps). |
| Q7 | Respawn: explosion 48 ticks, respawn after 200 ticks (5 s), life lost at respawn, powerups drop 49 ticks after death. | Keep values; make them sim-time constants. |
| Q8 | Ship angle is integer degrees (truncated from float) and masks use `angle / 8` (integer division) — i.e. the collision mask is up to 7° out of step with the drawn sprite. | Keep the quantisation (it is part of the feel); define it precisely. Render rotation can stay smooth. |

### How to settle them
For each ID: Martin rules *keep/fix/tune*; each decision is recorded in the core's spec with a unit test; Q-items get a play-test toggle during development so we can flip between original and fixed behaviour while testing feel (see §12).
