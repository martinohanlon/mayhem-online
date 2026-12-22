import { Input } from "./input";
import { isSolid, LevelData } from "./level";
import { Ship, World } from "./sim";
import { cosDeg, sinDeg } from "./tables";

// A deliberately SIMPLE bot, to exercise combat and ship<->ship collisions in testing.
// Deterministic: a function of world state plus a small cache (BotState) of its own planning.
//
// On wrapping levels (5-6) distances, line of sight, shots and paths all go the short way across the edge.
// Bots deliberately ignore level 1's warp zones: the bottom one is a 2 px strip just above the floor and the top
// exit lands one pixel above it, so bots that used them kept bouncing back and arrived less often than without.
//
//  'turret' : lifts off, hovers above its home platform, faces the nearest enemy and shoots when it has
//             a clear line of sight; shields against incoming shots; lands to refuel.
//  'hunter' : flies a path through the level to the nearest enemy (grid pathfinding), shoots when it can
//             see and aim at it, holds off at close range (avoids ramming), shields, and goes home to
//             refuel when low on fuel.
export type BotMode = "turret" | "hunter";

/** How well a bot plays. Every bot still obeys human input limits (see `pressed`); skill only changes judgement. */
export interface BotSkill {
  reaction: number; // ticks between decisions; the last input is held in between (slow reactions overshoot and crash)
  fireEvery: number; // ticks between shots while aimed
  fireRange: number; // px: only shoots inside this range
  aimError: number; // degrees: slow wobble added to the aim
  shieldChance: number; // 0..1: chance, per 4-tick window, that it reacts to an incoming shot or debris
  wallCare: number; // 0..1: how hard it steers away from rock
  cruise: number; // px/tick: top speed along a path
  landSpeed: number; // px/tick: descent speed on final approach to a pad
  refuelBelow: number; // fuel fraction that sends it home
  refuelTo: number; // fuel fraction it fills to before taking off again
  refuelPlan: number; // 0..1: how much of the fuel needed to fly home (by path length) it keeps in hand; 0 = never plans, runs dry
  powerupRange: number; // px: goes for a powerup closer than this (0 = ignores them)
}
export type SkillName = "easy" | "normal" | "hard";
export const SKILL_NAMES: SkillName[] = ["easy", "normal", "hard"];
/** Live-editable (the dev panel changes these). `hard` is the original bot plus refuelling and powerups. */
export const SKILLS: Record<SkillName, BotSkill> = {
  easy:   { reaction: 6, fireEvery: 45, fireRange: 300, aimError: 14, shieldChance: 0.3, wallCare: 0.05, cruise: 2.3, landSpeed: 1.2, refuelBelow: 0.06, refuelTo: 0.6, refuelPlan: 0, powerupRange: 0 },
  normal: { reaction: 3, fireEvery: 22, fireRange: 380, aimError: 6, shieldChance: 0.7, wallCare: 0.6, cruise: 2.0, landSpeed: 0.85, refuelBelow: 0.15, refuelTo: 0.85, refuelPlan: 0.6, powerupRange: 140 },
  hard:   { reaction: 1, fireEvery: 10, fireRange: 450, aimError: 0, shieldChance: 1, wallCare: 1, cruise: 1.9, landSpeed: 0.7, refuelBelow: 0.2, refuelTo: 0.9, refuelPlan: 1, powerupRange: 220 },
};

/** Deterministic noise in [0,1) from integers (bots may not use Math.random: the sim must replay exactly). */
function noise(a: number, b: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15, 0xc2b2ae35);
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12;
  return ((h >>> 0) % 100000) / 100000;
}

