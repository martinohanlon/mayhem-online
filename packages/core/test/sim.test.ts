import { describe, expect, it } from "vitest";
import { Input, step } from "../src";
import { loadWorld } from "./helpers";

const run = (w: ReturnType<typeof loadWorld>, ticks: number, input: (tick: number) => number) => {
  for (let i = 0; i < ticks; i++) step(w, [input(i)]);
};

describe("core sim", () => {
  it("starts landed on platform 0 and stays put with no input", () => {
    const w = loadWorld();
    const { x, y } = w.ships[0];
    run(w, 200, () => 0);
    expect(w.ships[0].x).toBe(x);
    expect(w.ships[0].y).toBe(y);
    expect(w.ships[0].landed).toBe(true);
    expect(w.ships[0].explode).toBe(false);
  });

  it("thrust lifts off, consumes fuel, and gravity pulls back", () => {
    const w = loadWorld();
    const y0 = w.ships[0].y;
    run(w, 20, () => Input.THRUST);
    expect(w.ships[0].landed).toBe(false);
    expect(w.ships[0].y).toBeLessThan(y0);
    expect(w.ships[0].fuel).toBeLessThan(w.tunables.maxFuel);
  });

  it("thrust-hop then release lands again and refuels", () => {
    const w = loadWorld();
    run(w, 25, () => Input.THRUST);
    run(w, 600, () => 0);
    const s = w.ships[0];
    expect(s.explode).toBe(false);
    expect(s.landed).toBe(true);
    expect(s.fuel).toBe(w.tunables.maxFuel);
  });

  it("holding shield prevents thrust (Q1 kept)", () => {
    const w = loadWorld();
    run(w, 20, () => Input.THRUST | Input.SHIELD);
    expect(w.ships[0].landed).toBe(true);
  });

  it("rotating into terrain while thrusting sideways eventually explodes, then respawns", () => {
    const w = loadWorld();
    run(w, 400, () => Input.THRUST | Input.RIGHT);
    // after a long spiral burn the ship must have crashed at least once (lives dropped or exploding)
    let crashed = false;
    for (let i = 0; i < 2000 && !crashed; i++) { step(w, [Input.THRUST | Input.RIGHT]); crashed = w.ships[0].explode; }
    expect(crashed).toBe(true);
    run(w, w.tunables.respawnTicks + 2, () => 0);
    expect(w.ships[0].explode).toBe(false);
    expect(w.ships[0].lives).toBeLessThan(20);
  });

  it("fires one bullet per press, bullets die on walls", () => {
    const w = loadWorld();
    run(w, 25, () => Input.THRUST);
    run(w, 1, () => Input.FIRE);
    run(w, 1, () => Input.FIRE); // held: no second shot
    const live = () => w.ships[0].bullets.filter((b) => !b.free).length;
    expect(live()).toBe(1);
    run(w, 600, () => 0);
    expect(live()).toBe(0);
  });

  it("is deterministic: identical inputs -> identical state (golden hash)", () => {
    const script = (i: number) => (i % 90 < 30 ? Input.THRUST : 0) | (i % 70 < 20 ? Input.RIGHT : 0) | (i % 55 === 0 ? Input.FIRE : 0);
    const hash = () => {
      const w = loadWorld();
      run(w, 3000, script);
      const s = w.ships[0];
      return JSON.stringify([w.tick, s.x, s.y, s.px.toFixed(6), s.py.toFixed(6), s.fuel, s.lives, s.angle]);
    };
    expect(hash()).toBe(hash());
  });
});
