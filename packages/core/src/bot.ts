import { Input } from "./input";
import { isSolid, LevelData } from "./level";
import { Ship, World } from "./sim";
import { cosDeg, sinDeg } from "./tables";

// A deliberately SIMPLE bot, to exercise combat and ship<->ship collisions in testing.
// Deterministic: a function of world state plus a small cache (BotState) of its own planning.
//
//  'turret' : lifts off, hovers above its home platform, faces the nearest enemy and shoots when it has
//             a clear line of sight; shields against incoming shots; lands to refuel.
//  'hunter' : flies a path through the level to the nearest enemy (grid pathfinding), shoots when it can
//             see and aim at it, holds off at close range (avoids ramming), shields, and goes home to
//             refuel when low on fuel.
export type BotMode = "turret" | "hunter";

export interface BotState {
  mode: BotMode;
  field: Int32Array | null; // distance-to-goal per grid cell, -1 = unreachable
  goalCell: number;
  fieldTick: number;
  btn: Record<"thrust" | "shield", { on: boolean; tick: number }>; // last output and when it last changed
}
export const createBot = (mode: BotMode = "hunter"): BotState => ({ mode, field: null, goalCell: -1, fieldTick: -1e9, btn: { thrust: { on: false, tick: -1e9 }, shield: { on: false, tick: -1e9 } } });

/** Human-like button: a bot may not press, release and press faster than a person can. A button keeps its state for at
 *  least `hold` ticks; `free` lets it release at once (a human can always let go). */
function pressed(st: BotState, key: "thrust" | "shield", want: boolean, tick: number, hold: number, free = false): boolean {
  const b = st.btn[key];
  if (want === b.on) return want;
  if (!(want === false && free) && tick - b.tick < hold) return b.on;
  b.on = want; b.tick = tick;
  return want;
}

// ---------------------------------------------------------------- grid / pathfinding
const CELL = 8;
const CLEARANCE = 14; // half-size of the box that must be free of solid pixels for a cell to be flyable
interface Grid { gw: number; gh: number; ok: Uint8Array }
const grids = new WeakMap<LevelData, Grid>();

function gridFor(l: LevelData): Grid {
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
      if (x0 < 0 || y0 < 0 || x1 > W || y1 > H) continue;
      const sum = S[y1 * (W + 1) + x1] - S[y0 * (W + 1) + x1] - S[y1 * (W + 1) + x0] + S[y0 * (W + 1) + x0];
      ok[cy * gw + cx] = sum === 0 ? 1 : 0;
    }
  }
  g = { gw, gh, ok };
  grids.set(l, g);
  return g;
}

const cellOf = (g: Grid, x: number, y: number) =>
  Math.min(g.gh - 1, Math.max(0, Math.trunc(y / CELL))) * g.gw + Math.min(g.gw - 1, Math.max(0, Math.trunc(x / CELL)));

/** Nearest flyable cell to (x,y) (spiral search); -1 if none within 6 cells. */
function nearestOk(g: Grid, x: number, y: number): number {
  const c = cellOf(g, x, y), cx = c % g.gw, cy = Math.trunc(c / g.gw);
  let best = -1, bd = Infinity;
  for (let dy = -6; dy <= 6; dy++) for (let dx = -6; dx <= 6; dx++) {
    const nx = cx + dx, ny = cy + dy;
    if (nx < 0 || ny < 0 || nx >= g.gw || ny >= g.gh || !g.ok[ny * g.gw + nx]) continue;
    const d = dx * dx + dy * dy;
    if (d < bd) { bd = d; best = ny * g.gw + nx; }
  }
  return best;
}

const NB: Array<[number, number]> = [[0, -1], [1, 0], [0, 1], [-1, 0], [1, -1], [1, 1], [-1, 1], [-1, -1]];

