import { Input } from "./input";
import { PU, Powerup, applyOptionEffects, createPowerup, powerupStep } from "./powerup";
import { LevelData, Platform, isSolid } from "./level";
import { SHIP_SIZE, ShipMasks } from "./mask";
import { bestBase } from "./spawn";
import { cosDeg, sinDeg } from "./tables";
import { Tunables } from "./tunables";

// Direct port of the original's per-tick logic (vaisseau/physics/command/collision/player_view),
// at a FIXED 40 Hz step. Every `* (dt / 0.025)` in the original is exactly 1 here.
// No graphics, no clock, no I/O, no Math.random, no Math.sin/cos.

export interface Bullet { x: number; y: number; px: number; py: number; dx: number; dy: number; free: boolean }
export interface Debris {
  x: number; y: number; px: number; py: number; vx: number; vy: number; ax: number; ay: number;
  impulsion: number; angle: number; active: boolean;
}

export interface Ship {
  // px/py precise; x/y = truncated ints used for collision (as the original)
  px: number; py: number; x: number; y: number;
  vx: number; vy: number; ax: number; ay: number;
  impactX: number; impactY: number; // floats (fix B1: the original truncated these to int)
  angle: number; anglePrecise: number;
  thrust: number; thrustMax: number;
  fuel: number; shield: boolean; shieldForce: number; shieldDownPerTick: number;
  landed: boolean; rebound: boolean; refueling: boolean;
  fire: boolean; fireDelay: boolean;
  explode: boolean; explodeTick: number;
  lives: number;
  /** score, kept in every game type: kills = ships destroyed by this ship's bullets; deaths = times this ship exploded */
  kills: number; deaths: number;
  /** held powerup (PU.*), ticks left, and whether this death has already dropped one */
  option: number; optionTicks: number; powerupDropped: boolean;
  /** bounce mode (ADR 0020): ticks of shield flash left after a wall hit, and whether the ship is touching a wall now */
  wallFlash: number; wallTouch: boolean;
  /** true once the ship has run out of lives (stays dead). */
  out: boolean;
  bullets: Bullet[];
  debris: Debris[];
}

export interface World {
  tick: number;
  level: LevelData;
  /** one mask set per ship (ships can have different sprites) */
  masks: ShipMasks[];
  tunables: Tunables;
  ships: Ship[];
  /** platform index each ship spawns/respawns on (original: ship i -> platform i) */
  spawns: number[];
  /** match result; only decided when there are 2+ ships. winner: ship index, or -1 = draw (B3 fix) */
  over: boolean;
  winner: number;
  overTick: number;
  /** the (single) powerup on the map, and the seeded PRNG state that picks its type */
  powerup: Powerup;
  rng: number;
}

const MAX_BULLET_POOL = 50;
const DEBRIS_COUNT = 8;

export function spawnShip(ship: Ship, p: Platform, t: Tunables): void {
  ship.x = Math.trunc((p.xmin + p.xmax) / 2) - 16;
  ship.y = p.yflat - 29;
  ship.px = ship.x; ship.py = ship.y;
  ship.fuel = t.maxFuel; ship.shieldForce = t.maxShield;
  ship.explodeTick = 0; ship.explode = false;
  ship.thrustMax = t.thrustMax; ship.shieldDownPerTick = t.shieldDownPerTick;
  ship.impactX = 0; ship.impactY = 0;
  ship.ax = ship.ay = ship.vx = ship.vy = 0;
  ship.thrust = 0; ship.shield = false;
  ship.fire = false; ship.fireDelay = false;
  ship.landed = true; ship.rebound = false; ship.refueling = false;
  ship.angle = 0; ship.anglePrecise = 0;
  ship.option = PU.NONE; ship.optionTicks = 0; ship.powerupDropped = false;
  ship.wallFlash = 0; ship.wallTouch = false;
}

export function createShip(level: LevelData, platformIndex: number, t: Tunables, lives = t.startLives): Ship {
  const ship = { lives, kills: 0, deaths: 0, out: false, bullets: [] as Bullet[], debris: [] as Debris[] } as Ship;
  for (let i = 0; i < MAX_BULLET_POOL; i++) ship.bullets.push({ x: 0, y: 0, px: 0, py: 0, dx: 0, dy: 0, free: true });
  for (let i = 0; i < DEBRIS_COUNT; i++)
    ship.debris.push({ x: 0, y: 0, px: 0, py: 0, vx: 0, vy: 0, ax: 0, ay: 0, impulsion: 0, angle: 0, active: false });
  spawnShip(ship, level.platforms[platformIndex], t);
  return ship;
}

