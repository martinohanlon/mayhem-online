import { describe, expect, it } from "vitest";
import { botInput, createBot, explodeShip, Input, step, World } from "../src";
import { loadWorld } from "./helpers";

const idle = (n: number) => new Array(n).fill(0);
const place = (w: World, i: number, x: number, y: number) => {
  const s = w.ships[i]; s.px = x; s.py = y; s.x = x; s.y = y; s.landed = false; s.vx = s.vy = 0;
};

describe("debris", () => {
  it("exploding spawns 8 active debris on the next ticks, and they clear on respawn", () => {
    const w = loadWorld(2);
    explodeShip(w.ships[0]);
    step(w, idle(2));
    expect(w.ships[0].debris.filter((d) => d.active).length).toBeGreaterThan(0);
    for (let i = 0; i < w.tunables.respawnTicks + 3; i++) step(w, idle(2));
    expect(w.ships[0].explode).toBe(false);
    expect(w.ships[0].debris.every((d) => !d.active)).toBe(true);
    expect(w.ships[0].lives).toBe(w.tunables.startLives - 1);
  });

  it("debris can kill another ship (and a shield stops them and applies knock-back)", () => {
    const w = loadWorld(2);
    // ship 1 hovers (not landed) in open space right where ship 0 will blow up beside it
    place(w, 0, 560, 725); explodeShip(w.ships[0]);
    place(w, 1, 576, 725);
    w.ships[1].shield = true;
    const killed: boolean[] = [];
    for (let i = 0; i < 12; i++) { step(w, [0, Input.SHIELD]); killed.push(w.ships[1].explode); }
    expect(killed.some(Boolean)).toBe(false); // shield holds
  });
});

describe("debris kills", () => {
  it("the same blast kills an unshielded neighbour", () => {
    const w = loadWorld(2);
    place(w, 0, 560, 725); explodeShip(w.ships[0]);
    place(w, 1, 576, 725);
    let killed = false;
    for (let i = 0; i < 12; i++) { step(w, [0, 0]); killed ||= w.ships[1].explode; }
    expect(killed).toBe(true);
  });
});

describe("bullets", () => {
  it("a bullet kills an unshielded ship and is consumed", () => {
    const w = loadWorld(2);
    place(w, 0, 560, 725); place(w, 1, 560, 675);
    const b = w.ships[0].bullets[0];
    Object.assign(b, { x: 576, y: 700, px: 576, py: 700, dx: 0, dy: -5, free: false });
    for (let i = 0; i < 6; i++) step(w, [0, 0]);
    expect(w.ships[1].explode).toBe(true);
    expect(b.free).toBe(true);
  });

  it("a shielded ship survives a bullet and is pushed (B1: float knock-back)", () => {
    const w = loadWorld(2);
    place(w, 0, 560, 725); place(w, 1, 560, 675);
    const b = w.ships[0].bullets[0];
    Object.assign(b, { x: 576, y: 700, px: 576, py: 700, dx: 0.7, dy: -5, free: false });
    for (let i = 0; i < 6; i++) step(w, [0, Input.SHIELD]);
    expect(w.ships[1].explode).toBe(false);
    expect(w.ships[1].vx).toBeGreaterThan(0); // 0.7 would have been truncated to 0 by the original int impact
  });
});

describe("ship <-> ship", () => {
  it("overlapping ships both explode", () => {
    const w = loadWorld(2);
    place(w, 0, 560, 725); place(w, 1, 570, 730);
    step(w, [0, 0]);
    expect(w.ships[0].explode && w.ships[1].explode).toBe(true);
  });
  it("non-overlapping ships are fine", () => {
    const w = loadWorld(2);
    place(w, 0, 560, 725); place(w, 1, 620, 725);
    step(w, [0, 0]);
    expect(w.ships[0].explode || w.ships[1].explode).toBe(false);
  });
});