function bfs(g: Grid, goal: number): Int32Array {
  const dist = new Int32Array(g.gw * g.gh).fill(-1);
  if (goal < 0) return dist;
  const q = new Int32Array(g.gw * g.gh);
  let head = 0, tail = 0;
  dist[goal] = 0; q[tail++] = goal;
  while (head < tail) {
    const c = q[head++], cx = c % g.gw, cy = Math.trunc(c / g.gw);
    for (let k = 0; k < 8; k++) {
      const nx = cx + NB[k][0], ny = cy + NB[k][1];
      if (nx < 0 || ny < 0 || nx >= g.gw || ny >= g.gh) continue;
      const n = ny * g.gw + nx;
      if (!g.ok[n] || dist[n] >= 0) continue;
      if (k >= 4 && (!g.ok[cy * g.gw + nx] || !g.ok[ny * g.gw + cx])) continue; // no corner cutting
      dist[n] = dist[c] + 1; q[tail++] = n;
    }
  }
  return dist;
}

/** Walk `steps` cells down the distance field from (x,y); returns the target point, or null if unreachable. */
function followField(g: Grid, field: Int32Array, x: number, y: number, steps: number): { x: number; y: number; dist: number } | null {
  let c = nearestOk(g, x, y);
  if (c < 0 || field[c] < 0) return null;
  const startDist = field[c];
  for (let i = 0; i < steps && field[c] > 0; i++) {
    const cx = c % g.gw, cy = Math.trunc(c / g.gw);
    let best = c;
    for (let k = 0; k < 8; k++) {
      const nx = cx + NB[k][0], ny = cy + NB[k][1];
      if (nx < 0 || ny < 0 || nx >= g.gw || ny >= g.gh) continue;
      const n = ny * g.gw + nx;
      if (field[n] >= 0 && field[n] < field[best]) best = n;
    }
    if (best === c) break;
    c = best;
  }
  return { x: (c % g.gw) * CELL + CELL / 2, y: Math.trunc(c / g.gw) * CELL + CELL / 2, dist: startDist };
}

// ---------------------------------------------------------------- helpers
function lineClear(l: LevelData, x0: number, y0: number, x1: number, y1: number): boolean {
  const dx = x1 - x0, dy = y1 - y0;
  const n = Math.max(1, Math.floor(Math.hypot(dx, dy) / 3));
  for (let i = 1; i < n; i++) {
    const x = Math.trunc(x0 + (dx * i) / n), y = Math.trunc(y0 + (dy * i) / n);
    if (x < 0 || y < 0 || x >= l.width || y >= l.height || isSolid(l, x, y)) return false;
  }
  return true;
}

/** degrees (0 = up, clockwise positive, like ship.angle) from a to b. Only used for decisions, not sim state. */
function bearing(x0: number, y0: number, x1: number, y1: number): number {
  const a = (Math.atan2(x1 - x0, -(y1 - y0)) * 180) / Math.PI;
  return ((a % 360) + 360) % 360;
}
const angleDiff = (target: number, current: number) => ((target - current + 540) % 360) - 180;

function nearestEnemy(w: World, me: number): Ship | undefined {
  const s = w.ships[me];
  let best: Ship | undefined, bd = Infinity;
  for (let i = 0; i < w.ships.length; i++) {
    const e = w.ships[i];
    if (i === me || e.explode || e.out) continue;
    const d = Math.hypot(e.x - s.x, e.y - s.y);
    if (d < bd) { bd = d; best = e; }
  }
  return best;
}

function incomingShot(w: World, me: number): boolean {
  const s = w.ships[me];
  const cx = s.x + 16, cy = s.y + 16;
  for (let i = 0; i < w.ships.length; i++) {
    if (i === me) continue;
    for (const b of w.ships[i].bullets) {
      if (b.free) continue;
      const rx = cx - b.x, ry = cy - b.y;
      const dist = Math.hypot(rx, ry);
      if (dist > 70) continue;
      const dot = (rx * b.dx + ry * b.dy) / (dist * Math.hypot(b.dx, b.dy) || 1);
      if (dot > 0.9) return true;
    }
  }
  return false;
}