export function createWorld(
  level: LevelData, masks: ShipMasks[], tunables: Tunables, shipCount: number, spawns?: number[], seed = 1,
): World {
  const sp = Array.from({ length: shipCount }, (_, i) => spawns?.[i] ?? i);
  const ships: Ship[] = sp.map((p) => createShip(level, p, tunables));
  return { tick: 0, level, masks, tunables, ships, spawns: sp, over: false, winner: -1, overTick: 0, powerup: createPowerup(), rng: seed | 0 };
}

/** Advance the world by exactly one 40 Hz tick. Mutates `w`. */
export function step(w: World, inputs: ArrayLike<number>): void {
  const t = w.tunables;
  const ships = w.ships;

  if (w.over) { freezeFinished(w); w.overTick++; w.tick++; return; }

  for (const s of ships) applyOptionEffects(s, t);
  for (let i = 0; i < ships.length; i++) handleCommand(ships[i], inputs[i] | 0, w, i);
  for (let i = 0; i < ships.length; i++) physics(ships[i], w, i);
  for (const s of ships) fuelShield(s, t);

  megaCollisionTest(w);

  for (const s of ships) { initShot(s, t); plotShots(s, w); }
  for (const s of ships) explosionStep(s, w);
  for (const s of ships) debrisStep(s, w);
  powerupStep(w);
  for (const s of ships) warpShip(s, w.level);
  for (const s of ships) wrapShip(s, w.level);

  if (!w.over) {
    if (t.timeLimitTicks > 0) {
      // timed game: the clock decides, on score (see timedWinner)
      if (w.tick + 1 >= t.timeLimitTicks) { w.over = true; w.winner = timedWinner(ships); }
    } else if (ships.length >= 2) {
      const alive = ships.filter((s) => !s.out);
      if (alive.length <= 1) { w.over = true; w.winner = alive.length === 1 ? ships.indexOf(alive[0]) : -1; }
    }
  }
  if (w.over) w.overTick++;
  w.tick++;
}

/**
 * A finished match holds still until the next one starts: nobody flies, shoots or respawns, and shots in the air are dropped.
 * Explosions already under way (the last kill) play out, and their debris keeps flying, so the end looks finished, not cut off.
 */
function freezeFinished(w: World): void {
  for (const s of w.ships) {
    s.thrust = 0; s.shield = false; s.fire = false; s.fireDelay = false; s.refueling = false;
    s.wallTouch = false; s.wallFlash = 0;
    for (const b of s.bullets) b.free = true;
    if (s.explode && !s.out && s.explodeTick < w.tunables.respawnTicks) s.explodeTick++;
    debrisStep(s, w);
  }
}

/** Timed game result: most kills; a tie is broken by fewer deaths; still tied at the top is a draw (-1). */
export function timedWinner(ships: Ship[]): number {
  let best = -1, tied = false;
  ships.forEach((s, i) => {
    if (best < 0) { best = i; return; }
    const b = ships[best];
    if (s.kills > b.kills || (s.kills === b.kills && s.deaths < b.deaths)) { best = i; tied = false; }
    else if (s.kills === b.kills && s.deaths === b.deaths) tied = true;
  });
  return tied ? -1 : best;
}

/** Destroy a ship. Counts one death (once per explosion). Kill credit is given by the caller (bullets only). */
export function explodeShip(s: Ship): void {
  if (!s.explode) s.deaths++;
  s.explode = true; s.thrust = 0; s.shield = false; s.fire = false;
}