export interface BotState {
  mode: BotMode;
  field: Int32Array | null; // distance-to-goal per grid cell, -1 = unreachable
  goalCell: number;
  fieldTick: number;
  btn: Record<"thrust" | "shield", { on: boolean; tick: number }>; // last output and when it last changed
  skill: SkillName;
  decideTick: number; // last tick a decision was made (reaction time)
  held: number; // the input from that decision
  engaged: boolean; // last decision: in a fight (enemy in range and in sight)
  wantAngle: number | null; // the heading that decision wanted (-180..180), steered toward on every tick
  lastFire: number;
  crashes: number; // crashes in a row near the same place: each makes the bot more careful there (it learns, as a person does)
  crashX: number;
  crashY: number;
  lastCrashTick: number;
  wasDead: boolean;
  homeField: Int32Array | null; // path distance to the home pad, for fuel planning
  homeFieldTick: number;
  liftoff: boolean; // just left a pad: climb straight up until clear of the ground
}
export const createBot = (mode: BotMode = "hunter", skill: SkillName = "hard"): BotState => ({ mode, skill, decideTick: -1e9, held: 0, engaged: false, wantAngle: null, lastFire: -1e9, crashes: 0, crashX: -1e9, crashY: -1e9, lastCrashTick: -1e9, wasDead: false, homeField: null, homeFieldTick: -1e9, liftoff: false, field: null, goalCell: -1, fieldTick: -1e9, btn: { thrust: { on: false, tick: -1e9 }, shield: { on: false, tick: -1e9 } } });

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
interface Grid { gw: number; gh: number; ok: Uint8Array; wrap: boolean }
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

const cellOf = (g: Grid, x: number, y: number) => {
  if (g.wrap) x = ((x % (g.gw * CELL)) + g.gw * CELL) % (g.gw * CELL);
  return Math.min(g.gh - 1, Math.max(0, Math.trunc(y / CELL))) * g.gw + Math.min(g.gw - 1, Math.max(0, Math.trunc(x / CELL)));
};
/** column index of a neighbour; wraps on wrapping levels, -1 if off the grid */
const colOf = (g: Grid, nx: number) => (g.wrap ? (nx + g.gw) % g.gw : nx < 0 || nx >= g.gw ? -1 : nx);