/** Debris fragments close to us and moving towards us (or already very close). */
function incomingDebris(w: World, me: number): boolean {
  const s = w.ships[me];
  const cx = s.x + 16, cy = s.y + 16;
  for (const a of w.ships) {
    for (const d of a.debris) {
      if (!d.active) continue;
      const rx = cx - d.x, ry = cy - d.y;
      const dist = Math.hypot(rx, ry);
      if (dist > 80) continue;
      if (dist < 30) return true;
      const rvx = d.vx - s.vx, rvy = d.vy - s.vy; // relative velocity
      const speed = Math.hypot(rvx, rvy);
      if (speed > 0.2 && (rx * rvx + ry * rvy) / (dist * speed) > 0.5) return true;
    }
  }
  return false;
}

/** Crude push away from nearby walls: probe 8 directions, sum away-vectors. */
function wallRepulsion(l: LevelData, cx: number, cy: number): { x: number; y: number } {
  let rx = 0, ry = 0;
  for (let k = 0; k < 8; k++) {
    const a = k * 45, sx = sinDeg(a), sy = -cosDeg(a);
    for (let d = 8; d <= 40; d += 8) {
      const x = Math.trunc(cx + sx * d), y = Math.trunc(cy + sy * d);
      if (x < 0 || y < 0 || x >= l.width || y >= l.height || isSolid(l, x, y)) {
        const f = (48 - d) / 40;
        rx -= sx * f; ry -= sy * f;
        break;
      }
    }
  }
  return { x: rx, y: ry };
}

const HOVER_HEIGHT = 50;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