// ---- command.cpp ------------------------------------------------------------
function handleCommand(s: Ship, input: number, w: World, idx: number): void {
  const t = w.tunables;
  if (s.explode) return;
  const left = (input & Input.LEFT) !== 0, right = (input & Input.RIGHT) !== 0;
  const thrust = (input & Input.THRUST) !== 0, shield = (input & Input.SHIELD) !== 0, fire = (input & Input.FIRE) !== 0;

  if (!s.landed || s.rebound) {
    const oldAngle = s.angle, oldPrecise = s.anglePrecise;
    if (left) s.anglePrecise -= t.angleStep;
    if (right) s.anglePrecise += t.angleStep;
    s.anglePrecise = ((s.anglePrecise % 360) + 360) % 360;
    s.angle = Math.trunc(s.anglePrecise);
    if (!t.wallCollision && s.angle !== oldAngle && !fitAfterTurn(w, idx)) { s.angle = oldAngle; s.anglePrecise = oldPrecise; }
  }

  if (shield) {
    // Q1 (ruled: keep): holding shield, in ANY state, prevents thrust.
    s.shield = true;
    s.thrust = 0;
  } else if (s.fuel > 0 && thrust) {
    s.thrust = s.thrustMax; s.shield = false; s.landed = false;
  } else {
    s.thrust = 0; s.shield = false;
  }

  s.fireDelay = fire && !s.fire && !s.shield; // fire on the press edge only (Q3: keep)
  s.fire = fire && !s.shield;
}

// ---- physics.cpp ------------------------------------------------------------
function physics(s: Ship, w: World, idx: number): void {
  const t = w.tunables;
  s.rebound = false;
  const bounce = !t.wallCollision && !s.explode && !s.landed;
  if (s.wallFlash > 0) s.wallFlash--;
  s.wallTouch = false;
  if (bounce) freeFromWall(w, idx);
  if (!s.explode) {
    if (!s.landed) {
      s.ax = s.thrust * sinDeg(s.angle);
      s.ay = t.gravity + s.thrust * -cosDeg(s.angle);
      if (s.impactX || s.impactY) {
        s.ax += t.impactCoeff * s.impactX;
        s.ay += t.impactCoeff * s.impactY;
        s.impactX = s.impactY = 0;
      }
      s.vx += t.accelCoeffX * s.ax;
      s.vy += t.accelCoeffY * s.ay;
      s.vx *= t.xFriction;
      s.vy *= t.yFriction;
      if (bounce) {
        // ADR 0020: move a pixel at a time, stop at the wall, keep the other axis going (so a ship slides)
        if (sweep(w, idx, true, t.velCoeffX * s.vx)) { wallHit(s, t, Math.abs(s.vx)); s.vx = -s.vx * t.wallRestitution; }
        if (sweep(w, idx, false, t.velCoeffY * s.vy)) { wallHit(s, t, Math.abs(s.vy)); s.vy = -s.vy * t.wallRestitution; }
      } else {
        s.px += t.velCoeffX * s.vx;
        s.py += t.velCoeffY * s.vy;
      }
    } else {
      s.ax = s.ay = s.vx = s.vy = 0;
    }
  }
  s.x = Math.trunc(s.px);
  s.y = Math.trunc(s.py);
  if (bounce && t.wallShield) s.wallTouch = touchesWall(w, idx);
  for (const p of w.level.platforms) s.rebound = testLanded(s, p, t) || s.rebound;
}

function testLanded(s: Ship, p: Platform, t: Tunables): boolean {
  const xmin = p.xmin - 9, xmax = p.xmax - 23, yflat = p.yflat - 29;
  const upright = s.angle <= t.landAngleWindow || s.angle >= 360 - t.landAngleWindow;
  if (xmin <= s.x && s.x <= xmax && s.y >= yflat && s.y <= yflat + 3 && s.vy > 0 && upright) {
    s.vy = -(s.vy / t.landBounceDivY);
    s.vx = s.vx / t.landBounceDivX;
    s.angle = 0; s.anglePrecise = 0;
    s.y = yflat; s.py = yflat;
    if (-t.landedSpeedLimit <= s.vx && s.vx < t.landedSpeedLimit && -t.landedSpeedLimit < s.vy && s.vy < t.landedSpeedLimit) {
      s.landed = true;
    }
    return true;
  }
  return false;
}

// ---- vaisseau_data.cpp fuel_shield_calcul -----------------------------------
function fuelShield(s: Ship, t: Tunables): void {
  s.refueling = false;
  if (s.fireDelay) s.fuel -= t.fuelPerShot;
  if (!(s.landed || s.rebound) && s.thrust !== 0 && s.fuel > 0) s.fuel -= t.fuelDownPerTick;
  else if ((s.landed || s.rebound) && s.thrust === 0 && s.fuel < t.maxFuel) {
    s.fuel += t.fuelUpPerTick; s.refueling = true;
  }
  s.fuel = Math.min(Math.max(s.fuel, 0), t.maxFuel);

  if ((s.shield || s.wallTouch) && s.shieldForce > 0) s.shieldForce -= s.shieldDownPerTick;
  else if (!s.shield && !s.wallTouch && s.shieldForce < t.maxShield) s.shieldForce += t.shieldUpPerTick;
  s.shieldForce = Math.min(Math.max(s.shieldForce, 0), t.maxShield);
}

