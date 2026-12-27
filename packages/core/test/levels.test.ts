import { describe, expect, it } from "vitest";
import { Input, botInput, createBot, step } from "../src";
import { loadWorld } from "./helpers";

const idle = (n: number) => new Array(n).fill(0);

describe("levels 1-6", () => {
  for (let n = 1; n <= 6; n++) {
    it(`level ${n}: every platform is a safe spawn (ship rests on it, no crash, refuels)`, () => {
      const probe = loadWorld(1, undefined, n);
      const count = probe.level.platforms.length;
      expect(count).toBeGreaterThanOrEqual(4);
      for (let p = 0; p < count; p++) {
        const w = loadWorld(1, [p], n);
        w.ships[0].fuel = 100;
        for (let i = 0; i < 60; i++) step(w, idle(1));
        expect(w.ships[0].explode, `level ${n} platform ${p}`).toBe(false);
        expect(w.ships[0].landed).toBe(true);
        expect(w.ships[0].fuel).toBeGreaterThan(100);
      }
    });

    it(`level ${n}: a ship can lift off and fall back without the sim throwing`, () => {
      const w = loadWorld(2, [0, 1], n);
      for (let i = 0; i < 300; i++) step(w, [i < 40 ? Input.THRUST : 0, 0]);
      expect(w.level.id).toBe(`level${n}`);
    });
  }

  it("only levels 4, 5 and 6 wrap horizontally", () => {
    for (let n = 1; n <= 6; n++) expect(loadWorld(1, undefined, n).level.edge.wrapx).toBe(n >= 4);
  });

  it("wrapping levels: a ship that leaves the left edge reappears on the right, and vice versa", () => {
    const w = loadWorld(1, undefined, 5);
    const s = w.ships[0];
    s.x = s.px = -3; s.y = s.py = 600; s.landed = false; s.vx = s.vy = 0;
    step(w, idle(1));
    expect(s.x).toBe(w.level.edge.rightx);
    s.x = s.px = 795; s.landed = false;
    step(w, idle(1));
    expect(s.x).toBe(w.level.edge.leftx);
  });

  it("non-wrapping levels: no wrap", () => {
    const w = loadWorld(1, undefined, 2);
    const s = w.ships[0];
    s.x = s.px = -3; s.y = s.py = 600; s.landed = false;
    step(w, idle(1));
    expect(s.x).toBeLessThan(0);
  });
});

describe("level 1 warp zone", () => {
  it("entering the top gap sends the ship to the bottom, keeping its velocity", () => {
    const w = loadWorld(1);
    const s = w.ships[0];
    s.x = s.px = 179; s.y = s.py = 150; s.landed = false; s.vx = 0.5; s.vy = -2;
    step(w, idle(1));
    expect([s.x, s.y]).toEqual([344, 1052]);
    expect(s.vy).toBeLessThan(0); // still moving the way it was
  });

  it("entering the bottom gap sends it back to the top (and does not bounce back)", () => {
    const w = loadWorld(1);
    const s = w.ships[0];
    s.x = s.px = 344; s.y = s.py = 1060; s.landed = false; s.vx = 0; s.vy = 1;
    step(w, idle(1));
    expect([s.x, s.y]).toEqual([179, 165]);
    step(w, idle(1));
    expect(s.y).toBeGreaterThan(160); // the exit is outside the entry box
  });

  it("other levels have no warps", () => {
    for (let n = 2; n <= 6; n++) expect(loadWorld(1, undefined, n).level.warps.length).toBe(0);
  });
});

describe("bots on every level", () => {
  for (let n = 1; n <= 6; n++) {
    it(`level ${n}: two hunters play 1500 ticks without throwing`, () => {
      const w = loadWorld(2, [0, 1], n);
      const bots = [createBot("hunter"), createBot("hunter")];
      for (let i = 0; i < 1500; i++) step(w, [botInput(w, 0, bots[0]), botInput(w, 1, bots[1])]);
      expect(w.tick).toBe(1500);
    });
  }
});
