// Level checker: measures a level against the rules in docs/LEVEL_DESIGN.md and prints warnings.
//   pnpm --filter @mayhem/server exec tsx ../../tools/check-level.ts [level numbers... | all]    (default: all)
// It only advises and always exits 0 (unless a level cannot be read). A warning is a prompt to look at the level or to
// improve the bots, never a gate; thresholds are the LIMITS below and are meant to be argued with.
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { parseLevel, type LevelData } from "../packages/core/src";

const assets = join(dirname(fileURLToPath(import.meta.url)), "../packages/client/public/assets");

const LIMITS = {
  width: 792, height: 1200,
  minPlatforms: 6, maxPlatforms: 11, // the first four are the start bases
  minPadWidth: 45,
  minHeadroom: 70,        // free px above a start base, over the whole pad
  minRoute: 40,           // narrowest route between start bases (px); main routes should be 56
  minBaseSeparation: 500, // px of flight path between two start bases
  overlookRange: 200,     // another platform this close above a base, in line with it, overlooks it
  cell: 8,
};

type Warn = (msg: string) => void;

function loadLevel(n: number): LevelData | null {
  const dir = join(assets, `level${n}`);
  if (!existsSync(join(dir, "level.json"))) return null;
  return parseLevel(JSON.parse(readFileSync(join(dir, "level.json"), "utf8")), new Uint8Array(readFileSync(join(dir, "collision.bin"))));
}

/** Flyable-cell grid for a box with the given half-size, like core's nav grid but with a chosen clearance. */
function grid(l: LevelData, half: number) {
  const W = l.width, H = l.height, C = LIMITS.cell;
  const gw = Math.floor(W / C), gh = Math.floor(H / C), ok = new Uint8Array(gw * gh);
  const solidAt = (x: number, y: number) => {
    if (l.edge.wrapx) x = ((x % W) + W) % W; else if (x < 0 || x >= W) return true;
    return y < 0 || y >= H || l.solid[y * W + x] === 1;
  };
  for (let cy = 0; cy < gh; cy++) for (let cx = 0; cx < gw; cx++) {
    const x = cx * C + C / 2, y = cy * C + C / 2;
    let free = true;
    for (let dy = -half; dy <= half && free; dy += 2) for (let dx = -half; dx <= half; dx += 2) if (solidAt(x + dx, y + dy)) { free = false; break; }
    ok[cy * gw + cx] = free ? 1 : 0;
  }
  return { gw, gh, ok, wrap: l.edge.wrapx };
}
type Grid = ReturnType<typeof grid>;

function bfs(g: Grid, start: number, blocked?: Uint8Array) {
  const dist = new Int32Array(g.gw * g.gh).fill(-1), prev = new Int32Array(g.gw * g.gh).fill(-1), q: number[] = [];
  if (start < 0) return { dist, prev };
  dist[start] = 0; q.push(start);
  for (let h = 0; h < q.length; h++) {
    const c = q[h], cx = c % g.gw, cy = Math.trunc(c / g.gw);
    for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
      let nx = cx + dx; const ny = cy + dy;
      if (g.wrap) nx = (nx + g.gw) % g.gw; else if (nx < 0 || nx >= g.gw) continue;
      if (ny < 0 || ny >= g.gh) continue;
      const n = ny * g.gw + nx;
      if (!g.ok[n] || dist[n] >= 0 || blocked?.[n]) continue;
      dist[n] = dist[c] + 1; prev[n] = c; q.push(n);
    }
  }
  return { dist, prev };
}

/** the flyable cell just above the middle of a platform */
function above(g: Grid, p: { xmin: number; xmax: number; yflat: number }) {
  const cx = Math.trunc((p.xmin + p.xmax) / 2 / LIMITS.cell);
  for (let up = 2; up < 14; up++) {
    const cy = Math.trunc((p.yflat - up * LIMITS.cell) / LIMITS.cell);
    if (cy >= 0 && g.ok[cy * g.gw + cx]) return cy * g.gw + cx;
  }
  return -1;
}