/** Nearest flyable cell to (x,y) (spiral search); -1 if none within 6 cells. */
function nearestOk(g: Grid, x: number, y: number): number {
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
function followPath(g: Grid, field: Int32Array, x: number, y: number, steps: number): Array<{ x: number; y: number; dist: number }> | null {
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

// ---------------------------------------------------------------- helpers
/** Wrapping levels (5-6): the map repeats left and right with the width of the map image. */
const wrapped = (l: LevelData, x: number) => (l.edge.wrapx ? ((x % l.width) + l.width) % l.width : x);
/** shortest signed horizontal distance d (the long way round is never shorter on a wrapping level) */
const dxw = (l: LevelData, d: number) => (l.edge.wrapx ? ((((d + l.width / 2) % l.width) + l.width) % l.width) - l.width / 2 : d);
/** rock at (x,y); off the top or bottom (and off the sides of a non-wrapping level) counts as rock */
function solidAt(l: LevelData, x: number, y: number): boolean {
  x = wrapped(l, x);
  return x < 0 || y < 0 || x >= l.width || y >= l.height || isSolid(l, x, y);
}
function lineClear(l: LevelData, x0: number, y0: number, x1: number, y1: number): boolean {
  const dx = x1 - x0, dy = y1 - y0;
  const n = Math.max(1, Math.floor(Math.hypot(dx, dy) / 3));
  for (let i = 1; i < n; i++) {
    const x = Math.trunc(x0 + (dx * i) / n), y = Math.trunc(y0 + (dy * i) / n);
    if (solidAt(l, x, y)) return false;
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
    const d = Math.hypot(dxw(w.level, e.x - s.x), e.y - s.y);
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
      const rx = dxw(w.level, cx - b.x), ry = cy - b.y;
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
      const rx = dxw(w.level, cx - d.x), ry = cy - d.y;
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
      if (solidAt(l, x, y)) {
        const f = (48 - d) / 40;
        rx -= sx * f; ry -= sy * f;
        break;
      }
    }
  }
  return { x: rx, y: ry };
}

const HOVER_HEIGHT = 50;
const LIFTOFF_CLEAR = 28; // px above the pad before a bot may tilt, aim or shoot (tilted over a pad it falls back and crashes)
// Humans crash while fighting and landing, not while flying a corridor. Low skill is sloppiness in fights; travelling
// between fights keeps at least this much care, reaction and speed discipline, so a bot can always leave its base.
const TRAVEL_CARE = 1, TRAVEL_REACTION = 1, TRAVEL_CRUISE = 1.9; // = the hard bot, which flies every level cleanly
const FUEL_PER_PX = 0.35; // fuel burned per pixel of path flown (thrust ticks, about 40% duty at cruise speed)
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

// ---------------------------------------------------------------- the bot
export function botInput(w: World, me: number, bot: BotState | BotMode = "turret"): number {
  const state: BotState = typeof bot === "string" ? createBot(bot) : bot; // string form = stateless turret use
  const s = w.ships[me];
  if (s.explode || s.out) {
    if (!state.wasDead) {
      // a new place is a new mistake; only failing again near the same spot makes the bot change how it flies
      state.crashes = Math.hypot(s.x - state.crashX, s.y - state.crashY) < 90 ? state.crashes + 1 : 0;
      state.crashX = s.x; state.crashY = s.y; state.lastCrashTick = w.tick; state.wasDead = true;
    }
    state.held = 0; return 0;
  }
  state.wasDead = false;
  const skill = carefulSkill(state, w.tick);
  // Reaction time: decide only every `reaction` ticks. In between, thrust and shield are held (a stale decision), but the
  // ship still turns toward the heading it last wanted. Holding LEFT/RIGHT blindly overshoots and the bot waggles.
  const reaction = state.engaged ? skill.reaction : Math.min(skill.reaction, TRAVEL_REACTION); // slow only in a fight
  if (w.tick - state.decideTick < reaction) {
    let input = state.held & ~(Input.FIRE | Input.LEFT | Input.RIGHT);
    if (state.wantAngle !== null && (!s.landed || s.rebound)) {
      const diff = angleDiff(((state.wantAngle % 360) + 360) % 360, s.angle);
      if (diff > w.tunables.angleStep / 2) input |= Input.RIGHT;
      else if (diff < -w.tunables.angleStep / 2) input |= Input.LEFT;
    }
    return input;
  }
  const input = decide(w, me, state, skill);
  state.decideTick = w.tick; state.held = input;
  return input;
}

/** After crashing again at the same place a bot concentrates: it slows down, gives rock more room and reacts faster; a long
 *  time alive wins the caution back. Without this a bot that crashes at the same bend can crash there forever. */
function carefulSkill(st: BotState, tick: number): BotSkill {
  const base = SKILLS[st.skill];
  const recent = Math.max(0, st.crashes - Math.floor((tick - st.lastCrashTick) / 800));
  if (recent === 0) return base;
  const n = Math.min(recent, 5);
  return { ...base, reaction: Math.max(1, Math.round(base.reaction * Math.pow(0.7, n))), cruise: base.cruise * Math.pow(0.88, n), wallCare: Math.min(1, base.wallCare + 0.2 * n), landSpeed: base.landSpeed * Math.pow(0.92, n) };
}

function decide(w: World, me: number, state: BotState, skill: BotSkill): number {
  const s = w.ships[me];
  const t = w.tunables;
  const home = w.level.platforms[w.spawns[me]];
  const homeX = (home.xmin + home.xmax) / 2, homeY = home.yflat;
  const cx = s.x + 16, cy = s.y + 16;
  const enemy = nearestEnemy(w, me);
  const W_ = w.level;
  const ex = enemy ? cx + dxw(W_, enemy.x + 16 - cx) : 0, ey = enemy ? enemy.y + 16 : 0; // the enemy the short way round
  const los = enemy !== undefined && lineClear(w.level, cx, cy, ex, ey);
  const edist = enemy ? Math.hypot(ex - cx, ey - cy) : Infinity;

  // shield first: releases thrust, as for a human (Q1)
  const threat = s.shieldForce > 20 && (incomingShot(w, me) || incomingDebris(w, me));
  const wantShield = threat && noise(w.tick >> 2, me * 7 + 1) < skill.shieldChance; // a fixed roll per 4-tick window
  if (pressed(state, "shield", wantShield, w.tick, t.botHoldTicks)) return Input.SHIELD;

  // fuel: go home below a floor, or when what is left would barely cover the flight home (by path, not as the crow flies)
  let trip = 0;
  if (skill.refuelPlan > 0 && !s.landed) {
    const gh = gridFor(w.level);
    if (!state.homeField || w.tick - state.homeFieldTick >= 40) {
      state.homeField = bfs(gh, nearestOk(gh, homeX, homeY - 40)); state.homeFieldTick = w.tick;
    }
    const here = nearestOk(gh, cx, cy);
    const steps = here >= 0 ? state.homeField[here] : -1;
    trip = ((steps >= 0 ? steps * CELL : Math.hypot(dxw(W_, homeX - cx), homeY - cy) * 1.5) * FUEL_PER_PX + 60) * skill.refuelPlan;
  }
  const needFuel = s.fuel < Math.max(t.maxFuel * skill.refuelBelow, trip) || (s.landed && s.fuel < t.maxFuel * skill.refuelTo);

  // taking off: stay upright and keep climbing until clear of the pad. A tilted ship that sinks 1 px back onto its pad
  // crashes, so no turning toward the enemy, no shooting, and no 'do not thrust at a ship' veto until it is well up.
  if (s.landed && !needFuel) state.liftoff = true;
  if (state.liftoff) {
    let h = Infinity;
    for (const p of w.level.platforms) if (s.x >= p.xmin - 9 && s.x <= p.xmax - 23) h = Math.min(h, p.yflat - 29 - s.y >= -3 ? p.yflat - 29 - s.y : h);
    if (h >= LIFTOFF_CLEAR || h === Infinity || s.fuel <= 0 || needFuel) state.liftoff = false;
  }
  const lift = state.liftoff;

  // ---- choose where to go ----
  let tx = homeX, ty = homeY - HOVER_HEIGHT; // default: hover over home
  const engaged = enemy !== undefined && !needFuel && edist < skill.fireRange && los;
  state.engaged = engaged;
  let cruise = Math.min(1.5, skill.cruise);
  const g = gridFor(w.level);
  const pu = w.powerup;
  const seek = state.mode === "hunter" && !needFuel && skill.powerupRange > 0 && pu.active &&
    Math.hypot(dxw(W_, pu.x + 6 - cx), pu.y + 6 - cy) < skill.powerupRange;
  const chase = state.mode === "hunter" && enemy !== undefined && !needFuel;
  const goHome = state.mode === "hunter" && needFuel && !(Math.abs(dxw(W_, homeX - cx)) < 60 && cy > homeY - 90 && cy < homeY);

  if ((chase || goHome || seek) && !(chase && !seek && los && edist < 110)) {
    const goalX = seek ? pu.x + 6 : chase ? ex : homeX, goalY = seek ? pu.y + 6 : chase ? ey : homeY - 40;
    const goal = nearestOk(g, goalX, goalY);
    if (goal !== state.goalCell || w.tick - state.fieldTick >= 12) {
      state.field = bfs(g, goal); state.goalCell = goal; state.fieldTick = w.tick;
    }
    const path = state.field ? followPath(g, state.field, cx, cy, 4) : null;
    const wp = path ? path[path.length - 1] : null;
    if (wp) { tx = wp.x; ty = wp.y; cruise = Math.min(skill.cruise, TRAVEL_CRUISE); }
    // a powerup only lives ~4 s: when it is in plain sight go straight at it, a little faster than cruise
    if (seek && lineClear(w.level, cx, cy, cx + dxw(W_, pu.x + 6 - cx), pu.y + 6)) { tx = cx + dxw(W_, pu.x + 6 - cx); ty = pu.y + 6; cruise = skill.cruise * 1.3; }
  } else if (chase) {
    tx = cx; ty = cy; // close and in sight: hold position and fight (don't ram)
  }
  if (needFuel && !goHome) ty = homeY - 4; // final approach: descend onto the pad

  let dvx = clamp(dxw(W_, tx - cx) * 0.05, -cruise, cruise);
  let dvy = clamp((ty - cy) * 0.05, -cruise, cruise);
  if (needFuel && !goHome) {
    dvx = clamp(dxw(W_, homeX - cx) * 0.03, -1, 1);
    dvy = Math.abs(dxw(W_, homeX - cx)) < 40 ? Math.min(dvy, skill.landSpeed) : Math.min(dvy, -0.2);
  }
  // keep clear of every other live ship: push away inside 130 px, and never close on one faster than it allows
  for (let i = 0; i < w.ships.length; i++) {
    const o = w.ships[i];
    if (i === me || o.explode || o.out) continue;
    const rx = -dxw(W_, o.x + 16 - cx), ry = cy - (o.y + 16), d = Math.hypot(rx, ry);
    if (d >= 130 || d === 0) continue;
    const f = ((130 - d) / 130) * 2.2;
    dvx += (rx / d) * f; dvy += (ry / d) * f;
    // closing speed along the line to the other ship
    const closing = -((s.vx - o.vx) * rx + (s.vy - o.vy) * ry) / d;
    if (closing > 0.8) { dvx += (rx / d) * closing; dvy += (ry / d) * closing; }
  }
  const rep = wallRepulsion(w.level, cx, cy);
  // on final approach the pad below is where it wants to be: its push away from rock would hold the bot hovering above it
  if (needFuel && !goHome && rep.y < 0) rep.y = 0;
  const care = engaged ? skill.wallCare : Math.max(skill.wallCare, TRAVEL_CARE);
  dvx += rep.x * 0.8 * care; dvy += rep.y * 0.8 * care;

  // ---- aim / shoot ----
  let wantAim: number | null = null;
  if (engaged && !seek && !lift) {
    wantAim = bearing(cx, cy, ex, ey) + skill.aimError * Math.sin(w.tick * 0.05 + me * 2.1); // slow deterministic wobble
  }

  // ---- steering: tilt to get the desired horizontal velocity, else upright; aim wins ----
  let wantAngle = clamp((dvx - s.vx) * 40, -35, 35);
  if (needFuel && !goHome && Math.abs(dxw(W_, homeX - cx)) < 40) wantAngle = 0;
  if (wantAim !== null) { wantAim = ((wantAim % 360) + 360) % 360; wantAngle = wantAim > 180 ? wantAim - 360 : wantAim; }

  if (lift) wantAngle = 0;
  state.wantAngle = wantAngle;
  let input = 0;
  const diff = angleDiff(((wantAngle % 360) + 360) % 360, s.angle);
  if (!s.landed || s.rebound) {
    if (diff > t.angleStep / 2) input |= Input.RIGHT;
    else if (diff < -t.angleStep / 2) input |= Input.LEFT;
  }
  if (wantAim !== null && Math.abs(diff) <= t.angleStep + skill.aimError && w.tick - state.lastFire >= skill.fireEvery && !s.fire) {
    input |= Input.FIRE; state.lastFire = w.tick;
  }

  // ---- thrust: when moving down faster than wanted and not tilted too far (or falling fast) ----
  const tilt = Math.abs(angleDiff(s.angle, 0));
  const landedWait = s.landed && needFuel;
  // never thrust towards a nearby ship (thrust goes along the nose): the old 'aim then boost' rammed them
  let noseAtShip = false;
  const nx = sinDeg(s.angle), ny = -cosDeg(s.angle);
  for (let i = 0; i < w.ships.length; i++) {
    const o = w.ships[i];
    if (i === me || o.explode || o.out) continue;
    const rx = dxw(W_, o.x + 16 - cx), ry = o.y + 16 - cy, d = Math.hypot(rx, ry);
    if (d < 220 && d > 0 && (rx * nx + ry * ny) / d > 0.6) noseAtShip = true;
  }
  // Falling with the enemy ahead (e.g. above the bot): braking beats crashing, so thrust anyway.
  const fallingBlind = noseAtShip && s.vy > 0.6 && edist > 90;
  const forbid = lift ? s.fuel <= 0 : landedWait || (noseAtShip && !fallingBlind) || s.fuel <= 0 || !(tilt <= 50 || s.vy > 1.5);
  // Every press lasts at least `hold` ticks, so look that far ahead: thrust if a burst of that length ends nearer the
  // wanted vertical speed than coasting does. (Per tick: coasting adds ~gravity, thrust subtracts thrust*cos(angle).)
  const hold = t.botHoldTicks;
  const k = t.accelCoeffY;
  const vyCoast = s.vy + hold * k * t.gravity;
  const vyBurn = s.vy + hold * k * (t.gravity - s.thrustMax * cosDeg(s.angle));
  const wantThrust = !forbid && (Math.abs(vyBurn - dvy) < Math.abs(vyCoast - dvy));
  const takeoff = s.landed && !needFuel && s.fuel > 0;
  if (pressed(state, "thrust", lift ? s.vy > -1.2 : takeoff || wantThrust, w.tick, hold, forbid)) input |= Input.THRUST;
  return input;
}

/** Internals exposed for tests only. */
export const _botGrid = { gridFor, bfs, nearestOk, CELL };
