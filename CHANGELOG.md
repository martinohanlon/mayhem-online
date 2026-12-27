# Changelog

All notable changes to Mayhem Online. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow [semantic versioning](https://semver.org/) (in the `0.x` range while the game is in beta; see [ADR 0019](docs/adr/0019-branching-releases-and-versioning.md)). Each release is a squash commit on `main`, tagged `vX.Y.Z`. A release that changes the wire protocol says so, because players with an old page open see "protocol mismatch" until they reload.

## [Unreleased]

### Changed

- The game-over panel lists the players in finishing order, winner first (numbered 1., 2., ...), instead of by player number.
- On a phone the on-screen messages say "Back" where they said "Esc" (the connection error and disconnected messages and the game-over panel).

### Fixed

- The explosion sound could play twice, overlapping, for one explosion in online play: on a laggy link the client sometimes predicts a ship's death, has it taken back by the next snapshot, then sees it confirmed a few ticks later. A ship now plays its explosion sound at most once per life.
- Bots on level 6 crashed into the rock above base 4 every time they took off from it: they climbed fast and coasted into the low ceiling. They now climb only as fast as the room above allows. (Bots on that base can still crash a little later, while flying out of the cave to the left.)
- The fuel powerup showed a countdown, although it refills fuel at once and has nothing to hold. It now just refills, shows no icon or timer, and no longer replaces a powerup the ship is already holding.
- The Docker container reported "unhealthy" although the game was working: the healthcheck now calls `127.0.0.1` instead of `localhost`, because the server listens on IPv4 and `wget` in the Alpine image tried IPv6 first.

## [0.1.0] - 2026-12-27

The first release: a playable beta in the browser on a desktop or a phone. Wire protocol 8.

### Added

- The game: 2–4 ships under gravity with thrust, shield and fire, fuel and landing bases, bullets, debris and ship-to-ship collisions, pixel-perfect collision, and five powerups. Six levels, including the level 1 warp zone and the wrapping levels 5 and 6.
- Game types **Lives** and **Time** (kills and deaths, with a scoreboard), wall collision on or off, and smart respawn on the base farthest from the enemy.
- **Bots** in three difficulties (easy, normal, hard) that obey human input limits.
- **Local play**: split screen with one view per ship and a shared minimap; keyboard key sets for four players and Xbox gamepads.
- **Online play**: a server-authoritative 40 Hz game with client prediction, an always-on **arena** (rotating 5 minute games), hosted games with a lobby, seat types (human, bot, any), and join by 4 letter code or invite link. Other ships' sounds are localised by distance.
- **Phone support**: a portrait layout with on-screen controls.
- A deterministic core with snapshot and replay and golden determinism logs; a Docker image and the Raspberry Pi deployment behind a Cloudflare Tunnel ([docs/HOSTING.md](docs/HOSTING.md)).
- Settings as environment variables with defaults, and `.env.example` files ([ADR 0018](docs/adr/0018-configuration-by-environment-variables.md)).
- Developer options behind `?testing` ([docs/GAME_TESTING.md](docs/GAME_TESTING.md)); `pnpm dev`, `pnpm dev:client` and `pnpm dev:server`.

[Unreleased]: https://github.com/martinohanlon/mayhem-online/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/martinohanlon/mayhem-online/releases/tag/v0.1.0
