# Mayhem Online

[mayhem-game.net](https://mayhem-game.net)

A rebuild of **Mayhem** (the classic Amiga 2–4 player gravity-flight shooter) as an online game.

![Local play 4 player split-screen](docs/images/local-play.png)

**Status: beta.** The game is playable in the browser on a desktop or a phone, locally for 2–4 players or online against other people, and is still being play-tested and tuned.

## Install and run

You need **Node 20 or newer** and **pnpm**. If you do not have pnpm: `corepack enable` (ships with Node) or `npm install -g pnpm`.

```sh
git clone https://github.com/martinohanlon/mayhem-online
cd mayhem-online
pnpm install
```

### Play on your own machine

```sh
pnpm dev                  # the game and the game server together (one terminal; Ctrl+C stops both)
pnpm dev:client           # just the game, at http://localhost:5173  (local play, split-screen, against bots)
pnpm dev:server           # just the game server, on port 8787, for online play
```

Open `http://localhost:5173`. **Local play** needs only the client (`pnpm dev:client`). **Quick play - online arena**, **Host a game** and **Join a game** need the game server too: the dev client looks for it on the same computer at port 8787.

To try it from a phone on the same Wi-Fi, run `pnpm dev --host` and open the Network address it prints; the phone reaches the server at the same address on port 8787. Allow Node through the Windows firewall (Private networks) if the phone cannot connect.

### Host it for other players

How the live game at mayhem-game.net is hosted (a Raspberry Pi 4 in Docker behind a Cloudflare Tunnel), how to set it up again and how to update it are in [docs/HOSTING.md](docs/HOSTING.md). The general version:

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
- **Hosted games.** Anyone can host a game from the menu and share the 4 letter code (or the lobby's Copy invite link button). These are separate from the arena; the server allows up to 100 at once.
- **Settings**, as environment variables or a `.env` file in the repository root (copy [.env.example](.env.example); every setting has a default, so a `.env` is only needed to change one): `PORT` (8787), `HOST`, `ARENA_LEVEL` (the arena's first map, 1 to 6; `0` turns the arena off), `ARENA_SKILL` (the arena's bots: `easy`, `normal` or `hard`), `ARENA_MINUTES`, `ARENA_SEATS`, `MAX_ROOMS`, `REMATCH_DELAY_SECONDS`, `IDLE_KICK_ARENA_SECONDS`, `IDLE_KICK_HOSTED_SECONDS`, `HEARTBEAT_MS`, `STATIC` and `ASSETS`. In Docker, pass them with `-e`. The Raspberry Pi's settings are in [deploy/.env.example](deploy/.env.example).
- **Health check:** `GET /health` answers `ok rooms=<n>`, handy for a monitor or a load balancer.

### Tests

```sh
pnpm test         # simulation, protocol and server tests (about two minutes)
pnpm typecheck
pnpm build
```

CI (GitHub Actions) runs these on Linux and Windows, but only when something is pushed to `main`, so run them before a release. The end-to-end scripts in `tools/` (`e2e-menu.mjs`, `e2e-touch.mjs`) drive a real browser; their headers say how to run them. The developer options for trying the game by hand (`?testing`) are in [docs/GAME_TESTING.md](docs/GAME_TESTING.md).

## Gameplay

Two to four ships fly through a maze of rock under gravity and try to shoot each other down. You turn, thrust against gravity, fire, and raise a shield that stops bullets and debris but cannot be held while you thrust. 

Fuel runs down as you fly; land gently on a base to refuel. Crash into rock (in Hardcore Crash! mode; otherwise you bounce off and lose shield), a bullet, flying debris or another ship and you explode in a shower of debris, then respawn. Ramming another ship destroys you both. 

A dying ship may drop a powerup (a full tank, a slow-draining shield, a back shot, a triple shot or extra thrust) for whoever flies into it. 

There are six levels; each of similar difficuly but with different characteristics.

A game is either **Lives** (each ship has a set number of lives, and the last ship standing wins; if the last ships die together it is a draw) or **Time** (ships always respawn and the winner has the most kills when the clock runs out, with fewer deaths breaking a tie). Every seat is a human or a **bot**, in any mix, and bots come in three difficulties (easy, normal and hard); see [Bots](#bots).

### Local play

Two to four ships on one computer, people and bots in any mix, started from **Local play** in the menu. The screen is split into **one view per ship, bots included**, and a **shared minimap in the centre shows every ship**; every ship is drawn in every view. 

Each person has their own key set or gamepad (see [Controls](#controls)). You choose the players, bot difficulty, level and game type yourself, and you can pause, restart and rematch. Local play is not available on phones.

### Online play

One person per device, each with one view of their own ship and a scoreboard strip across the top (no minimap), on a desktop or a phone. 

**Quick play** joins the **arena**, which is always on: four seats, easy bots in the empty ones, and rotating 5 minute games on a new map each time. 

You can **host a game**, set the seats and rules and share the 4 letter code or invite link, or join a friend's game by code. A leaver is replaced by a bot. Other ships' sounds are localised: quieter with distance and panned left or right.

## Controls

### Keyboard

| Action | P1 | P2 | P3 | P4 |
|---|---|---|---|---|
| Rotate | Z / X | ← / → | B / N | Y / U |
| Thrust | V | ↑ (or Numpad 0) | M | I |
| Shield | C (holding shield prevents thrust — as the original) | ↓ (or Numpad .) | , | O |
| Fire | G | Space / Enter | L | 0 |

If there is only one human, they can use any of the key sets (so arrows + Space work for P1).

### Controller

Xbox (or any standard) controller, plugged in or paired. Press any button once so the browser sees it.

| Action | In play | In menus |
|---|---|---|
| Rotate / move | Left stick or D-pad | Left stick or D-pad |
| Thrust | A or left trigger | |
| Fire | X or right trigger | |
| Shield | B or left bumper | |
| Choose | | A |
| Back | | B |
| Open / close game menu | Start | |

With several humans, the first pad you connected is for ship 1, the second for ship 2, and so on, alongside the key sets; a lone human can use any pad. Menu sound needs one click or key press first, because browsers do not count a pad button as a tap.

### Touchscreen

On a phone the on-screen controls replace the keys. Hold the phone upright: the screen is one view with the controls under it.

![Online play - touch screen controls](docs/images/touch-screen.png)

| Action | Control |
|---|---|
| Rotate | Slide a thumb on the left side |
| Thrust | **Thrust** button, right side |
| Fire | **Fire** button, right side (hold to keep shooting) |
| Shield | **Shield** button, right side |
| Fire and thrust together | The strip where **Fire** and **Thrust** overlap |
| Open game menu | The phone's Back button |

## Bots

A bot plays a seat when nobody takes it, in local play, hosted games and the arena. It finds its way through the maze to the nearest enemy (pathfinding that allows for the ship's size), flies there, shoots when it can see and aim at you, and holds off at close range rather than ramming. It shields against incoming shots and debris, flies home to land and refuel when it runs low, and goes for powerups that are close. On the wrapping levels it takes the short way across the edge. It still crashes now and then, as a person would.

A bot may only do what a person could: it cannot press and release thrust or the shield faster than a human can, so it cannot out-fly you with inhuman reflexes. A bot's behaviour depends only on the state of the game, with no randomness, so matches with bots replay exactly.

There are three difficulties, chosen in the menu (the arena uses easy):

- **Easy:** slow to react, shoots seldom and only at short range, aims loosely, shields only some of the time, takes little care near rock, lands fast, refuels late and ignores powerups. It fights and lands sloppily, but travels between fights as well as the others, so it never gets stuck at home.
- **Normal:** quicker reactions, steadier aim, shields most shots, plans its refuelling and picks up nearby powerups.
- **Hard:** reacts almost at once, aims true, shoots often at long range, always shields in time, flies carefully, lands gently, plans its way home on fuel and goes further for powerups.

## Structure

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

## Documentation

| Document | What it covers |
|---|---|
| [CHANGELOG.md](CHANGELOG.md) | What changed in each release |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | How the system works now: the simulation, bots, netcode, client, testing and extension checklists |
| [docs/BUILD_PLAN.md](docs/BUILD_PLAN.md) | The milestones, what is done and what is next |
| [docs/DESIGN.md](docs/DESIGN.md) | Design history and rationale, the original's bugs and quirks (Appendix A), menus and touch controls |
| [docs/GAME_TESTING.md](docs/GAME_TESTING.md) | The `?testing` developer options: the tunables panel, URL options, extra keys and the end-to-end scripts |
| [docs/LEVEL_DESIGN.md](docs/LEVEL_DESIGN.md) | Rules for making a new level and `tools/check-level.ts`, the advisory level checker |
| [docs/HOSTING.md](docs/HOSTING.md) | How the live game is hosted (a Raspberry Pi 4 in Docker behind a Cloudflare Tunnel), setting it up again and updating it |
| [docs/adr/](docs/adr/README.md) | Decision records for choices that are hard to reverse |
| [AGENTS.md](AGENTS.md) | Guide for AI agents working on the project: conventions, commands and rules |
| [assets-src/README.md](assets-src/README.md) | The original level bitmaps |

## Contributing / credits

Original Amiga game; PC port by [Anthony Prieur (devpack)](https://github.com/devpack); Mayhem 2 by [Martin O'Hanlon](https://github.com/martinohanlon) and Lee Taylor; Allegro 5 migration by [Jonas Karlsson](https://github.com/karjonas). New BSD licence in the original code base. Non-commercial project.

Legacy C++/Allegro source: <https://github.com/martinohanlon/mayhem>. Original design thinking: [docs/DESIGN.md](docs/DESIGN.md).
