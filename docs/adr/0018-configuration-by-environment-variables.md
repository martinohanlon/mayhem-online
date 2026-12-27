# 18. Configuration by environment variables, with defaults and documented `.env.example` files

- Status: Accepted
- Date: 2026-12-27

## Context

Settings were scattered. The server read a few environment variables directly (`PORT`, `ARENA_LEVEL`, `ARENA_SKILL`, `MAX_ROOMS`, `ASSETS`, `STATIC`), other values were written into the code (the arena's 5 minutes and 4 seats, the 5 second rematch delay, the keepalive interval), and the same port number (8787) appeared in the Dockerfile, the compose file, the client and the docs. The development ports (5173, 5199, 8799, 9333) were fixed in the scripts. The only `.env` was `deploy/.env`, for the tunnel token. There was nowhere to see every option, and no check on a bad value (a misspelt `ARENA_SKILL` silently fell back to `easy`).

## Decision

- **Every configurable value is an environment variable with a default in code equal to today's value.** A `.env` is only needed to change a value, never to run the game. The one exception is `TUNNEL_TOKEN` (a secret, with no default), which only the Raspberry Pi deployment needs.
- **Every `.env` has a committed `.env.example` that documents each variable and shows its default.** There are two: [.env.example](../../.env.example) at the repository root (the game server, the client dev server and the end-to-end scripts) and [deploy/.env.example](../../deploy/.env.example) (the Pi containers). The real `.env` files are git-ignored and left out of the Docker image. A server test checks that the examples show the defaults in code, so they cannot drift.
- **The server reads and validates its settings in one place,** `packages/server/src/config.ts`. An empty value counts as unset (compose passes empty strings). A value that is not usable stops the server with a message naming the variable. Variables already set in the environment (Docker, compose, the shell) win over a `.env` file, which is loaded with Node's `process.loadEnvFile`, so there is no new dependency.
- **The variables:**
  - Server: `PORT` (8787), `HOST`, `ARENA_LEVEL`, `ARENA_SKILL`, `ARENA_MINUTES` (5), `ARENA_SEATS` (4), `MAX_ROOMS`, `REMATCH_DELAY_SECONDS` (5), `HEARTBEAT_MS` (5000), `ASSETS`, `STATIC`.
  - Client dev server: `CLIENT_PORT` (5173), and `PORT` for the game server it connects to (`vite.config.ts` reads the root `.env` and passes the port to the client as a build constant).
  - End-to-end scripts: `E2E_CLIENT_PORT`, `E2E_SERVER_PORT`, `E2E_DEBUG_PORT`, `EDGE`, `SHOTS`.
  - Deployment: `GAME_PORT` (the container's port and its host mapping) and the server settings above, passed through by [deploy/docker-compose.yml](../../deploy/docker-compose.yml) with the same defaults.
- **Not configurable by design:** game rules and feel stay in `tunables.ts` (they travel in the match config, and a server setting that changed them would break replays and prediction), and the 40 Hz tick rate stays fixed because the simulation depends on it.

## Consequences

- One place to see and change a setting per environment, and one test that the documentation is right.
- A mistake in a setting is reported at start-up instead of being ignored. The arena's length and size are no longer fixed at 5 minutes and 4 seats, though those remain the defaults ([0016](0016-rolling-timed-arena-and-per-match-level.md) described the 5 minute arena; its default is unchanged).
- If `GAME_PORT` is changed on the Pi, the tunnel route's service URL in Cloudflare must be changed to match ([HOSTING.md](../HOSTING.md)).
- A new setting means: add it to `config.ts`, both `.env.example` files where it applies (and the compose pass-through for the Pi), and the config test.
