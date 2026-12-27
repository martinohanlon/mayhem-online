# 17. Smart respawn: come back on the base farthest from the enemy

- Status: Accepted
- Date: 2026-12-24

## Context

In the original game ship *i* always respawns on platform *i*. Bot-against-bot batches (`tools/bot-bases.ts`: 80 two-minute matches per level at easy and hard, bases shuffled) show the platforms are far from equal: on levels 1, 2 and 5 two bases take most of the wins and the other two almost never win, and the weak ones also die the most (level 6, base 3: 14 to 16 deaths a match). A ship that dies next to a rival's base is killed again as it comes back. The first idea, shuffling who starts where, would not fix respawns. Martin decided on a proximity check at respawn instead (2026-12-24).

## Decision

- **On a respawn the ship returns to the base with the greatest path distance to the nearest live enemy ship** (`bestBase` in `core/src/spawn.ts`). The candidates are the level's first four platforms; the other platforms are never spawn points.
- **The first spawn of a match is unchanged:** ship *i* on base *i*, a fixed position, no shuffle.
- **Path distance, not straight line**, using the grid the bots already steer by (`core/src/nav.ts`, moved out of `bot.ts`): a base behind a wall is far. An enemy with no path to a base is measured by straight line, a little longer.
- **Only ships count**, not bullets or line of sight. Exploding and `out` ships are not enemies. A base another ship is sitting on is skipped.
- **A tie takes the lowest base.** With no live enemy, or no free base, the ship returns to its own base.
- **It is a pure function of the world** (positions, platforms), so the sim stays deterministic and replays stay exact. Ships respawning in the same tick are handled in ship order, so they cannot choose the same base.
- **A tunable, `smartRespawn`,** is on in a normal match (`createTunables()`) and off in `ORIGINAL_TUNABLES`. It travels in the match config, so the server and every client agree. The old golden logs keep the original rule (`smartRespawn: false`); a new golden log covers the new one.
- **Protocol 8:** client and server must run the same sim.

## Consequences

The sim now departs from the original on purpose, in one place. After a death you come back far from the fight, so camping a rival's base stops paying; the cost is a longer trip back and, for a ship that has just died, a respawn that can be on any of the four bases. A client predicts its own respawn from its last picture of the enemies, which can be a little old, so its respawn may differ from the server's and be corrected at the next snapshot; the explosion hides most of it. Nothing about it can be set per hosted game yet; `?smart=0` turns it off in local play. Bots' behaviour is unchanged except that they too respawn by the rule.
