import { describe, expect, it } from "vitest";
import { Input, createTunables, overlapsWall, step } from "../src";
import { loadWorld } from "./helpers";

// ADR 0020: in bounce mode (wallCollision off) no part of a ship is ever inside a wall.

/** A blank level with a solid block: the wall face at x = 400 (rock on its right) and a floor at y = 700. */
function boxWorld() {
  const w = loadWorld(1);
  const lvl = w.level;
  lvl.solid.fill(0);
  lvl.platforms = [];
  for (let y = 0; y < lvl.height; y++) for (let x = 0; x < lvl.width; x++) if (x >= 400 || y >= 700) lvl.solid[y * lvl.width + x] = 1;
  w.tunables.wallCollision = false;
  const s = w.ships[0];
  s.landed = false; s.vx = s.vy = 0; s.fuel = w.tunables.maxFuel;
  return { w, s };
}
const place = (s: { x: number; y: number; px: number; py: number }, x: number, y: number) => { s.x = s.px = x; s.y = s.py = y; };
const inWall = (w: ReturnType<typeof loadWorld>) => overlapsWall(w, 0, w.ships[0].x, w.ships[0].y, w.ships[0].angle);

describe("bounce mode: walls", () => {
  it("bounces off a wall and is never inside it", () => {
    const { w, s } = boxWorld();
    place(s, 300, 300); s.vx = 6;
    let bounced = false;
    for (let i = 0; i < 120; i++) {
      step(w, [0]);
      expect(inWall(w)).toBe(false);
      if (s.vx < 0) bounced = true;
    }
    expect(bounced).toBe(true);
    expect(s.explode).toBe(false);
  });

  it("a ship falling beside a wall slides down it", () => {
    const { w, s } = boxWorld();
    place(s, 369, 100); s.vx = 0.5; // pressed against the wall (ship is 31 px wide: x 369..399)
    const x0 = s.x, y0 = s.y;
    for (let i = 0; i < 60; i++) { step(w, [0]); expect(inWall(w)).toBe(false); }
    expect(s.y - y0).toBeGreaterThan(30);
    expect(s.x).toBeGreaterThanOrEqual(x0 - 15);
    expect(s.explode).toBe(false);
  });

  it("turning while against a wall never turns the ship into it", () => {
    const { w, s } = boxWorld();
    place(s, 369, 300);
    for (let i = 0; i < 200; i++) {
      step(w, [Input.RIGHT | (i % 3 === 0 ? Input.THRUST : 0)]);
      s.fuel = w.tunables.maxFuel;
      expect(inWall(w)).toBe(false);
    }
    for (let i = 0; i < 200; i++) {
      step(w, [Input.LEFT | Input.THRUST]);
      s.fuel = w.tunables.maxFuel;
      expect(inWall(w)).toBe(false);
    }
  });

  it("a ship put inside a wall is moved out, not left stuck", () => {
    const { w, s } = boxWorld();
    place(s, 374, 300); // a few px of the ship inside the rock
    step(w, [0]);
    expect(inWall(w)).toBe(false);
  });

  it("with fuel the ship rests on the floor; with none it crashes", () => {
    for (const fuel of [100, 0]) {
      const { w, s } = boxWorld();
      place(s, 200, 660); s.fuel = fuel;
      for (let i = 0; i < 80; i++) { s.fuel = fuel; step(w, [0]); if (s.explode) break; }
      expect(s.explode).toBe(fuel === 0);
    }
  });

  it("a ship can still take off from a pad and land back on it", () => {
    const w = loadWorld(1);
    w.tunables.wallCollision = false;
    const s = w.ships[0];
    for (let i = 0; i < 25; i++) step(w, [Input.THRUST]);
    expect(s.landed).toBe(false);
    let landed = false;
    for (let i = 0; i < 400 && !landed; i++) { step(w, [0]); landed = s.landed; }
    expect(landed).toBe(true);
    expect(s.explode).toBe(false);
  });

  it("a wall hit costs shield at once, the harder the more, and flashes", () => {
    const loss = (speed: number) => {
      const { w, s } = boxWorld();
      place(s, 380, 300); s.vx = speed; // 19 px from the wall face at x = 400
      for (let i = 0; i < 20 && s.wallFlash === 0; i++) step(w, [0]);
      return { lost: w.tunables.maxShield - s.shieldForce, flash: s.wallFlash };
    };
    const soft = loss(1), hard = loss(4);
    expect(hard.lost).toBeGreaterThan(soft.lost);
    expect(hard.flash).toBeGreaterThan(0);
    expect(loss(0.3).flash).toBe(0); // a brush does not flash
  });

  it("touching a wall drains shield at the normal rate, and an empty shield explodes the ship", () => {
    const { w, s } = boxWorld();
    place(s, 369, 300); s.vx = 0.1;
    let touched = 0, died = -1;
    for (let i = 0; i < 400; i++) {
      s.vx = 0.4; // held against the wall (as a ship thrusting into it)
      step(w, [0]);
      if (s.wallTouch) touched++;
      if (s.explode) { died = i; break; }
    }
    expect(touched).toBeGreaterThan(10);
    expect(died).toBeGreaterThan(0);
    expect(s.shieldForce).toBe(0);
  });

  it("with wallShield off a hit costs nothing", () => {
    const { w, s } = boxWorld();
    w.tunables.wallShield = false;
    place(s, 380, 300); s.vx = 4;
    for (let i = 0; i < 30; i++) step(w, [0]);
    expect(s.shieldForce).toBe(w.tunables.maxShield);
    expect(s.explode).toBe(false);
  });

  it("on the real levels, wild flying never puts a ship inside a wall", () => {
    for (const level of [1, 2, 3, 4, 5, 6]) {
      const w = loadWorld(1, undefined, level);
      w.tunables.wallCollision = false;
      const s = w.ships[0];
      let seed = 12345 + level;
      const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
      let held = 0;
      for (let i = 0; i < 4000; i++) {
        if (i % 7 === 0) held = (rnd() < 0.55 ? Input.THRUST : 0) | (rnd() < 0.35 ? Input.LEFT : rnd() < 0.5 ? Input.RIGHT : 0);
        s.fuel = w.tunables.maxFuel;
        step(w, [held]);
        if (s.explode) break;
        if (!s.landed) expect(overlapsWall(w, 0, s.x, s.y, s.angle), `level ${level} tick ${i}`).toBe(false);
      }
    }
  });
});
