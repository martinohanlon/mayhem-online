# Mayhem Online

A rebuild of **Mayhem 2** (the classic Amiga 2–4 player gravity-flight shooter, later ported to the PC by devpack and extended by Martin O'Hanlon and Lee Taylor) for modern platforms: browser first, then mobile and online play.

Legacy C++/Allegro source: <https://github.com/martinohanlon/mayhem>. Original design thinking: [docs/DESIGN.md](docs/DESIGN.md).

**Status: playable prototype — 2–4 ships (humans and/or simple bots) on all 6 levels, started from a game menu, in the browser.** Not yet the complete game.

## Run it

Requires Node 20+ and pnpm.

```sh
pnpm install
pnpm dev          # http://localhost:5173
pnpm test         # core simulation tests
pnpm typecheck
```

### Controls

2–4 ships, each **human** or a **bot**. The screen is split into **one view per ship, bots included** (as the original): 2 ships = two views side by side, 3–4 = a 2×2 grid, so every player's view is always on screen. A **shared minimap in the centre shows every ship**, and every ship is drawn in every view.

| Action | P1 | P2 | P3 | P4 |
|---|---|---|---|---|
| Rotate | Z / X | ← / → | B / N | Y / U |
| Thrust | V | ↑ (or Numpad 0) | M | I |
| Shield | C (holding shield prevents thrust — as the original) | ↓ (or Numpad .) | , | O |
| Fire | G | Space / Enter | L | 0 |

If there is only one human, they can use any of the key sets (so arrows + Space work for P1).

Other keys: **1–4** cycle that ship between *human → turret bot → hunter bot*; **+ / −** change the number of ships (2–4); **R** restart (also after game over); **P** pause; **`\`** single-step; **T** slow-mo; **Tab** show/hide the panel. Default: P1 human, the rest hunter bots. URL options: `?players=3`, `?spawns=0,2,4` (spawn platform per ship).

**Bots** (simple, for testing): *hunter* (default) — finds a path through the maze to the nearest enemy (grid pathfinding with ship clearance), flies it, shoots when it can see and aim at you, holds off at close range rather than ramming, shields against incoming shots, and flies home to land and refuel when low. It still crashes sometimes. *turret* — stays put: hovers over its home platform, turns to shoot when it sees you.

The **tunables panel** edits every feel-relevant number live (gravity, friction, thrust, landing window, bullet speed, viewport size, ...) and has *Reset to original* for the C++ values.

## Layout

```
packages/core     Pure, deterministic 40 Hz simulation (no DOM/clock/IO). Unit-tested.
packages/client   Vite + Canvas2D renderer, input, tunables panel.
packages/shared   Wire protocol, transport interface, client prediction and session logic.
packages/server   Authoritative match server (Node, ws).
tools/            convert_assets.py — legacy BMP -> PNG/bit-masks/JSON.
```

Converted runtime assets are committed under `packages/client/public/assets`. To regenerate from the legacy repo (needs Python + Pillow): `pnpm convert-assets` (default legacy path `../mayhem`).

## What's in so far

- Fixed 40 Hz step (the original's 0.025 s time base) with interpolated rendering — frame-rate coupling removed.
- Ship: rotate, thrust, shield, fuel, landing/bounce, refuel, pixel-perfect terrain collision (per-rotation masks), firing.
- **Combat:** bullets and debris hit ships (shield blocks and knocks you back), ship↔ship collision kills both, explosions throw 8 pieces of debris, respawn, lives, last ship standing, **draw** if both die together (B3).
- Level 1 collision map and platforms; trig from lookup tables (no `Math.sin` at step time).
- Wrapping rule implemented once for ships/bullets/debris, active only on maps flagged `wrapx` (B4/B5; level 1 doesn't wrap).
- **Powerups** (5 types: max fuel, slow shield, back shot, triple shot, thrust): a dying ship may drop one after 49 ticks; it stays 150 ticks; whoever touches it holds it for 1500 ticks. Configurable in the panel (all on/off, each type, timings). Type is chosen by a seeded PRNG kept in the world.
- **All 6 levels**, with the level 1 warp zone (the two gaps at the top and bottom of the maze). Levels 5 and 6 wrap left/right (ships, bullets, debris; the view wraps too). Pick a level with **[** / **]**, the panel, or `?level=N`. Level 6 uses its separate collision bitmap.
- **Sound** (the original six effects): thrust, shield and refuel loops per ship; shoot, rebound and explosion one-shots. Derived from ship state each tick, so the core stays pure. **F9** mutes; volume is in the panel. Audio starts after your first key press (browser rule).
- Bugs fixed per docs/DESIGN.md Appendix A: B1 (shield knock-back is a float), B3 (draw), B6 (landing window in degrees), B9 (powerup bounds), B10 (back shot).
- Simple bots (`packages/core/src/bot.ts`) — deterministic (no randomness; the hunter's path planning is cached in a small per-bot state), so matches are reproducible and testable.

## Not yet done

Gamepad input, better bots, touch controls, networking. (DCA turrets are deliberately out of v1.)

## Known uncertainties to check by play-testing

- Ship collision masks are rotated nearest-neighbour about the sprite centre; this may not be pixel-identical to Allegro's rotation.
- Sprite drawing rotates smoothly with the canvas; the collision mask uses `angle / 8` frames as the original (Q8).
- Angles are integer degrees multiples of 8 until a landing resets to 0, as in the original.

## Progress log

- **Online menu and arena** — Play online in the menu (join the always-on arena (5 minute matches, a new map every match), host a game, join by code); the host sets the seats (human, bot or any), bot difficulty, level, Lives or Time, and starts the game from a lobby; Esc in an online game opens a menu with Leave; bots no longer crash by tilting over their own pad on take-off.
- **M3 online** — authoritative 40 Hz server over WebSocket, client prediction with whole-world re-simulation, lag/loss simulator and net overlay, hosted games with a lobby (`&room=CODE`), bots in the seats nobody takes, a person can take an `any` seat mid-match, and a Docker image that serves the client and the game on one port. Try: `pnpm dev:server`, `pnpm dev`, open `/?online&arena` in two windows (`&lag=100&loss=5` simulates a bad link), or `docker build -t mayhem-online . && docker run -p 8787:8787 mayhem-online` and open `http://localhost:8787/?online&arena`.
- **M2 core hardening** — world snapshot/restore (bit-exact, ~1-2 KB), input log + replay with checkpoint hashes, golden replays checked in Node and in the browser (`/?selftest`), `packages/shared` with the draft network protocol, core compiled without the DOM lib, CI workflow (not yet run).
- **Spike 1** — repo scaffolded; asset converter; core sim + tests; browser client with tunables panel.
- **Split-screen** — one view per ship (2–4), shared minimap, any mix of humans and bots.
- **Hunter bot** — pathfinding through the maze, so the bot moves and chases instead of only hovering. Bots have three difficulties (menu or `?bots=easy|normal|hard`; Hard is the old bot plus planned refuelling and powerup chasing; Easy reacts slowly in fights, shoots little and crashes while fighting and landing, but flies between fights as well as Hard). Bots are limited to human input rates: thrust and shield are held at least 3 ticks (75 ms) on and off, and bursts are planned around that.
- **Menu and match flow** — data-driven game menu (`menu.ts`: players, per-player controller, level, lives, wall collision, sound), Esc opens it in a match, game-over panel with lives left and a wins tally, Enter/R rematch. The dev panel moved to Tab.
- **Levels** — all 6 levels and the level 1 warp zone; wrapping view for levels 5–6; per-level tests (every platform is a safe spawn).
- **Sound** — original effects via Web Audio, mute and volume; loops ride through gaps under 6 ticks (panel: loop hold) so bots that flick their thrust do not make the sound stutter. The original's refuel pitch rise never actually worked; it is off by default (panel: refuel pitch step).
- **Powerups** — drop, pickup, five effects, HUD icon, panel config, tests; B9 and B10 fixed. Bots ignore them for now.
- **Combat** — debris, bullet/debris hits with shields, ship↔ship collision, lives/game over/draw, 2-ship client, simple turret/hunter bots.

## Contributing / credits

Original Amiga game; PC port by [Anthony Prieur (devpack)](https://github.com/devpack); Mayhem 2 by [Martin O'Hanlon](https://github.com/martinohanlon) and Lee Taylor; Allegro 5 migration by [Jonas Karlsson](https://github.com/karjonas). New BSD licence in the original code base. Non-commercial project.
