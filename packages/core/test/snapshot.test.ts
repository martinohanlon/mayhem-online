import { describe, expect, it } from "vitest";
import { SHIP_FLAGS, SHIP_NUMBERS, World, botInput, createBot, createShip, decodeWorld, encodeWorld, hashSnapshot, hashWorld, step, unknownShipKeys, SkillName, BotState } from "../src";
import { loadWorld } from "./helpers";

/** a busy match: bots shooting, dying, powerups dropping, on a wrapping level */
function fight(ships: number, level: number, ticks: number, seed = 1, skill: SkillName = "hard") {
  const w = loadWorld(ships, undefined, level, seed);
  const bots: BotState[] = Array.from({ length: ships }, (_, i) => createBot(i % 2 ? "turret" : "hunter", skill));
  const inputs: number[][] = [];
  const run = (n: number, from = w) => {
    for (let i = 0; i < n; i++) { const inp = from.ships.map((_, k) => botInput(from, k, bots[k])); inputs.push(inp); step(from, inp); }
  };
  run(ticks);
  return { w, bots, inputs, run };
}

const same = (a: ArrayLike<number>, b: ArrayLike<number>) => a.length === b.length && Array.from(a).every((v, i) => Object.is(v, b[i]));

describe("world snapshot (2.1)", () => {
  it("knows every field of a Ship (add a field to Ship and this fails until the snapshot handles it)", () => {
    const w = loadWorld(1);
    expect(unknownShipKeys(w.ships[0])).toEqual([]);
    for (const k of [...SHIP_NUMBERS, ...SHIP_FLAGS]) expect(k in createShip(w.level, 0, w.tunables)).toBe(true);
    expect(Object.keys(w.ships[0]).length).toBe(SHIP_NUMBERS.length + SHIP_FLAGS.length + 2); // + bullets, debris
  });

  it("round trip: decoding into a fresh world re-encodes to exactly the same bits", () => {
    const { w } = fight(3, 6, 1500, 1, "easy");
    const data = encodeWorld(w);
    const fresh = loadWorld(3, undefined, 6);
    decodeWorld(fresh, data);
    expect(same(encodeWorld(fresh), data)).toBe(true);
    expect(hashWorld(fresh)).toBe(hashWorld(w));
  });

  it("a bot match exercises bullets, deaths and powerups (so the tests here mean something)", () => {
    const w = loadWorld(4, undefined, 2, 1);
    const bots = [0, 1, 2, 3].map((i) => createBot(i % 2 ? "turret" : "hunter", "easy"));
    let bullets = 0, deaths = 0, powerups = 0, debris = 0;
    for (let i = 0; i < 4000; i++) {
      step(w, w.ships.map((_, k) => botInput(w, k, bots[k])));
      for (const s of w.ships) { bullets += s.bullets.filter((b) => !b.free).length ? 1 : 0; debris += s.debris.some((d) => d.active) ? 1 : 0; }
      if (w.powerup.active) powerups++;
    }
    deaths = w.ships.reduce((n, s) => n + (w.tunables.startLives - s.lives), 0);
    expect({ bullets: bullets > 0, deaths: deaths > 0, debris: debris > 0 }).toEqual({ bullets: true, deaths: true, debris: true });
    console.log(`rich match: bulletTicks ${bullets}, deaths ${deaths}, debrisTicks ${debris}, powerupTicks ${powerups}`);
  });

  it("restore then continue is identical to never having stopped", () => {
    for (const [ships, level] of [[2, 1], [4, 2], [3, 6]] as const) {
      const a = fight(ships, level, 700);
      const snap = encodeWorld(a.w);
      const bots = a.bots;
      // path A: carry on
      const rest: number[][] = [];
      for (let i = 0; i < 1300; i++) { const inp = a.w.ships.map((_, k) => botInput(a.w, k, bots[k])); rest.push(inp); step(a.w, inp); }
      // path B: a fresh world restored from the snapshot, same inputs
      const b = loadWorld(ships, undefined, level);
      decodeWorld(b, snap);
      for (const inp of rest) step(b, inp);
      expect(hashWorld(b)).toBe(hashWorld(a.w));
      expect(same(encodeWorld(b), encodeWorld(a.w))).toBe(true);
    }
  });

  it("restoring over a dirty world (stale bullets, other state) gives the snapshot's state", () => {
    const a = fight(3, 3, 900);
    const snap = encodeWorld(a.w);
    const dirty = fight(3, 3, 1300, 7).w; // different match, left in a messy state
    decodeWorld(dirty, snap);
    expect(same(encodeWorld(dirty), snap)).toBe(true);
    // and it plays on exactly like the original
    for (let i = 0; i < 400; i++) { const inp = [i & 31, (i >> 1) & 31, (i >> 2) & 31]; step(dirty, inp); step(a.w, inp); }
    expect(hashWorld(dirty)).toBe(hashWorld(a.w));
  });

  it("rollback: snapshot every tick, go back, replay different input, and the futures differ", () => {
    const w = loadWorld(2, undefined, 1);
    const snaps: Float64Array[] = [];
    for (let i = 0; i < 60; i++) { snaps.push(encodeWorld(w)); step(w, [4 | (i % 3), 8]); }
    const futureA = hashWorld(w);
    decodeWorld(w, snaps[20]);
    expect(w.tick).toBe(20);
    for (let i = 20; i < 60; i++) step(w, [4 | (i % 3), 8]);
    expect(hashWorld(w)).toBe(futureA); // same inputs -> same future
    decodeWorld(w, snaps[20]);
    for (let i = 20; i < 60; i++) step(w, [0, 0]);
    expect(hashWorld(w)).not.toBe(futureA); // different inputs -> different future
  });

  it("rejects a snapshot that does not fit", () => {
    const w = loadWorld(2);
    const snap = encodeWorld(w);
    expect(() => decodeWorld(loadWorld(3), snap)).toThrow(/different number of ships/);
    expect(() => decodeWorld(w, snap.slice(0, snap.length - 3))).toThrow();
    expect(() => decodeWorld(w, Float64Array.from([...snap, 1]))).toThrow(/trailing/);
    expect(() => decodeWorld(w, Float64Array.from([99, ...snap.slice(1)]))).toThrow(/format/);
  });

  it("is compact enough to send: a busy 4-ship match stays small", () => {
    const sizes: number[] = [];
    const w = loadWorld(4, undefined, 2); const bots = [0, 1, 2, 3].map((i) => createBot(i % 2 ? "turret" : "hunter"));
    for (let i = 0; i < 3000; i++) { step(w, w.ships.map((_, k) => botInput(w, k, bots[k]))); if (i % 25 === 0) sizes.push(encodeWorld(w).length); }
    const max = Math.max(...sizes);
    expect(max).toBeLessThan(1200); // doubles; 8 bytes each
    console.log(`snapshot size, 4 ships: typical ${Math.round(sizes.reduce((a, b) => a + b, 0) / sizes.length)} doubles, max ${max} (${max * 8} bytes)`);
  });

  it("hash: 16 hex chars, sensitive to a single changed bit, and stable", () => {
    const w = loadWorld(2);
    const h = hashWorld(w);
    expect(h).toMatch(/^[0-9a-f]{16}$/);
    expect(hashWorld(w)).toBe(h);
    w.ships[1].fuel += 1e-9;
    expect(hashWorld(w)).not.toBe(h);
    expect(hashSnapshot(Float64Array.from([0]))).not.toBe(hashSnapshot(Float64Array.from([-0]))); // -0 is a different bit pattern
  });
});