// ---- collision.cpp ----------------------------------------------------------
const maskBase = (m: ShipMasks, s: Ship) => Math.trunc(s.angle / m.angleStep) * SHIP_SIZE * SHIP_SIZE;

/** Bullet/debris point vs ship mask: the pixel plus its up/right neighbours, as the original. */
function pointHitsShip(m: ShipMasks, s: Ship, px: number, py: number): boolean {
  const xt = px - s.x, yt = py - s.y;
  if (xt < 0 || xt >= SHIP_SIZE || yt < 0 || yt >= SHIP_SIZE) return false;
  const base = maskBase(m, s);
  const at = (x: number, y: number) => m.data[base + y * SHIP_SIZE + x] === 1;
  let b = at(xt, yt);
  if (xt + 1 < SHIP_SIZE) {
    if (yt - 1 >= 0) b = at(xt + 1, yt - 1) || at(xt, yt - 1) || b;
    b = at(xt + 1, yt) || b;
  } else if (yt - 1 >= 0) {
    b = at(xt, yt - 1) || b;
  }
  return b;
}

/** Mirrors collision_tir_ship. Returns the index of the ship whose bullet killed `vi`, or -1 if it survived. */
function hitByBullet(w: World, vi: number): number {
  const v = w.ships[vi], m = w.masks[vi];
  for (let ai = 0; ai < w.ships.length; ai++) {
    for (const b of w.ships[ai].bullets) {
      if (b.free || !pointHitsShip(m, v, b.x, b.y)) continue;
      b.free = true;
      const protecting = v.shield && v.shieldForce > 0;
      if (protecting && !v.landed) { v.impactX = b.dx; v.impactY = b.dy; } // B1: float, not truncated
      return protecting ? -1 : ai;
    }
  }
  return -1;
}

function hitByDebris(w: World, vi: number): boolean {
  const v = w.ships[vi], m = w.masks[vi];
  for (const a of w.ships) {
    for (const d of a.debris) {
      if (!d.active || !pointHitsShip(m, v, d.x, d.y)) continue;
      d.active = false;
      const protecting = v.shield && v.shieldForce > 0;
      if (protecting && !v.landed) { v.impactX = d.vx; v.impactY = d.vy; }
      return !protecting;
    }
  }
  return false;
}

function shipsOverlap(w: World, ai: number, bi: number): boolean {
  const a = w.ships[ai], b = w.ships[bi];
  const x0 = Math.max(a.x, b.x), x1 = Math.min(a.x, b.x) + SHIP_SIZE;
  const y0 = Math.max(a.y, b.y), y1 = Math.min(a.y, b.y) + SHIP_SIZE;
  if (x0 >= x1 || y0 >= y1) return false;
  const ma = w.masks[ai], mb = w.masks[bi];
  const ba = maskBase(ma, a), bb = maskBase(mb, b);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      if (ma.data[ba + (y - a.y) * SHIP_SIZE + (x - a.x)] && mb.data[bb + (y - b.y) * SHIP_SIZE + (x - b.x)]) return true;
    }
  }
  return false;
}

/** mega_collision_test: per ship debris -> shots -> terrain, then ship<->ship (both die). */
function megaCollisionTest(w: World): void {
  const ships = w.ships;
  for (let i = 0; i < ships.length; i++) {
    const s = ships[i];
    if (!s.explode && hitByDebris(w, i)) explodeShip(s);
    // (DCA and back-shot hits are out of v1 / not yet implemented)
    const killer = s.explode ? -1 : hitByBullet(w, i);
    if (killer >= 0) {
      explodeShip(s);
      if (killer !== i) ships[killer].kills++; // a bullet kill scores; hitting yourself does not (wall, debris and ramming never do)
    } else if (!s.explode && !s.landed && terrainCollision(s, w, i)) explodeShip(s);
  }
  for (let i = 0; i < ships.length; i++) {
    for (let j = ships.length - 1; j > i; j--) {
      if (!ships[i].explode && !ships[j].explode && shipsOverlap(w, i, j)) {
        explodeShip(ships[i]); explodeShip(ships[j]);
      }
    }
  }
}

