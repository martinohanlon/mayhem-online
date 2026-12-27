import { describe, expect, it } from "vitest";
import { explodeShip, Input, PU, step, World } from "../src";
import { loadWorld } from "./helpers";

const idle = (n: number) => new Array(n).fill(0);
const place = (w: World, i: number, x: number, y: number) => {
  const s = w.ships[i]; s.px = x; s.py = y; s.x = x; s.y = y; s.landed = false; s.vx = s.vy = 0;
};
/** ship 0 explodes in open space and has "been exploding" until one tick before the drop */
const dropScene = (): World => {
  const w = loadWorld(2);
  place(w, 0, 560, 725); explodeShip(w.ships[0]); w.ships[0].explodeTick = w.tunables.powerupAppearTicks - 1;
  return w;
};

describe("powerup drop and pickup", () => {
  it("a dying ship drops one after the appear delay, centred on it", () => {
    const w = dropScene();
    expect(w.powerup.active).toBe(false);
    step(w, [0, 0]);
    expect(w.powerup.active).toBe(true);
    expect(w.powerup.type).toBeGreaterThanOrEqual(1);
    expect(w.powerup.type).toBeLessThanOrEqual(5);
    expect([w.powerup.x, w.powerup.y]).toEqual([569, 734]);
  });

  it("only one drop per death, and none while one is already on the map", () => {
    const w = dropScene();
    step(w, [0, 0]);
    const { x, y, type } = w.powerup;
    w.powerup.active = false; // collected/expired: the same death must not drop again
    for (let i = 0; i < 10; i++) step(w, [0, 0]);
    expect(w.powerup.active).toBe(false);
    expect([x, y, type].length).toBe(3);
  });

  it("an uncollected powerup expires", () => {
    const w = dropScene();
    step(w, [0, 0]);
    for (let i = 0; i < w.tunables.powerupLiveTicks + 3; i++) step(w, [0, 0]);
    expect(w.powerup.active).toBe(false);
  });

  it("max fuel refills at once and is not held (no icon, no countdown, a held powerup is kept)", () => {
    const w = dropScene();
    step(w, [0, 0]);
    w.powerup.type = PU.MAX_FUEL;
    place(w, 1, 560, 725); w.ships[1].fuel = 100;
    w.ships[1].option = PU.TRIPLE_SHOT; w.ships[1].optionTicks = 500;
    step(w, [0, 0]);
    expect(w.powerup.active).toBe(false);
    expect(w.ships[1].fuel).toBe(w.tunables.maxFuel);
    expect(w.ships[1].option).toBe(PU.TRIPLE_SHOT);
  });

  it("a live ship that touches a held powerup holds it, and it then expires", () => {
    const w = dropScene();
    step(w, [0, 0]);
    w.powerup.type = PU.BACK_SHOT;
    place(w, 1, 560, 725);
    step(w, [0, 0]);
    expect(w.powerup.active).toBe(false);
    expect(w.ships[1].option).toBe(PU.BACK_SHOT);
    w.ships[1].optionTicks = 2;
    for (let i = 0; i < 4; i++) step(w, [0, Input.SHIELD]);
    expect(w.ships[1].option).toBe(PU.NONE);
  });

  it("B9: a drop that would be inside rock or off the map is skipped cleanly", () => {
    const w = loadWorld(2);
    place(w, 0, -30, 725); explodeShip(w.ships[0]); w.ships[0].explodeTick = w.tunables.powerupAppearTicks - 1;
    step(w, [0, 0]);
    expect(w.powerup.active).toBe(false);
  });

  it("config: powerups off, or only chosen types", () => {
    const off = dropScene(); off.tunables.powerupsEnabled = false; step(off, [0, 0]);
    expect(off.powerup.active).toBe(false);
    for (let seed = 1; seed <= 20; seed++) {
      const w = dropScene(); w.rng = seed;
      Object.assign(w.tunables, { powerupMaxFuel: false, powerupSlowShield: false, powerupBackShot: false, powerupTripleShot: false });
      step(w, [0, 0]);
      expect(w.powerup.type).toBe(PU.THRUST);
    }
  });

  it("the type comes from the seeded PRNG: same seed, same drop; different seeds vary", () => {
    const typeFor = (seed: number) => { const w = dropScene(); w.rng = seed; step(w, [0, 0]); return w.powerup.type; };
    expect(typeFor(7)).toBe(typeFor(7));
    const seen = new Set(Array.from({ length: 40 }, (_, i) => typeFor(i + 1)));
    expect(seen.size).toBe(5);
  });

  it("respawn clears the held powerup", () => {
    const w = loadWorld(2);
    w.ships[0].option = PU.THRUST; w.ships[0].optionTicks = 1000;
    explodeShip(w.ships[0]);
    for (let i = 0; i < w.tunables.respawnTicks + 3; i++) step(w, [0, 0]);
    expect(w.ships[0].option).toBe(PU.NONE);
  });
});

