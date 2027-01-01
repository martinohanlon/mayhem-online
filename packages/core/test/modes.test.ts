import { describe, expect, it } from "vitest";
import { Input, createTunables, explodeShip, step, timedWinner } from "../src";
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

  it("a finished match holds still: nobody moves or fires, the clock and overTick keep counting", () => {
    const w = loadWorld(2);
    const a = w.ships[0];
    a.landed = false; a.vx = 2; a.vy = -1;
    w.ships[1].lives = 0; explodeShip(w.ships[1]);
    run(w, after(w));
    expect(w.over).toBe(true);
    const x = a.px, y = a.py, tick = w.tick, over = w.overTick;
    for (let i = 0; i < 30; i++) step(w, [Input.THRUST | Input.FIRE, Input.THRUST]);
    expect(a.px).toBe(x); expect(a.py).toBe(y);
    expect(a.thrust).toBe(0);
    expect(a.bullets.every((b) => b.free)).toBe(true);
    expect(w.tick).toBe(tick + 30); expect(w.overTick).toBe(over + 30);
    expect(w.ships[1].out).toBe(true);
  });

  it("explodeShip counts one death per explosion", () => {
    const w = loadWorld(2);
    explodeShip(w.ships[0]); explodeShip(w.ships[0]);
    expect(w.ships[0].deaths).toBe(1);
    expect(w.ships[0].kills).toBe(0);
  });
});

describe("kills and deaths (3.9)", () => {
  // ship 0 sits on its pad facing up; ship 1 is placed in the line of fire a few px above
  const duel = () => {
    const w = loadWorld(2);
    const a = w.ships[0], b = w.ships[1];
    b.landed = false; b.x = b.px = a.x; b.y = b.py = a.y - 60; b.vx = b.vy = 0;
    return { w, a, b };
  };
  const fire = (w: ReturnType<typeof loadWorld>, n: number) => {
    for (let i = 0; i < n; i++) step(w, [i === 0 ? Input.FIRE : 0, 0]);
  };

  it("a bullet kill gives the shooter a kill and the victim a death", () => {
    const { w, a, b } = duel();
    fire(w, 30);
    expect(b.explode).toBe(true);
    expect(a.kills).toBe(1);
    expect(b.deaths).toBe(1);
    expect(a.deaths).toBe(0);
  });

  it("a shielded ship survives the bullet: no kill, no death", () => {
    const { w, a, b } = duel();
    b.shieldForce = w.tunables.maxShield;
    for (let i = 0; i < 30; i++) { b.shield = true; step(w, [i === 0 ? Input.FIRE : 0, Input.SHIELD]); }
    expect(b.explode).toBe(false);
    expect(a.kills).toBe(0);
    expect(b.deaths).toBe(0);
  });

  it("ramming is a death for both and a kill for nobody", () => {
    const w = loadWorld(2);
    const a = w.ships[0], b = w.ships[1];
    a.landed = b.landed = false; b.x = b.px = a.x; b.y = b.py = a.y;
    step(w, [0, 0]);
    expect(a.explode && b.explode).toBe(true);
    expect([a.kills, b.kills, a.deaths, b.deaths]).toEqual([0, 0, 1, 1]);
  });

  it("a wall crash is a death and no kill", () => {
    const w = loadWorld(2);
    const s = w.ships[0];
    s.landed = false; s.angle = s.anglePrecise = 90; s.vx = 0; s.vy = 4; s.y = s.py = s.y - 3;
    run(w, 20);
    expect(s.deaths).toBeGreaterThanOrEqual(1);
    expect(w.ships[1].kills).toBe(0);
  });

  it("kills and deaths survive a respawn", () => {
    const { w, a, b } = duel();
    b.lives = 5;
    fire(w, 30);
    run(w, after(w));
    expect(b.explode).toBe(false);
    expect(a.kills).toBe(1);
    expect(b.deaths).toBe(1);
  });
});

describe("timed game (3.9)", () => {
  const timed = (ticks: number, ships = 2) => {
    const t = createTunables(); t.timeLimitTicks = ticks;
    return loadWorld(ships, undefined, 1, 1, t);
  };

  it("ends when the clock runs out, not before", () => {
    const w = timed(100);
    run(w, 99);
    expect(w.over).toBe(false);
    run(w, 1);
    expect(w.over).toBe(true);
    expect(w.tick).toBe(100);
  });

  it("deaths never put a ship out: it respawns for ever", () => {
    const w = timed(2000);
    w.ships[1].lives = 0;
    for (let n = 0; n < 4; n++) { explodeShip(w.ships[1]); run(w, after(w)); }
    expect(w.ships[1].out).toBe(false);
    expect(w.ships[1].explode).toBe(false);
    expect(w.ships[1].deaths).toBe(4);
    expect(w.over).toBe(false);
  });

  it("winner: most kills; a tie goes to fewer deaths; still tied is a draw", () => {
    const w = timed(1, 3);
    const [a, b, c] = w.ships;
    a.kills = 2; b.kills = 3; c.kills = 1;
    expect(timedWinner(w.ships)).toBe(1);
    a.kills = 3; a.deaths = 4; b.deaths = 2;
    expect(timedWinner(w.ships)).toBe(1);
    a.deaths = 2;
    expect(timedWinner(w.ships)).toBe(-1);
    c.kills = 9;
    expect(timedWinner(w.ships)).toBe(2);
  });

  it("the match result is the score at the final tick", () => {
    const w = timed(5);
    w.ships[0].kills = 1;
    run(w, 5);
    expect(w.over).toBe(true);
    expect(w.winner).toBe(0);
  });
});