// ---- bounce mode (ADR 0020): a ship is never inside a wall ------------------
/** Landing grace next to a pad (Q2), for a ship at (x, y, angle): the pad pixels do not count as wall there. */
function padGrace(w: World, s: Ship, x: number, y: number, angle: number): boolean {
  const t = w.tunables;
  const upright = angle <= t.landAngleWindow || angle >= 360 - t.landAngleWindow;
  for (const p of w.level.platforms) {
    const xmin = p.xmin - 9, xmax = p.xmax - 23, yflat = p.yflat - 29;
    if (xmin > x || x > xmax) continue;
    if (upright && y >= yflat && y <= yflat + 3) return true;
    if (upright && s.shield && y >= yflat - 1 && y <= yflat + 3) return true;
    if (s.thrust && y >= yflat - 1 && y <= yflat + 1) return true;
  }
  return false;
}

/** Would ship `idx`, placed at (x, y) facing `angle`, have any pixel inside a wall? (31x31 as Q4.) */
export function overlapsWall(w: World, idx: number, x: number, y: number, angle: number): boolean {
  const s = w.ships[idx], lvl = w.level, m = w.masks[idx];
  if (padGrace(w, s, x, y, angle)) return false;
  const base = Math.trunc(angle / m.angleStep) * SHIP_SIZE * SHIP_SIZE;
  for (let j = 0; j < 31; j++) {
    const yp = y + j;
    if (yp < 0 || yp >= lvl.height) continue;
    for (let i = 0; i < 31; i++) {
      const xp = x + i;
      if (xp >= 0 && xp < lvl.width && isSolid(lvl, xp, yp) && m.data[base + j * SHIP_SIZE + i]) return true;
    }
  }
  return false;
}

/** A wall hit at `speed` (px per tick, head on): shield is lost at once, in proportion, and the shield flashes. */
function wallHit(s: Ship, t: Tunables, speed: number): void {
  if (!t.wallShield) return;
  s.shieldForce -= t.wallShieldPerSpeed * speed;
  if (speed > 0.5) s.wallFlash = t.wallFlashTicks;
}

/** Move along one axis a pixel at a time; true if a wall stopped it (the ship stays at its last free spot). */
function sweep(w: World, idx: number, alongX: boolean, delta: number): boolean {
  const s = w.ships[idx];
  const n = Math.ceil(Math.abs(delta));
  if (n === 0) return false;
  const d = delta / n;
  for (let i = 0; i < n; i++) {
    const px = alongX ? s.px + d : s.px, py = alongX ? s.py : s.py + d;
    const x = Math.trunc(px), y = Math.trunc(py);
    if ((x !== s.x || y !== s.y) && overlapsWall(w, idx, x, y, s.angle)) return true;
    s.px = px; s.py = py; s.x = x; s.y = y;
    if (!alongX && delta > 0 && inLandingBand(w, s)) return false; // let testLanded have it
  }
  return false;
}

function inLandingBand(w: World, s: Ship): boolean {
  const t = w.tunables;
  if (!(s.angle <= t.landAngleWindow || s.angle >= 360 - t.landAngleWindow) || s.vy <= 0) return false;
  for (const p of w.level.platforms) {
    const yflat = p.yflat - 29;
    if (p.xmin - 9 <= s.x && s.x <= p.xmax - 23 && s.y >= yflat && s.y <= yflat + 3) return true;
  }
  return false;
}

