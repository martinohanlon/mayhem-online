# Mayhem Online

A rebuild of **Mayhem 2** (the classic Amiga 2–4 player gravity-flight shooter, later ported to the PC by devpack and extended by Martin O'Hanlon and Lee Taylor) for modern platforms: browser first, then mobile and online play.

Legacy C++/Allegro source: <https://github.com/martinohanlon/mayhem>. Original design thinking: [docs/DESIGN.md](docs/DESIGN.md).

**Status: playable prototype.** 2–4 ships (people and/or bots) on all 6 levels, in the browser on a desktop or a phone: local split-screen play, online play against other people (an always-on arena, or a game you host and share by a 4 letter code), and touch controls. Not yet the complete game.

## Install and run

You need **Node 20 or newer** (22 is what the Docker image uses) and **pnpm**. If you do not have pnpm: `corepack enable` (ships with Node) or `npm install -g pnpm`.

```sh
git clone <this repository>
cd mayhem-online
pnpm install
```

### Play on your own machine

```sh
pnpm dev                  # the game, at http://localhost:5173  (local play, split-screen, against bots)
pnpm dev:server           # also start the game server, on port 8787, for online play
pnpm dev:all              # or start both together (one terminal; Ctrl+C stops both)
```

Open `http://localhost:5173`. **Local play** needs only `pnpm dev`. **Quick play - online arena**, **Host a game** and **Join a game** need the game server too: the dev client looks for it on the same computer at port 8787.

To try online play alone, open the page in two browser windows. To try it from a phone on the same Wi-Fi, run `pnpm dev --host` and open the Network address it prints; the phone reaches the server at the same address on port 8787. Allow Node through the Windows firewall (Private networks) if the phone cannot connect.

### Host it for other players

A step-by-step guide for a Raspberry Pi 4 in Docker, reached through a Cloudflare Tunnel at your own domain, is in [docs/HOSTING.md](docs/HOSTING.md). The general version:

One process serves the built game **and** the online game on one port, so this is all a server needs:

```sh
pnpm install
pnpm build                # builds the client into packages/client/dist
pnpm dev:server           # serves the game and the arena on http://<this machine>:8787
```

(`pnpm dev:server` runs the server with `tsx`, which is a dev dependency, so install with a plain `pnpm install`, not `--prod`.) Players open `http://<your address>:8787/` and choose **Quick play - online arena**.

With Docker:

```sh
docker build -t mayhem-online .
docker run -d --restart unless-stopped -p 8787:8787 mayhem-online
```

What the server does:

- **The arena.** One always-on game called ARENA: 4 seats, open to anyone, a 5 minute match on a different map each time, then a new match after 5 seconds. A seat nobody has is played by an **easy** bot (beginners land here), and a person who joins takes over a bot's seat; everyone else sees a short "Player 3 joined" banner on the scoreboard (and "left, a bot takes over" when someone goes). If all 4 seats hold people, the next player is told "arena full" and goes back to the menu; they can **Host a game** instead.
- **Hosted games.** Anyone can host a game from the menu and share the 4 letter code (or the invite link in the lobby). These are separate from the arena; the server allows up to 100 at once.
- **Settings**, as environment variables: `PORT` (default 8787), `ARENA_LEVEL` (the arena's first map, 1 to 6; `0` turns the arena off), `ARENA_SKILL` (the arena's bots: `easy` by default, or `normal` or `hard`), `MAX_ROOMS` (default 100), `STATIC` (the folder of the built client, if it is somewhere else) and `ASSETS`.
- **Health check:** `GET /health` answers `ok rooms=<n>`, handy for a monitor or a load balancer.

On the open internet:

- Open or forward the port (8787, or whatever `PORT` is) on the firewall or cloud security group.
- For `https://` put a reverse proxy in front (Caddy, nginx, Cloudflare and so on) with a certificate. It must pass **WebSocket** upgrades through to the server. The page then connects with `wss://` on its own, because the game finds the server at the same address as the page. Phones and many browsers need `https` for good behaviour, so do this for anything public.
- The server keeps all state in memory: restarting it ends every game in progress, and nothing is stored on disk.

### Play on a phone

Open the game's address in the phone's browser and choose **Quick play - online arena**. The screen is one view with the controls under it: slide a thumb on the left side to turn, and use **Fire**, **Thrust** and **Shield** on the right (the strip where Fire and Thrust overlap does both; hold Fire to keep shooting). The phone's Back button opens the game menu. Hold the phone upright. (Install-to-home-screen is not built yet.)

### Tests

```sh
pnpm test         # simulation, protocol and server tests (about two minutes)
pnpm typecheck
pnpm build
```

CI (GitHub Actions) runs these on Linux and Windows, but only when something is pushed to `main`, so run them before a release. The end-to-end scripts in `tools/` (`e2e-menu.mjs`, `e2e-touch.mjs`) drive a real browser; their headers say how to run them.

### Controls

2–4 ships, each **human** or a **bot**. The screen is split into **one view per ship, bots included** (as the original): 2 ships = two views side by side, 3–4 = a 2×2 grid, so every player's view is always on screen. A **shared minimap in the centre shows every ship**, and every ship is drawn in every view.

| Action | P1 | P2 | P3 | P4 |
|---|---|---|---|---|
| Rotate | Z / X | ← / → | B / N | Y / U |
| Thrust | V | ↑ (or Numpad 0) | M | I |
| Shield | C (holding shield prevents thrust — as the original) | ↓ (or Numpad .) | , | O |
| Fire | G | Space / Enter | L | 0 |

If there is only one human, they can use any of the key sets (so arrows + Space work for P1).

**Xbox (or any standard) controller**, plugged in or paired: press any button once so the browser sees it. Left stick or D-pad turns, **A** or the left trigger thrusts, **X** or the right trigger fires, **B** or the left bumper is the shield, **Start** opens and closes the game menu. In the menus the stick or D-pad moves, **A** chooses and **B** goes back. With several humans, the first pad you connected is for ship 1, the second for ship 2, and so on, alongside the key sets; a lone human can use any pad. Menu sound needs one click or key press first, because browsers do not count a pad button as a tap.

On a phone the on-screen controls replace the keys (see **Play on a phone** above).

Other keys: **1–4** cycle that ship between *human → turret bot → hunter bot*; **+ / −** change the number of ships (2–4); **R** restart (also after game over); **P** pause; **`\`** single-step; **T** slow-mo; **Tab** show/hide the panel. Default: P1 human, the rest hunter bots. URL options: `?players=3`, `?spawns=0,2,4` (spawn platform per ship).

**Bots** (simple, for testing): *hunter* (default) — finds a path through the maze to the nearest enemy (grid pathfinding with ship clearance), flies it, shoots when it can see and aim at you, holds off at close range rather than ramming, shields against incoming shots, and flies home to land and refuel when low. It still crashes sometimes. *turret* — stays put: hovers over its home platform, turns to shoot when it sees you.

The **tunables panel** edits every feel-relevant number live (gravity, friction, thrust, landing window, bullet speed, viewport size, ...) and has *Reset to original* for the C++ values.

## Layout

```
packages/core     Pure, deterministic 40 Hz simulation (no DOM/clock/IO). Unit-tested.
packages/client   Vite + Canvas2D renderer, input, tunables panel.
packages/shared   Wire protocol, transport interface, client prediction and session logic.
packages/server   Authoritative match server (Node, ws).
tools/            convert_assets.py (legacy BMP -> PNG/bit-masks/JSON), bot-bases.ts (base balance measurement), e2e-menu.mjs and e2e-touch.mjs (headless browser checks).
assets-src/       The original level collision and art bitmaps.
deploy/           Docker compose for the Raspberry Pi (game + Cloudflare Tunnel).
docs/             ARCHITECTURE, DESIGN, BUILD_PLAN, HOSTING and adr/ (decision records).
```

Converted runtime assets are committed under `packages/client/public/assets`. The original level bitmaps are kept in `assets-src/` (see its README). To regenerate (needs Python + Pillow): `pnpm convert-assets`; the minimaps and sounds still come from the legacy repo (default path `../mayhem`).

## What's in so far

- Fixed 40 Hz step (the original's 0.025 s time base) with interpolated rendering — frame-rate coupling removed.
- Ship: rotate, thrust, shield, fuel, landing/bounce, refuel, pixel-perfect terrain collision (per-rotation masks), firing.
- **Combat:** bullets and debris hit ships (shield blocks and knocks you back), ship↔ship collision kills both, explosions throw 8 pieces of debris, respawn (on the base farthest from the enemy, by path; the first spawn is fixed), lives, last ship standing, **draw** if both die together (B3).
- Level 1 collision map and platforms; trig from lookup tables (no `Math.sin` at step time).
- Wrapping rule implemented once for ships/bullets/debris, active only on maps flagged `wrapx` (B4/B5; level 1 doesn't wrap).
- **Powerups** (5 types: max fuel, slow shield, back shot, triple shot, thrust): a dying ship may drop one after 49 ticks; it stays 150 ticks; whoever touches it holds it for 1500 ticks. Configurable in the panel (all on/off, each type, timings). Type is chosen by a seeded PRNG kept in the world.
- **All 6 levels**, with the level 1 warp zone (the two gaps at the top and bottom of the maze). Levels 5 and 6 wrap left/right (ships, bullets, debris; the view wraps too). Pick a level with **[** / **]**, the panel, or `?level=N`. Level 6 uses its separate collision bitmap.
- **Sound** (the original six effects): thrust, shield and refuel loops per ship; shoot, rebound and explosion one-shots. Derived from ship state each tick, so the core stays pure. **F9** mutes; volume is in the panel. Audio starts after your first key press (browser rule).
- Bugs fixed per docs/DESIGN.md Appendix A: B1 (shield knock-back is a float), B3 (draw), B6 (landing window in degrees), B9 (powerup bounds), B10 (back shot).
- Simple bots (`packages/core/src/bot.ts`) — deterministic (no randomness; the hunter's path planning is cached in a small per-bot state), so matches are reproducible and testable.

## Not yet done

Better bots, mobile sound handling and install-to-home-screen, more than one public arena, kicking idle players, dropping the duplicate level 4, and a proper release cycle (all in [docs/BUILD_PLAN.md](docs/BUILD_PLAN.md) or scoped). (DCA turrets are deliberately out of v1.)

## Known uncertainties to check by play-testing

- Ship collision masks are rotated nearest-neighbour about the sprite centre; this may not be pixel-identical to Allegro's rotation.
- Sprite drawing rotates smoothly with the canvas; the collision mask uses `angle / 8` frames as the original (Q8).
- Angles are integer degrees multiples of 8 until a landing resets to 0, as in the original.

## Progress log

- **Gamepad, smart respawn, tap-to-turn** — a standard (Xbox) pad plays and drives the menus (one pad per ship, or all pads for a lone human); a ship that respawns picks the base farthest by path from the enemies (first spawn unchanged; ADR 0017, protocol 8; `?smart=0` for the old rule), measured with bot-vs-bot matches (`tools/bot-bases.ts`); on a phone a short tap on the slide pad turns exactly one step (`?tap=`, default 50 ms); the desktop key banner is gone; Time (2 minutes) is the default game type; the level bitmaps are kept in `assets-src/`; `pnpm dev:all` starts client and server together.
- **Hosted, and a round of play-test fixes** — the game runs on a Raspberry Pi 4 in Docker behind a Cloudflare Tunnel ([docs/HOSTING.md](docs/HOSTING.md): install, updating the game and the Pi). A scoreboard head icon shows person or robot, and a banner says when someone joins or leaves a running match (protocol 7); menu info text is brighter; the main menu shows a build id (version, commit, date); arena bots are easy (`ARENA_SKILL`); fixed thrust doing nothing for a few seconds at the start of a new arena match (the client's clock was set after the level loaded). Work is on the `development` branch; `main` gets releases. CI runs on a push to `main`, on Linux and Windows.

- **Mobile layout and touch controls** — on a phone (or `?touch` on a desktop) one portrait view with the controls under it: a slide pad for turning (with a dead zone), Fire, Thrust, Shield and a Fire + Thrust target, each lighting on its own; holding Fire auto-fires slower than tapping; the phone's Back button works as Esc; Leave game asks Yes or No first. Layout and reasoning: [docs/DESIGN.md](docs/DESIGN.md) section 14.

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
