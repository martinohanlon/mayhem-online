# Architecture Decision Records

Short, numbered records of decisions that are hard to reverse. Format and rules: [0001](0001-record-architecture-decisions.md). Copy [0000-template.md](0000-template.md) for a new one, use the next free number, and add it to the index below.

Accepted ADRs are **immutable** except for the Status line. To change a decision, write a new ADR and mark the old one `Superseded by NNNN`.

Not every choice needs an ADR: feel and tuning live in tunables and play-testing.

| ADR | Decision | Status |
|---|---|---|
| [0001](0001-record-architecture-decisions.md) | Record architecture decisions as ADRs | Accepted |
| [0002](0002-typescript-pnpm-vite-canvas2d.md) | Stack: TypeScript, pnpm workspace, Vite, Vitest, Canvas2D | Accepted |
| [0003](0003-fixed-step-deterministic-core.md) | Fixed 40 Hz deterministic simulation in a pure core package | Accepted |
| [0004](0004-snapshot-and-replay-as-determinism-contract.md) | Snapshot/restore and input-log replay with golden logs as the determinism contract | Accepted |
| [0005](0005-non-commercial-open-source.md) | Non-commercial release, open-source assets only | Accepted |
| [0006](0006-platforms-and-player-model.md) | Browser first; mobile is portrait single-player; online starts as anonymous quick play | Accepted |
| [0007](0007-dca-turrets-out-of-v1.md) | DCA turrets are out of v1 | Accepted |
| [0008](0008-original-bug-rulings.md) | Rulings on the original's bugs and quirks | Accepted |
| [0009](0009-no-original-comparison-harness.md) | Drop the original-vs-fixed toggles and golden traces against the C++ original | Accepted |
| [0010](0010-bots-obey-human-input-limits.md) | Bots may only produce inputs a human could | Accepted |
| [0011](0011-server-authoritative-netcode.md) | Server-authoritative netcode with whole-world client prediction over WebSocket | Accepted |
| [0012](0012-rooms-quick-match-and-bot-fill.md) | Rooms, quick-match and bot fill | Accepted; quick-match and fill timer superseded by 0015 |
| [0013](0013-online-menu-arena-and-fill-modes.md) | Online menu, the always-on arena and empty-seat modes | Accepted; empty-seat modes superseded by 0015, fixed-level endless arena by 0016 |
| [0014](0014-game-modes-and-scoring.md) | Game modes (Lives, Time) and per-ship kills and deaths | Accepted |
| [0015](0015-lobby-host-start-and-seat-types.md) | Lobby with host start and seat types (human, bot, any) | Accepted |
| [0016](0016-rolling-timed-arena-and-per-match-level.md) | Rolling 5 minute timed arena and the level chosen per match | Accepted |
| [0017](0017-smart-respawn.md) | Smart respawn: come back on the base farthest from the enemy | Accepted |
| [0018](0018-configuration-by-environment-variables.md) | Configuration by environment variables, with defaults and documented `.env.example` files | Accepted |
| [0019](0019-branching-releases-and-versioning.md) | Branching (development default, squash into main), releases and semantic versioning | Accepted |
| [0020](0020-bounce-mode-walls.md) | Bounce mode (Hardcore Off): a ship is never inside a wall, and a crash costs shield | Accepted |
