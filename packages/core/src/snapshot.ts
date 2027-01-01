import type { Bullet, Debris, Ship, World } from "./sim";

// World state snapshots: everything that changes while a match runs, as a flat array of doubles.
//
//   encodeWorld(w)        -> Float64Array   canonical, lossless (every bit of every double, -0 included)
//   decodeWorld(w, data)  -> restores the state into an existing world built for the same match
//   hashWorld(w)          -> 16 hex chars   for cheap equality checks (replays, cross-platform runs)
//
// Not in a snapshot (it is match configuration and never changes during a match): the level, the ship masks,
// the tunables and the spawn platforms. A snapshot only restores into a world created from the same config.
// Free bullets and inactive debris are not stored: the sim never reads their stale fields, so two worlds that
// differ only there behave identically (the tests check this). Live ones keep their pool slot, because the
// slot order is the order the sim processes them in.

const FORMAT = 2;
const HEADER = 10;

/** every numeric Ship field, in encoding order. A test fails if Ship gains a field that is not listed here. */
export const SHIP_NUMBERS = [
  "px", "py", "x", "y", "vx", "vy", "ax", "ay", "impactX", "impactY", "angle", "anglePrecise", "thrust", "thrustMax",
  "fuel", "shieldForce", "shieldDownPerTick", "explodeTick", "lives", "kills", "deaths", "option", "optionTicks", "wallFlash",
] as const;
/** every boolean Ship field; packed into one number (bit i = SHIP_FLAGS[i]) */
export const SHIP_FLAGS = ["shield", "landed", "rebound", "refueling", "fire", "fireDelay", "explode", "powerupDropped", "out", "wallTouch"] as const;
const BULLET = ["x", "y", "px", "py", "dx", "dy"] as const;
const DEBRIS = ["x", "y", "px", "py", "vx", "vy", "ax", "ay", "impulsion", "angle"] as const;

export function encodeWorld(w: World): Float64Array {
  const out: number[] = [
    FORMAT, w.ships.length, w.tick, w.over ? 1 : 0, w.winner, w.overTick, w.rng,
    w.powerup.active ? 1 : 0, w.powerup.x, w.powerup.y,
  ];
  out.push(w.powerup.type, w.powerup.tick);
  for (const s of w.ships) {
    for (const k of SHIP_NUMBERS) out.push(s[k]);
    let flags = 0;
    SHIP_FLAGS.forEach((k, i) => { if (s[k]) flags |= 1 << i; });
    out.push(flags);
    const bullets = s.bullets.map((b, i) => [i, b] as const).filter(([, b]) => !b.free);
    out.push(bullets.length);
    for (const [i, b] of bullets) { out.push(i); for (const k of BULLET) out.push(b[k]); }
    const debris = s.debris.map((d, i) => [i, d] as const).filter(([, d]) => d.active);
    out.push(debris.length);
    for (const [i, d] of debris) { out.push(i); for (const k of DEBRIS) out.push(d[k]); }
  }
  return Float64Array.from(out);
}

/** Restore a snapshot into `w` (built from the same match config). Throws on a snapshot that does not fit. */
export function decodeWorld(w: World, data: ArrayLike<number>): void {
  let p = 0;
  const next = () => {
    if (p >= data.length) throw new Error("snapshot is truncated");
    return data[p++];
  };
  if (next() !== FORMAT) throw new Error("unknown snapshot format");
  if (next() !== w.ships.length) throw new Error("snapshot is for a different number of ships");
  w.tick = next(); w.over = next() === 1; w.winner = next(); w.overTick = next(); w.rng = next();
  w.powerup.active = next() === 1; w.powerup.x = next(); w.powerup.y = next();
  w.powerup.type = next(); w.powerup.tick = next();
  for (const s of w.ships) {
    for (const k of SHIP_NUMBERS) s[k] = next();
    const flags = next();
    SHIP_FLAGS.forEach((k, i) => { s[k] = (flags & (1 << i)) !== 0; });
    for (const b of s.bullets) b.free = true;
    for (let n = next(); n > 0; n--) {
      const b: Bullet = s.bullets[next()];
      if (!b) throw new Error("snapshot has a bullet outside the pool");
      for (const k of BULLET) b[k] = next();
      b.free = false;
    }
    for (const d of s.debris) d.active = false;
    for (let n = next(); n > 0; n--) {
      const d: Debris = s.debris[next()];
      if (!d) throw new Error("snapshot has debris outside the pool");
      for (const k of DEBRIS) d[k] = next();
      d.active = true;
    }
  }
  if (p !== data.length) throw new Error("snapshot has trailing data");
}

/** 64-bit FNV-style hash of a snapshot, as 16 hex chars. Identical on every platform (explicit little-endian bits). */
export function hashSnapshot(data: ArrayLike<number>): string {
  const dv = new DataView(new ArrayBuffer(8));
  let h1 = 0x811c9dc5, h2 = 0x9747b28c;
  for (let i = 0; i < data.length; i++) {
    dv.setFloat64(0, data[i], true);
    for (let j = 0; j < 8; j += 4) {
      const v = dv.getUint32(j, true);
      h1 = Math.imul(h1 ^ v, 0x01000193); h1 ^= h1 >>> 15;
      h2 = Math.imul(h2 ^ v, 0x85ebca6b) ^ (h1 >>> 3); h2 ^= h2 >>> 13;
    }
  }
  return (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
}
export const hashWorld = (w: World): string => hashSnapshot(encodeWorld(w));

/** For tests: which Ship keys the snapshot does not know about. */
export const unknownShipKeys = (s: Ship): string[] =>
  Object.keys(s).filter((k) => !(SHIP_NUMBERS as readonly string[]).includes(k) && !(SHIP_FLAGS as readonly string[]).includes(k) && k !== "bullets" && k !== "debris");
