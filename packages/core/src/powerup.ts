import { isSolid } from "./level";
import type { Ship, World } from "./sim";
import type { Tunables } from "./tunables";

// Powerups (option.cpp). A dying ship may drop one; the first live ship to touch it holds it for a while.
// Fixed 40 Hz: every time in the original's seconds is a whole number of ticks here.
// Determinism: the type is picked with the world's seeded PRNG, never Math.random.

export const PU = { NONE: 0, MAX_FUEL: 1, SLOW_SHIELD: 2, BACK_SHOT: 3, TRIPLE_SHOT: 4, THRUST: 5 } as const;
export const PU_COUNT = 5;
export const PU_SIZE = 13; // sprite size; also the "is there room" test box

export interface Powerup { active: boolean; x: number; y: number; type: number; tick: number }
export const createPowerup = (): Powerup => ({ active: false, x: 0, y: 0, type: 0, tick: 0 });

/** mulberry32: tiny seeded PRNG; state lives in World.rng. Returns [0,1). */
export function nextRandom(w: World): number {
  w.rng = (w.rng + 0x6d2b79f5) | 0;
  let t = w.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

const enabledTypes = (t: Tunables): number[] => {
  if (!t.powerupsEnabled) return [];
  const on = [t.powerupMaxFuel, t.powerupSlowShield, t.powerupBackShot, t.powerupTripleShot, t.powerupThrust];
  return on.flatMap((e, i) => (e ? [i + 1] : []));
};

/** B9 (ruled: fix): out-of-bounds counts as blocked instead of reading outside the bitmap. */
function roomFor(w: World, x: number, y: number): boolean {
  const l = w.level;
  for (let j = 0; j < PU_SIZE; j++) {
    for (let i = 0; i < PU_SIZE; i++) {
      const px = x + i, py = y + j;
      if (px < 0 || py < 0 || px >= l.width || py >= l.height || isSolid(l, px, py)) return false;
    }
  }
  return true;
}

/** Effects come from the held type every tick, so nothing can go stale when a powerup is replaced. */
export function applyOptionEffects(s: Ship, t: Tunables): void {
  s.thrustMax = s.option === PU.THRUST ? t.powerupThrustMax : t.thrustMax;
  s.shieldDownPerTick = s.option === PU.SLOW_SHIELD ? t.powerupShieldDown : t.shieldDownPerTick;
}

/** gestion_option: lifetime, drop on death, pickup, expiry of the held powerup. */
export function powerupStep(w: World): void {
  const t = w.tunables, p = w.powerup, ships = w.ships;

  // option_time: an uncollected powerup disappears after powerupLiveTicks
  if (p.active) {
    if (p.tick > t.powerupLiveTicks) { p.active = false; p.tick = 0; } else p.tick++;
  }

  // init_option: when a ship has been exploding long enough, drop one (only if none is on the map)
  const types = enabledTypes(t);
  for (const s of ships) {
    if (!p.active && !s.powerupDropped && s.explodeTick >= t.powerupAppearTicks && types.length) {
      const type = types[Math.floor(nextRandom(w) * types.length)];
      const x = s.x + 15 - Math.trunc(PU_SIZE / 2), y = s.y + 15 - Math.trunc(PU_SIZE / 2);
      if (roomFor(w, x, y)) { p.active = true; p.x = x; p.y = y; p.type = type; p.tick = 0; }
      // blocked: no powerup this time (the original also dropped it, but left stale x/y/type behind)
    }
    s.powerupDropped = s.explodeTick >= t.powerupAppearTicks; // at most one drop per death
  }

  // gestion_player_options
  for (const s of ships) {
    if (s.option !== PU.NONE) {
      if (s.optionTicks <= 0) s.option = PU.NONE; else s.optionTicks--;
    }
    if (!s.explode && p.active &&
        Math.abs(s.x + 16 - (p.x + 6)) <= 19 && Math.abs(s.y + 16 - (p.y + 6)) <= 20) {
      if (p.type === PU.MAX_FUEL) s.fuel = t.maxFuel; // instant: nothing to hold, so no icon or countdown, and a held powerup is kept
      else { s.option = p.type; s.optionTicks = t.powerupHeldTicks; }
      p.active = false; p.tick = 0;
    }
  }
}
