import { describe, expect, it } from "vitest";
import { explodeShip, step } from "../src";
import { loadWorld } from "./helpers";

const run = (w: ReturnType<typeof loadWorld>, n: number) => { for (let i = 0; i < n; i++) step(w, new Array(w.ships.length).fill(0)); };
const after = (w: ReturnType<typeof loadWorld>) => w.tunables.respawnTicks + 5;

describe("match modes (as the original)", () => {
  it("lives = 0 means a single life: the first death puts the ship out", () => {
    const w = loadWorld(2);
    w.ships[1].lives = 0; explodeShip(w.ships[1]);
    run(w, after(w));
    expect(w.ships[1].out).toBe(true);
    expect(w.over).toBe(true);
    expect(w.winner).toBe(0);
  });

  it("with extra lives a death respawns the ship and the match goes on", () => {
    const w = loadWorld(2);
    w.ships[1].lives = 1; explodeShip(w.ships[1]);
    run(w, after(w));
    expect(w.ships[1].out).toBe(false);
    expect(w.ships[1].lives).toBe(0);
    expect(w.over).toBe(false);
  });

  it("3 players: the match ends only when all but one are out", () => {
    const w = loadWorld(3);
    w.ships[2].lives = 0; explodeShip(w.ships[2]);
    run(w, after(w));
    expect(w.over).toBe(false); // two still alive
    w.ships[1].lives = 0; explodeShip(w.ships[1]);
    run(w, after(w));
    expect(w.over).toBe(true);
    expect(w.winner).toBe(0);
  });

  it("4 players: everyone out together is a draw", () => {
    const w = loadWorld(4);
    for (const s of w.ships) { s.lives = 0; explodeShip(s); }
    run(w, after(w));
    expect(w.over).toBe(true);
    expect(w.winner).toBe(-1);
  });

  it("a finished match stays finished and the tick counter keeps going", () => {
    const w = loadWorld(2);
    w.ships[1].lives = 0; explodeShip(w.ships[1]);
    run(w, after(w));
    const t0 = w.overTick;
    run(w, 10);
    expect(w.over).toBe(true);
    expect(w.overTick).toBe(t0 + 10);
  });

  it("wall collision on: hitting rock sideways kills; off: it only bounces", () => {
    const hit = (wall: boolean) => {
      const w = loadWorld(2); w.tunables.wallCollision = wall;
      const s = w.ships[0];
      s.landed = false; s.angle = s.anglePrecise = 90; s.vx = 0; s.vy = 4; s.y = s.py = s.y - 3;
      run(w, 20);
      return s.explode || s.lives < w.tunables.startLives;
    };
    expect(hit(true)).toBe(true);
    expect(hit(false)).toBe(false);
  });
});
