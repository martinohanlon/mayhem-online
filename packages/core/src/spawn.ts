// Smart respawn (ADR 0017): a ship that comes back from an explosion starts on the base that is farthest, by path, from the
// nearest enemy ship. Only the level's first four platforms are bases; the first spawn of a match is not decided here.
// A pure function of the world (ship positions and the level), so it is deterministic and replays stay exact.
import { LevelData } from "./level";
import { SHIP_SIZE } from "./mask";
import { CELL, bfs, gridFor, nearestOk } from "./nav";
import type { Ship, World } from "./sim";

/** how many of a level's platforms are start bases (the rest are only places to land) */
export const BASES = 4;
/** a ship this near above a base (centre within the platform's width plus a ship, bottom within this many px of it) is on it */
const OCCUPIED_ABOVE = 60;

const HALF = SHIP_SIZE / 2;
const SPAWN_DY = 29 - HALF; // spawnShip puts the ship's top 29 px above the platform line

/** per level: the path distance (in cells) from each base to every flyable cell, worked out once */
const fieldsOf = new WeakMap<LevelData, Int32Array[]>();
function baseFields(l: LevelData): Int32Array[] {
  let f = fieldsOf.get(l);
  if (f) return f;
  const g = gridFor(l);
  f = l.platforms.slice(0, BASES).map((p) => bfs(g, nearestOk(g, Math.trunc((p.xmin + p.xmax) / 2), p.yflat - SPAWN_DY)));
  fieldsOf.set(l, f);
  return f;
}

/** the shortest horizontal distance, going round the edge on a wrapping level */
const dxw = (l: LevelData, d: number) => (l.edge.wrapx ? ((((d + l.width / 2) % l.width) + l.width) % l.width) - l.width / 2 : d);

const alive = (s: Ship) => !s.explode && !s.out;

function occupied(l: LevelData, base: number, others: Ship[]): boolean {
  const p = l.platforms[base];
  return others.some((s) => {
    const cx = s.x + HALF, bottom = s.y + SHIP_SIZE;
    return Math.abs(dxw(l, cx - (p.xmin + p.xmax) / 2)) <= (p.xmax - p.xmin) / 2 + HALF && bottom >= p.yflat - OCCUPIED_ABOVE && bottom <= p.yflat + 8;
  });
}

/**
 * The platform ship `idx` respawns on: of the bases no other ship is on, the one with the greatest path distance to the
 * nearest live enemy; a tie takes the lowest base. With no live enemy, or no free base, it goes back to its own.
 */
export function bestBase(w: World, idx: number): number {
  const own = w.spawns[idx], l = w.level;
  const enemies = w.ships.filter((s, i) => i !== idx && alive(s));
  const n = Math.min(BASES, l.platforms.length);
  if (enemies.length === 0 || n === 0) return own;
  const g = gridFor(l), fields = baseFields(l);
  const cells = enemies.map((s) => nearestOk(g, s.x + HALF, s.y + HALF)); // an enemy in the air is measured from the flyable cell nearest it
  let best = -1, bestDist = -1;
  for (let b = 0; b < n; b++) {
    if (occupied(l, b, enemies)) continue;
    let nearest = Infinity;
    enemies.forEach((s, k) => {
      const d = cells[k] >= 0 && fields[b][cells[k]] >= 0
        ? fields[b][cells[k]]
        : Math.hypot(dxw(l, s.x + HALF - (l.platforms[b].xmin + l.platforms[b].xmax) / 2), s.y + HALF - (l.platforms[b].yflat - SPAWN_DY)) * 1.5 / CELL; // no path: straight line, a little longer
      if (d < nearest) nearest = d;
    });
    if (nearest > bestDist) { bestDist = nearest; best = b; }
  }
  return best < 0 ? own : best;
}
