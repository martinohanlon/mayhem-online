# Changelog

All notable changes to Mayhem Online. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow [semantic versioning](https://semver.org/) (in the `0.x` range while the game is in beta; see [ADR 0019](docs/adr/0019-branching-releases-and-versioning.md)). Each release is a squash commit on `main`, tagged `vX.Y.Z`. A release that changes the wire protocol says so, because players with an old page open see "protocol mismatch" until they reload.

## [Unreleased]

### Added

- **The game is an installable app (PWA, 4.4):** a favicon and app icons (ship 2 with its thrust flame over stars; regenerate with `node tools/make-icons.cjs`), a web app manifest (fullscreen on a phone, portrait), a service worker that caches the game so it opens fast and works with no connection (playing still needs the server), an Install app row at the top of Settings where the browser offers it (Chrome and Edge, on Android and on a desktop), and an "Update ready - tap to reload" row on the main menu when a new version is waiting, so an update never reloads the page mid-match. The bottom controls and the menu button keep clear of the notch and the home bar.
- **Mobile audio:** sound stops when the page goes to the background and returns on the next touch (also after a call or Siri on iPhone), the iPhone silent switch no longer mutes the game, sound also unlocks on `touchend` for older iOS, and a limiter on the output stops loops and explosions distorting small speakers.
- **Idle players are removed** (build plan 3.17). A player who presses no turn, thrust, fire or shield for 60 seconds in the arena, or 120 in a hosted game (`IDLE_KICK_ARENA_SECONDS`, `IDLE_KICK_HOSTED_SECONDS`, 0 = never), gets a red "Still there?" banner for the last 15 seconds, then is removed with "Removed for inactivity" and a bot takes the ship. A dead ship, the game-over countdown and the lobby never count. The warning is an optional `idle` message, so the protocol version is unchanged.

### Changed

- Between online matches the countdown is now 10 seconds (`REMATCH_DELAY_SECONDS`, was 5), and the game-over panel says how to leave: Esc on a desktop, the menu button on a phone, either of which goes straight to "Leave the game?" with Yes, leave first; No returns to the countdown.

## [0.3.0] - 2027-01-01

Hardcore mode (walls that bounce and cost shield instead of killing), a finished match that holds still with a countdown to the next, a connection-quality icon and a menu tidy-up. **Wire protocol 9** (snapshots carry two new ship fields; a missing Hardcore setting now means Off, and the start message can carry the rematch delay): players with an older page open get "protocol mismatch" until they reload.

### Added

- A small signal-bars icon in the top-right of your own view online when the connection is not good: amber (two bars) for slow, flashing red (one bar) for bad, crossed when no snapshot has arrived for 1.5 s. It is hidden when the connection is fine, and only clears after a second of better readings. Thresholds are in `NET_QUALITY` (`shared/src/netquality.ts`).
- The Credits screen links to the GitHub repository (opens in a new tab).

### Changed

- A finished match now holds still: ships stop, shots disappear and nobody respawns (the last explosion plays out), instead of the ships flying on. Online, the game-over panel counts down to the next match ("Next match in 5"); the server sends the delay in an optional `rematchTicks` on the start message.
- The online connection line at the foot of the screen (ping, jitter, ahead, fix) is now off by default; turn it on in Settings > Ping.
- The phone menus no longer say "Tap to choose", and the lobby no longer shows the invite URL (the Copy invite link button stays). Menus: things you can do (actions, choices, screens, the code field) are outlined buttons with a gap between them; information (the lobby's code, player count and seats, the help text) is plain, dimmer text with no box. The lobby's Code and player count show as a label with the value in yellow on the right.
- "Leave the game?" now has Yes, leave as the first and default row (No, keep playing is second), so leaving takes one Enter after choosing Leave game.
- Phone controls: the left and right arrows are bigger, and the gap between any two buttons is now the same small gap (the arrows, the pad and the cluster, and Thrust and Shield). The pad's dead zone is that gap, so it is narrower than before.
- **Hardcore setting:** "Wall collision" is now "Hardcore" with two options, Off (the default: walls bounce) and Crash! (a wall destroys the ship, as the original). Off is also the default for hosted games and the arena is Hardcore Off.
- Bounce mode (Hardcore Off) works properly ([ADR 0020](docs/adr/0020-bounce-mode-walls.md)): a ship is never inside a wall, it bounces off and slides along and down walls, and turning beside a wall no longer turns it into the wall. Crash! mode is unchanged.
- In Hardcore Off a crash costs shield: a hit takes shield at once, more the harder the hit, and the ship's shield flashes and the shield bar flashes red; while the ship touches a wall its shield is on and drains at the normal rate; a ship whose shield runs out against a wall explodes, as does a ship with no fuel that touches a wall. Tunables: `wallShield`, `wallShieldPerSpeed`, `wallFlashTicks`, `wallRestitution`.

## [0.2.1] - 2026-12-31

### Fixed

- Opening an invite link (`/?room=CODE`) failed with "ReferenceError: Cannot access `notice` before initialization" instead of joining the room. The join and leave banner state is now set up before the link is followed.

## [0.2.0] - 2026-12-27

A new level 4, a redrawn level 5, and fixes for the bots, the fuel powerup, the explosion sound and the Docker healthcheck. Wire protocol 8 (unchanged).

### Added

- A new level 4 (replacing the old one, which was nearly the same map as level 6): a crystal cave with nine platforms that wraps left to right through a tunnel in the side walls. It is generated by `tools/level4/` and passes `tools/check-level.ts` with no warnings.

- Level rules and a level checker: [docs/LEVEL_DESIGN.md](docs/LEVEL_DESIGN.md) sets the rules for new levels, and `tools/check-level.ts` reports warnings against them (advisory only, never a gate).

### Changed

- Level 5: the lime-green landing pads are now thick glowing plates (cream-white shading to amber, like the spark plug) with a hotter lamp block at each end, the start bases glowing along the whole plate and the other landing places only at their ends; the upside-down bounce pad at the top is redrawn the same way. The empty space has a warm haze and drifting motes that thicken around the lighter parts of the map (the spark plug, the pale metal, the pads). The level plays exactly as before (same collision).
- The game-over panel lists the players in finishing order, winner first (numbered 1., 2., ...), instead of by player number.
- On a phone the on-screen messages say "Back" where they said "Esc" (the connection error and disconnected messages and the game-over panel).

### Fixed

- The explosion sound could play twice, overlapping, for one explosion in online play: on a laggy link the client sometimes predicts a ship's death, has it taken back by the next snapshot, then sees it confirmed a few ticks later. A ship now plays its explosion sound at most once per life.
- Bots that left a pad and drifted sideways while sinking landed on the pad's corner and crashed (the top-right base of the new level 4, and the second crash on level 6 base 4). A bot just off a pad now stays level and edges away from it before it descends.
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

[Unreleased]: https://github.com/martinohanlon/mayhem-online/compare/v0.3.0...HEAD
[0.3.0]: https://github.com/martinohanlon/mayhem-online/compare/v0.2.1...v0.3.0
[0.2.1]: https://github.com/martinohanlon/mayhem-online/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/martinohanlon/mayhem-online/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/martinohanlon/mayhem-online/releases/tag/v0.1.0