/** Offsets to try, nearest first, when a ship has to be pushed out of (or clear of) a wall. */
const NUDGES: [number, number][] = (() => {
  const o: [number, number][] = [];
  for (let r = 1; r <= 6; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (Math.max(Math.abs(dx), Math.abs(dy)) === r) o.push([dx, dy]);
  return o;
})();

function nudgeFree(w: World, idx: number, maxR: number): boolean {
  const s = w.ships[idx];
  for (const [dx, dy] of NUDGES) {
    if (Math.max(Math.abs(dx), Math.abs(dy)) > maxR) break;
    if (!overlapsWall(w, idx, s.x + dx, s.y + dy, s.angle)) {
      s.px += dx; s.py += dy; s.x = Math.trunc(s.px); s.y = Math.trunc(s.py);
      return true;
    }
  }
  return false;
}

/** Safety net: a ship that somehow starts a tick inside a wall (a warp, a respawn) is moved out to the nearest free spot. */
function freeFromWall(w: World, idx: number): void {
  const s = w.ships[idx];
  if (overlapsWall(w, idx, s.x, s.y, s.angle)) nudgeFree(w, idx, 6);
}

/** After a turn: a ship that would turn into a wall is nudged clear (up to 2 px) or, failing that, does not turn. */
function fitAfterTurn(w: World, idx: number): boolean {
  const s = w.ships[idx];
  return !overlapsWall(w, idx, s.x, s.y, s.angle) || nudgeFree(w, idx, 2);
}

/** Is the ship resting against a wall (one pixel either way along an axis)? */
function touchesWall(w: World, idx: number): boolean {
  const s = w.ships[idx];
  return overlapsWall(w, idx, s.x + 1, s.y, s.angle) || overlapsWall(w, idx, s.x - 1, s.y, s.angle) ||
    overlapsWall(w, idx, s.x, s.y + 1, s.angle) || overlapsWall(w, idx, s.x, s.y - 1, s.angle);
}

function terrainCollision(s: Ship, w: World, idx: number): boolean {
  const t = w.tunables, lvl = w.level;
  // bounce mode: walls never overlap a ship (ADR 0020). A ship with no fuel cannot fly off, so touching a wall crashes it;
  // with wallShield, a ship whose shield is gone crashes when it hits or touches a wall.
  if (!t.wallCollision) return (s.fuel <= 0 && touchesWall(w, idx)) || (t.wallShield && s.shieldForce <= 0 && s.wallTouch);
  // Grace near platforms (Q2: keep). B6 (ruled: fix): the "upright" window is now in degrees
  // and matches the landing window, instead of the Amiga 0-255 test applied to degrees.
  const upright = s.angle <= t.landAngleWindow || s.angle >= 360 - t.landAngleWindow;
  for (const p of lvl.platforms) {
    const xmin = p.xmin - 9, xmax = p.xmax - 23, yflat = p.yflat - 29;
    if (xmin > s.x || s.x > xmax) continue;
    if (upright && s.y >= yflat && s.y <= yflat + 3) return false;
    if (upright && s.shield && s.y >= yflat - 1 && s.y <= yflat + 3) return false;
    if (s.thrust && s.y >= yflat - 1 && s.y <= yflat + 1) return false;
  }

  const m = w.masks[idx];
  const base = maskBase(m, s);
  const size = 31; // the original tests 31x31, not 32x32 (Q4: keep)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const xp = s.x + x, yp = s.y + y;
      if (xp >= 0 && xp < lvl.width && yp >= 0 && yp < lvl.height &&
          isSolid(lvl, xp, yp) && m.data[base + y * SHIP_SIZE + x]) {
        return true;
      }
    }
  }
  return false;
}

// ---- player_view.cpp init_tir / plot_tir ------------------------------------
/** One bullet from the muzzle at `angle`; false if the pool is empty. */
function fireBullet(s: Ship, angle: number, t: Tunables, inheritVelocity: boolean): boolean {
  const b = s.bullets.find((q) => q.free);
  if (!b) return false;
  const cx = s.x + 15, cy = s.y + 16;
  const sn = sinDeg(angle), cs = cosDeg(angle);
  b.x = cx + Math.trunc(t.muzzleDistance * sn);
  b.y = cy + Math.trunc(t.muzzleDistance * -cs);
  b.px = b.x; b.py = b.y;
  b.dx = t.bulletSpeed * sn + (inheritVelocity ? s.vx / t.bulletInheritDiv : 0);
  b.dy = t.bulletSpeed * -cs + (inheritVelocity ? s.vy / t.bulletInheritDiv : 0);
  b.free = false;
  return true;
}

function initShot(s: Ship, t: Tunables): void {
  if (!(s.fire && s.fireDelay)) return;
  fireBullet(s, s.angle, t, true);
  if (s.option === PU.TRIPLE_SHOT) {
    fireBullet(s, s.angle - t.tripleSpreadDeg, t, true);
    fireBullet(s, s.angle + t.tripleSpreadDeg, t, true);
  }
  // B10 (ruled: fix): the back shot is the exact mirror of the centre bullet about the muzzle pivot,
  // fires even when the triple shot ran out of bullets, and (tunable) inherits ship velocity.
  if (s.option === PU.BACK_SHOT) fireBullet(s, s.angle + 180, t, t.backShotInherit);
}