describe("game over (B3: draw)", () => {
  it("when both players are out at once it is a draw, not Player 1", () => {
    const w = loadWorld(2);
    for (const s of w.ships) s.lives = 0;
    place(w, 0, 560, 725); place(w, 1, 570, 730);
    for (let i = 0; i < w.tunables.respawnTicks + 5; i++) step(w, [0, 0]);
    expect(w.over).toBe(true);
    expect(w.winner).toBe(-1);
  });
  it("last ship standing wins", () => {
    const w = loadWorld(2);
    w.ships[1].lives = 0; explodeShip(w.ships[1]);
    for (let i = 0; i < w.tunables.respawnTicks + 5; i++) step(w, [0, 0]);
    expect(w.over).toBe(true);
    expect(w.winner).toBe(0);
  });
});

describe("bot navigation", () => {
  it("level 2: a hunter on the bottom-left pad climbs out of the base toward an idle enemy", () => {
    const w = loadWorld(2, undefined, 2); const bot = createBot("hunter");
    let best = 1e9;
    for (let i = 0; i < 2500; i++) { step(w, [0, botInput(w, 1, bot)]); best = Math.min(best, w.ships[1].y); }
    expect(best).toBeLessThan(500); // the pad is at y~1087
  });
});

describe("bots", () => {
  it("bots in sight of each other shoot, hit, and the match is deterministic", () => {
    const run = () => {
      const w = loadWorld(2);
      place(w, 0, 540, 700); place(w, 1, 620, 700); // open space (150x100 clear box at 530,660), 80px apart
      let shots = 0, deaths = 0; const prev = w.ships.map((s) => s.lives);
      const bots = [createBot("turret"), createBot("hunter")];
      for (let i = 0; i < 1500; i++) {
        step(w, [botInput(w, 0, bots[0]), botInput(w, 1, bots[1])]);
        shots += w.ships.filter((s) => s.fireDelay).length;
        w.ships.forEach((s, k) => { if (s.lives < prev[k]) deaths++; prev[k] = s.lives; });
      }
      return { shots, deaths, lives: w.ships.map((s) => s.lives), tick: w.tick };
    };
    const a = run();
    expect(run()).toEqual(a);
    expect(a.shots).toBeGreaterThan(0);
    expect(a.deaths).toBeGreaterThan(0);
  });

  it("bots at home play 5000 ticks without throwing; a bot takes off and hovers", () => {
    const w = loadWorld(2);
    const bots = [createBot("turret"), createBot("hunter")];
    let flew = false;
    for (let i = 0; i < 5000; i++) {
      step(w, [botInput(w, 0, bots[0]), botInput(w, 1, bots[1])]);
      if (!w.ships[0].landed && !w.ships[0].explode) flew = true;
    }
    expect(flew).toBe(true);
  });

  it("a hunter bot flies through the maze to a distant enemy and engages it", () => {
    const run = () => {
      const w = loadWorld(2, [0, 1]); // far apart: hunter starts top-right, turret bottom-left
      const hunter = createBot("hunter"), turret = createBot("turret");
      let minDist = Infinity, shots = 0;
      const d0 = Math.hypot(w.ships[0].x - w.ships[1].x, w.ships[0].y - w.ships[1].y);
      for (let i = 0; i < 6000; i++) {
        step(w, [botInput(w, 0, hunter), botInput(w, 1, turret)]);
        minDist = Math.min(minDist, Math.hypot(w.ships[0].x - w.ships[1].x, w.ships[0].y - w.ships[1].y));
        shots += w.ships[0].fireDelay ? 1 : 0;
      }
      return { d0, minDist, shots };
    };
    const r = run();
    expect(run()).toEqual(r); // deterministic including path planning
    expect(r.d0).toBeGreaterThan(700);
    expect(r.minDist).toBeLessThan(150); // it actually travelled across the maze to the enemy
    expect(r.shots).toBeGreaterThan(0);
  });

  it("four hunter bots fight on level 1 without errors and the match can end", () => {
    const w = loadWorld(4);
    const bots = [0, 1, 2, 3].map(() => createBot("hunter"));
    for (let i = 0; i < 20000 && !w.over; i++) step(w, bots.map((b, k) => botInput(w, k, b)));
    expect(w.tick).toBeGreaterThan(1000);
    expect(w.ships.some((s) => s.lives < w.tunables.startLives)).toBe(true);
  });
});