// ---------------------------------------------------------------- the bot
export function botInput(w: World, me: number, bot: BotState | BotMode = "turret"): number {
  const state: BotState = typeof bot === "string" ? createBot(bot) : bot; // string form = stateless turret use
  const s = w.ships[me];
  if (s.explode || s.out) return 0;
  const t = w.tunables;
  const home = w.level.platforms[w.spawns[me]];
  const homeX = (home.xmin + home.xmax) / 2, homeY = home.yflat;
  const cx = s.x + 16, cy = s.y + 16;
  const enemy = nearestEnemy(w, me);
  const los = enemy !== undefined && lineClear(w.level, cx, cy, enemy.x + 16, enemy.y + 16);
  const ex = enemy ? enemy.x + 16 : 0, ey = enemy ? enemy.y + 16 : 0;
  const edist = enemy ? Math.hypot(ex - cx, ey - cy) : Infinity;

  // shield first: releases thrust, as for a human (Q1)
  const wantShield = s.shieldForce > 20 && (incomingShot(w, me) || incomingDebris(w, me));
  if (pressed(state, "shield", wantShield, w.tick, t.botHoldTicks)) return Input.SHIELD;

  const needFuel = s.fuel < t.maxFuel * 0.2 || (s.landed && s.fuel < t.maxFuel * 0.9);

  // ---- choose where to go ----
  let tx = homeX, ty = homeY - HOVER_HEIGHT; // default: hover over home
  let cruise = 1.5;
  const g = gridFor(w.level);
  const chase = state.mode === "hunter" && enemy !== undefined && !needFuel;
  const goHome = state.mode === "hunter" && needFuel && !(Math.abs(homeX - cx) < 60 && cy > homeY - 90 && cy < homeY);

  if ((chase || goHome) && !(chase && los && edist < 110)) {
    const goalX = chase ? ex : homeX, goalY = chase ? ey : homeY - 40;
    const goal = nearestOk(g, goalX, goalY);
    if (goal !== state.goalCell || w.tick - state.fieldTick >= 12) {
      state.field = bfs(g, goal); state.goalCell = goal; state.fieldTick = w.tick;
    }
    const wp = state.field ? followField(g, state.field, cx, cy, 4) : null;
    if (wp) { tx = wp.x; ty = wp.y; cruise = 1.9; }
  } else if (chase) {
    tx = cx; ty = cy; // close and in sight: hold position and fight (don't ram)
  }
  if (needFuel && !goHome) ty = homeY - 4; // final approach: descend onto the pad

  let dvx = clamp((tx - cx) * 0.05, -cruise, cruise);
  let dvy = clamp((ty - cy) * 0.05, -cruise, cruise);
  if (needFuel && !goHome) {
    dvx = clamp((homeX - cx) * 0.03, -1, 1);
    dvy = Math.abs(homeX - cx) < 40 ? Math.min(dvy, 0.7) : Math.min(dvy, -0.2);
  }
  // keep clear of every other live ship: push away inside 130 px, and never close on one faster than it allows
  for (let i = 0; i < w.ships.length; i++) {
    const o = w.ships[i];
    if (i === me || o.explode || o.out) continue;
    const rx = cx - (o.x + 16), ry = cy - (o.y + 16), d = Math.hypot(rx, ry);
    if (d >= 130 || d === 0) continue;
    const f = ((130 - d) / 130) * 2.2;
    dvx += (rx / d) * f; dvy += (ry / d) * f;
    // closing speed along the line to the other ship
    const closing = -((s.vx - o.vx) * rx + (s.vy - o.vy) * ry) / d;
    if (closing > 0.8) { dvx += (rx / d) * closing; dvy += (ry / d) * closing; }
  }
  const rep = wallRepulsion(w.level, cx, cy);
  dvx += rep.x * 0.8; dvy += rep.y * 0.8;

  // ---- aim / shoot ----
  let wantAim: number | null = null;
  if (enemy && !needFuel && edist < 450 && los) wantAim = bearing(cx, cy, ex, ey);

  // ---- steering: tilt to get the desired horizontal velocity, else upright; aim wins ----
  let wantAngle = clamp((dvx - s.vx) * 40, -35, 35);
  if (needFuel && !goHome && Math.abs(homeX - cx) < 40) wantAngle = 0;
  if (wantAim !== null) wantAngle = wantAim > 180 ? wantAim - 360 : wantAim;

  let input = 0;
  const diff = angleDiff(((wantAngle % 360) + 360) % 360, s.angle);
  if (!s.landed || s.rebound) {
    if (diff > t.angleStep / 2) input |= Input.RIGHT;
    else if (diff < -t.angleStep / 2) input |= Input.LEFT;
  }
  if (wantAim !== null && Math.abs(diff) <= t.angleStep && w.tick % 10 === 0 && !s.fire) input |= Input.FIRE;

  // ---- thrust: when moving down faster than wanted and not tilted too far (or falling fast) ----
  const tilt = Math.abs(angleDiff(s.angle, 0));
  const landedWait = s.landed && needFuel;
  // never thrust towards a nearby ship (thrust goes along the nose): the old 'aim then boost' rammed them
  let noseAtShip = false;
  const nx = sinDeg(s.angle), ny = -cosDeg(s.angle);
  for (let i = 0; i < w.ships.length; i++) {
    const o = w.ships[i];
    if (i === me || o.explode || o.out) continue;
    const rx = o.x + 16 - cx, ry = o.y + 16 - cy, d = Math.hypot(rx, ry);
    if (d < 220 && d > 0 && (rx * nx + ry * ny) / d > 0.6) noseAtShip = true;
  }
  // Falling with the enemy ahead (e.g. above the bot): braking beats crashing, so thrust anyway.
  const fallingBlind = noseAtShip && s.vy > 0.6 && edist > 90;
  const forbid = landedWait || (noseAtShip && !fallingBlind) || s.fuel <= 0 || !(tilt <= 50 || s.vy > 1.5);
  // Every press lasts at least `hold` ticks, so look that far ahead: thrust if a burst of that length ends nearer the
  // wanted vertical speed than coasting does. (Per tick: coasting adds ~gravity, thrust subtracts thrust*cos(angle).)
  const hold = t.botHoldTicks;
  const k = t.accelCoeffY;
  const vyCoast = s.vy + hold * k * t.gravity;
  const vyBurn = s.vy + hold * k * (t.gravity - s.thrustMax * cosDeg(s.angle));
  const wantThrust = !forbid && (Math.abs(vyBurn - dvy) < Math.abs(vyCoast - dvy));
  const takeoff = s.landed && !needFuel && s.fuel > 0;
  if (pressed(state, "thrust", takeoff || wantThrust, w.tick, hold, forbid)) input |= Input.THRUST;
  return input;
}
