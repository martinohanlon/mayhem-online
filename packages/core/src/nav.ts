// Flyable-cell grid and path distance over a level (8 px cells; a cell is flyable when a ship-sized box there touches no rock).
// The bots steer by it, and the respawn picker (spawn.ts) measures how far a base is from the enemy by it.
import { isSolid, LevelData } from "./level";

// ---------------------------------------------------------------- grid / pathfinding
export const CELL = 8;
export const CLEARANCE = 14; // half-size of the box that must be free of solid pixels for a cell to be flyable
export interface Grid { gw: number; gh: number; ok: Uint8Array; wrap: boolean }
const grids = new WeakMap<LevelData, Grid>();

export function gridFor(l: LevelData): Grid {
  let g = grids.get(l);
  if (g) return g;
  const W = l.width, H = l.height;
  const S = new Int32Array((W + 1) * (H + 1)); // integral image of solid pixels
  for (let y = 0; y < H; y++) {
    let row = 0;
    for (let x = 0; x < W; x++) {
      row += l.solid[y * W + x];
      S[(y + 1) * (W + 1) + x + 1] = S[y * (W + 1) + x + 1] + row;
    }
  }
  const gw = Math.floor(W / CELL), gh = Math.floor(H / CELL);
  const ok = new Uint8Array(gw * gh);
  for (let cy = 0; cy < gh; cy++) {
    for (let cx = 0; cx < gw; cx++) {
      const x0 = cx * CELL + CELL / 2 - CLEARANCE, x1 = cx * CELL + CELL / 2 + CLEARANCE;
      const y0 = cy * CELL + CELL / 2 - CLEARANCE, y1 = cy * CELL + CELL / 2 + CLEARANCE;
      if (y0 < 0 || y1 > H) continue;
      const wrap = l.edge.wrapx;
      if (!wrap && (x0 < 0 || x1 > W)) continue;
      const rs = (xa: number, xb: number) => S[y1 * (W + 1) + xb] - S[y0 * (W + 1) + xb] - S[y1 * (W + 1) + xa] + S[y0 * (W + 1) + xa];
      // on a wrapping level the box may straddle the edge: sum both pieces
      const sum = x0 < 0 ? rs(0, x1) + rs(W + x0, W) : x1 > W ? rs(x0, W) + rs(0, x1 - W) : rs(x0, x1);
      ok[cy * gw + cx] = sum === 0 ? 1 : 0;
    }
  }
  g = { gw, gh, ok, wrap: l.edge.wrapx };
  grids.set(l, g);
  return g;
}

export const cellOf = (g: Grid, x: number, y: number) => {
  if (g.wrap) x = ((x % (g.gw * CELL)) + g.gw * CELL) % (g.gw * CELL);
  return Math.min(g.gh - 1, Math.max(0, Math.trunc(y / CELL))) * g.gw + Math.min(g.gw - 1, Math.max(0, Math.trunc(x / CELL)));
};
/** column index of a neighbour; wraps on wrapping levels, -1 if off the grid */
export const colOf = (g: Grid, nx: number) => (g.wrap ? (nx + g.gw) % g.gw : nx < 0 || nx >= g.gw ? -1 : nx);

/** Nearest flyable cell to (x,y) (spiral search); -1 if none within 6 cells. */
export function nearestOk(g: Grid, x: number, y: number): number {
  const c = cellOf(g, x, y), cx = c % g.gw, cy = Math.trunc(c / g.gw);
  let best = -1, bd = Infinity;
  for (let dy = -6; dy <= 6; dy++) for (let dx = -6; dx <= 6; dx++) {
    const nx = colOf(g, cx + dx), ny = cy + dy;
    if (nx < 0 || ny < 0 || ny >= g.gh || !g.ok[ny * g.gw + nx]) continue;
    const d = dx * dx + dy * dy;
    if (d < bd) { bd = d; best = ny * g.gw + nx; }
  }
  return best;
}

export const NB: Array<[number, number]> = [[0, -1], [1, 0], [0, 1], [-1, 0], [1, -1], [1, 1], [-1, 1], [-1, -1]];

export function bfs(g: Grid, goal: number): Int32Array {
  const dist = new Int32Array(g.gw * g.gh).fill(-1);
  if (goal < 0) return dist;
  const q = new Int32Array(g.gw * g.gh);
  let head = 0, tail = 0;
  dist[goal] = 0; q[tail++] = goal;
  while (head < tail) {
    const c = q[head++], cx = c % g.gw, cy = Math.trunc(c / g.gw);
    for (let k = 0; k < 8; k++) {
      const nx = colOf(g, cx + NB[k][0]), ny = cy + NB[k][1];
      if (nx < 0 || ny < 0 || ny >= g.gh) continue;
      const n = ny * g.gw + nx;
      if (!g.ok[n] || dist[n] >= 0) continue;
      if (k >= 4 && (!g.ok[cy * g.gw + nx] || !g.ok[ny * g.gw + cx])) continue; // no corner cutting
      dist[n] = dist[c] + 1; q[tail++] = n;
    }
  }
  return dist;
}

/** Walk `steps` cells down the distance field from (x,y); returns the cells on the way (the first is the start), or null if unreachable. */
export function followPath(g: Grid, field: Int32Array, x: number, y: number, steps: number): Array<{ x: number; y: number; dist: number }> | null {
  let c = nearestOk(g, x, y);
  if (c < 0 || field[c] < 0) return null;
  const startDist = field[c];
  const out = [{ x: (c % g.gw) * CELL + CELL / 2, y: Math.trunc(c / g.gw) * CELL + CELL / 2, dist: startDist }];
  for (let i = 0; i < steps && field[c] > 0; i++) {
    const cx = c % g.gw, cy = Math.trunc(c / g.gw);
    let best = c;
    for (let k = 0; k < 8; k++) {
      const nx = colOf(g, cx + NB[k][0]), ny = cy + NB[k][1];
      if (nx < 0 || ny < 0 || ny >= g.gh) continue;
      const n = ny * g.gw + nx;
      if (field[n] >= 0 && field[n] < field[best]) best = n;
    }
    if (best === c) break;
    c = best;
    out.push({ x: (c % g.gw) * CELL + CELL / 2, y: Math.trunc(c / g.gw) * CELL + CELL / 2, dist: startDist });
  }
  return out;
}