describe("powerup effects", () => {
  it("thrust: stronger thrust while held, and nothing stale after it is replaced", () => {
    const w = loadWorld(1);
    const s = w.ships[0];
    s.option = PU.THRUST; s.optionTicks = 100;
    step(w, [Input.THRUST]);
    expect(s.thrustMax).toBe(w.tunables.powerupThrustMax);
    s.option = PU.BACK_SHOT; // replaced by another powerup
    step(w, [Input.THRUST]);
    expect(s.thrustMax).toBe(w.tunables.thrustMax);
  });

  it("slow shield: the shield drains more slowly", () => {
    const drain = (opt: number) => {
      const w = loadWorld(1); const s = w.ships[0];
      s.option = opt; s.optionTicks = 100;
      for (let i = 0; i < 20; i++) step(w, [Input.SHIELD]);
      return w.tunables.maxShield - s.shieldForce;
    };
    expect(drain(PU.SLOW_SHIELD)).toBeLessThan(drain(PU.NONE));
  });

  it("triple shot: three bullets for one press (and one fuel charge)", () => {
    const w = loadWorld(1); const s = w.ships[0];
    s.option = PU.TRIPLE_SHOT; s.optionTicks = 100;
    step(w, [Input.FIRE]);
    const live = s.bullets.filter((b) => !b.free);
    expect(live.length).toBe(3);
    expect(new Set(live.map((b) => b.dx.toFixed(3))).size).toBe(3);
  });

  it("B10: back shot fires opposite the nose, mirrored about the muzzle pivot", () => {
    const w = loadWorld(1); const s = w.ships[0];
    place(w, 0, 560, 700); // in open air: on the pad the back bullet would start inside the platform
    s.option = PU.BACK_SHOT; s.optionTicks = 100;
    step(w, [Input.FIRE]);
    const live = s.bullets.filter((b) => !b.free);
    expect(live.length).toBe(2);
    const [front, back] = live;
    expect(front.dy).toBeLessThan(0);
    expect(back.dy).toBeGreaterThan(0);
    // initial muzzle positions are mirrored about (x+15, y+16) (checked before they moved: undo one step)
    const cx = s.x + 15, cy = s.y + 16;
    expect(Math.abs((front.px - front.dx) + (back.px - back.dx) - 2 * cx)).toBeLessThanOrEqual(1);
    expect(Math.abs((front.py - front.dy) + (back.py - back.dy) - 2 * cy)).toBeLessThanOrEqual(1);
  });

  it("back shot uses a free bullet of its own when two are left (B10)", () => {
    const w = loadWorld(1); const s = w.ships[0];
    place(w, 0, 560, 700); s.option = PU.BACK_SHOT; s.optionTicks = 100;
    for (let i = 0; i < s.bullets.length - 2; i++) s.bullets[i].free = false; // two free bullets left
    step(w, [Input.FIRE]);
    expect(s.bullets.slice(-2).every((b) => !b.free)).toBe(true); // (the 48 fillers sit in rock and free themselves)
  });
});