function pointHitsWall(l: LevelData, x: number, y: number): boolean {
  if (x < 0 || x + 1 >= l.width || y - 1 < 0 || y >= l.height) return true;
  for (let j = y - 1; j <= y; j++) if (isSolid(l, x, j) || isSolid(l, x + 1, j)) return true;
  return false;
}

/** B4/B5 (ruled): wrapping only on maps flagged wrapx, applied identically to ships, bullets, debris. */
function wrapPoint(o: { x: number; px: number }, l: LevelData): void {
  if (!l.edge.wrapx) return;
  if (o.x < l.edge.leftx) { o.x = l.edge.rightx; o.px = l.edge.rightx; }
  else if (o.x > l.edge.rightx) { o.x = l.edge.leftx; o.px = l.edge.leftx; }
}
const wrapShip = (s: Ship, l: LevelData) => wrapPoint(s, l);

/** Level 1's warp zone (warp_zone() in the original): ships entering a box reappear at the other end. */
function warpShip(s: Ship, l: LevelData): void {
  for (const wp of l.warps) {
    const f = wp.from;
    if ((f.xmin === undefined || s.x >= f.xmin) && (f.xmax === undefined || s.x <= f.xmax) &&
        (f.ymin === undefined || s.y >= f.ymin) && (f.ymax === undefined || s.y <= f.ymax)) {
      s.x = wp.to.x; s.px = wp.to.x; s.y = wp.to.y; s.py = wp.to.y;
      return; // one warp per tick (the original's second box starts below its first exit)
    }
  }
}

function plotShots(s: Ship, w: World): void {
  for (const b of s.bullets) {
    if (b.free) continue;
    if (pointHitsWall(w.level, b.x, b.y)) { b.free = true; continue; }
    b.px += b.dx; b.py += b.dy;
    b.x = Math.trunc(b.px); b.y = Math.trunc(b.py);
    wrapPoint(b, w.level);
  }
}

// ---- player_view.cpp draw_explosion (state part only) -----------------------
function explosionStep(s: Ship, w: World): void {
  if (!s.explode || s.out) return;
  const t = w.tunables;
  if (s.explodeTick < t.respawnTicks) { s.explodeTick++; return; }
  const idx = w.ships.indexOf(s);
  if (t.timeLimitTicks === 0) {
    s.lives -= 1; // life is lost when the explosion finishes (as the original); a timed game has no lives
    if (s.lives < 0) { s.out = true; return; }
  }
  const { lives, bullets, debris } = s;
  spawnShip(s, w.level.platforms[t.smartRespawn ? bestBase(w, idx) : w.spawns[idx]], t);
  s.lives = lives; s.bullets = bullets; s.debris = debris;
}

// ---- player_view.cpp init_debris / plot_debris ------------------------------
function debrisStep(s: Ship, w: World): void {
  const t = w.tunables;
  if (!s.explode) { for (const d of s.debris) d.active = false; return; }
  if (s.explodeTick === 1) {
    let angle = 22;
    for (const d of s.debris) {
      d.angle = angle;
      d.x = s.x + 15 + Math.trunc(20 * sinDeg(angle));
      d.y = s.y + 16 + Math.trunc(20 * -cosDeg(angle));
      d.px = d.x; d.py = d.y;
      d.ax = d.ay = d.vx = d.vy = 0;
      d.impulsion = t.debrisImpulse;
      d.active = true;
      angle += 45;
    }
  }
  if (s.explodeTick <= 1 || s.out) return;
  for (const d of s.debris) {
    if (d.active && pointHitsWall(w.level, d.x, d.y)) d.active = false;
  }
  for (const d of s.debris) {
    if (!d.active) continue;
    d.ax = d.impulsion * sinDeg(d.angle);
    d.ay = t.gravity + d.impulsion * -cosDeg(d.angle);
    d.vx += t.accelCoeffX * d.ax;
    d.vy += t.accelCoeffY * d.ay;
    d.vx *= t.xFriction;
    d.vy *= t.yFriction;
    d.vx += s.vx / t.debrisInheritDivX;
    d.vy += s.vy / t.debrisInheritDivY;
    d.px += t.velCoeffX * d.vx;
    d.py += t.velCoeffY * d.vy;
    d.x = Math.trunc(d.px); d.y = Math.trunc(d.py);
    d.impulsion = 0;
    wrapPoint(d, w.level);
  }
  s.vx = 0; s.vy = 0; // as the original: the dead ship's velocity is handed to the debris once
}