function check(n: number, l: LevelData, warn: Warn, info: (m: string) => void) {
  const P = l.platforms, C = LIMITS.cell;
  if (l.width !== LIMITS.width || l.height !== LIMITS.height) warn(`size is ${l.width}x${l.height}, should be ${LIMITS.width}x${LIMITS.height}`);
  if (P.length < 4) { warn(`only ${P.length} platforms; at least 4 are needed (the first four are the start bases)`); return; }
  if (P.length < LIMITS.minPlatforms || P.length > LIMITS.maxPlatforms) warn(`${P.length} platforms; ${LIMITS.minPlatforms}-${LIMITS.maxPlatforms} is the usual range`);
  info(`${P.length} platforms, ${l.edge.wrapx ? "wraps left-right" : "no wrap"}`);

  P.forEach((p, i) => { if (p.xmax - p.xmin < LIMITS.minPadWidth) warn(`platform ${i} is ${p.xmax - p.xmin} px wide (min ${LIMITS.minPadWidth})`); });

  const free = (x: number, y: number) => { x = l.edge.wrapx ? ((x % l.width) + l.width) % l.width : x; return x >= 0 && x < l.width && y >= 0 && l.solid[y * l.width + x] === 0; };
  const bases = P.slice(0, 4);
  bases.forEach((p, i) => {
    let head = 400;
    for (let x = p.xmin; x <= p.xmax; x += 2) { let d = 0; while (d < head && free(x, p.yflat - 32 - d - 1)) d++; head = Math.min(head, d); }
    if (head < LIMITS.minHeadroom) warn(`start base ${i}: only ${head} px free above the pad (min ${LIMITS.minHeadroom}); bots and players can hit the ceiling on take-off`);
    const cx = (p.xmin + p.xmax) / 2;
    bases.forEach((o, j) => {
      if (j === i || o.yflat >= p.yflat || p.yflat - o.yflat > LIMITS.overlookRange) return;
      if (o.xmin - 40 > cx || o.xmax + 40 < cx) return;
      let clear = true;
      for (let y = o.yflat + 2; y < p.yflat - 32 && clear; y += 2) if (!free(Math.round(cx), y)) clear = false;
      if (clear) warn(`start base ${i} is overlooked by base ${j}, ${p.yflat - o.yflat} px above it with a clear line of fire`);
    });
  });

  // routes: can a box of each size get from every start base to every platform; how far apart are the bases
  const tight = grid(l, 14), wide = grid(l, 20), main = grid(l, 28);
  const reach = (g: Grid, label: string, need: "bases" | "all", report: Warn = warn) => {
    const from = above(g, P[0]);
    const r = bfs(g, from);
    const bad: number[] = [];
    P.forEach((p, i) => { if (need === "bases" && i >= 4) return; const c = above(g, p); if (c < 0 || r.dist[c] < 0) bad.push(i); });
    if (bad.length) report(`${label}: platform(s) ${bad.join(", ")} cannot be reached from base 0`);
    return bad.length === 0;
  };
  reach(tight, "28 px route (what the bots plan with)", "all");
  const rw = reach(wide, `${LIMITS.minRoute} px route`, "bases");
  if (!rw) warn(`the start bases are not all joined by a route ${LIMITS.minRoute} px wide`);
  reach(main, "56 px route", "bases", (m) => info(`note: ${m}; main routes should be 56 px or more`));

  const single: string[] = [];
  for (let i = 0; i < 4; i++) {
    const r = bfs(tight, above(tight, bases[i]));
    for (let j = i + 1; j < 4; j++) {
      const c = above(tight, bases[j]), d = c >= 0 ? r.dist[c] * C : -1;
      if (d >= 0 && d < LIMITS.minBaseSeparation) warn(`start bases ${i} and ${j} are ${d} px apart by flight path (min ${LIMITS.minBaseSeparation})`);
      // a second, separate route: block the first one (except near the ends) and look again
      if (c >= 0 && d >= 0) {
        const blocked = new Uint8Array(tight.gw * tight.gh), path: number[] = [];
        for (let x = c; x >= 0; x = r.prev[x]) path.push(x);
        const keep = 10;
        path.slice(keep, path.length - keep).forEach((cell) => {
          const cx = cell % tight.gw, cy = Math.trunc(cell / tight.gw);
          for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const nx = cx + dx, ny = cy + dy; if (nx >= 0 && nx < tight.gw && ny >= 0 && ny < tight.gh) blocked[ny * tight.gw + nx] = 1; }
        });
        if (path.length > keep * 2 + 4 && bfs(tight, above(tight, bases[i]), blocked).dist[c] < 0) single.push(`${i}-${j}`);
      }
    }
  }
  if (single.length) warn(`only one route between start base pairs ${single.join(", ")} (two separate routes are wanted)`);
}

const args = process.argv.slice(2);
const nums = args.length && args[0] !== "all" ? args.map(Number) : [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((n) => existsSync(join(assets, `level${n}/level.json`)));
let total = 0;
for (const n of nums) {
  const l = loadLevel(n);
  if (!l) { console.error(`level ${n}: no such level in ${assets}`); process.exitCode = 1; continue; }
  const warns: string[] = [], infos: string[] = [];
  check(n, l, (m) => warns.push(m), (m) => infos.push(m));
  console.log(`\nLevel ${n}: ${infos.join("; ")}`);
  if (!warns.length) console.log("  no warnings");
  warns.forEach((w) => console.log(`  WARNING ${w}`));
  total += warns.length;
}
console.log(`\n${total} warning(s) in ${nums.length} level(s). Advisory only: balance and bot behaviour are measured with tools/bot-bases.ts.`);
