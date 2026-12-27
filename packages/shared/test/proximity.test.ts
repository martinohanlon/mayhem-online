import { describe, expect, it } from "vitest";
import { HEAR_DISTANCE, SHOT_HEAR_DISTANCE, proximity } from "../src";

describe("proximity sound", () => {
  it("is full volume on top of you and silent at the hearing distance and beyond", () => {
    expect(proximity(0, 0).gain).toBe(1);
    expect(proximity(HEAR_DISTANCE, 0).gain).toBe(0);
    expect(proximity(0, HEAR_DISTANCE * 3).gain).toBe(0);
  });

  it("gets quieter with distance, in every direction, and only distance matters for volume", () => {
    let last = 2;
    for (let d = 0; d < HEAR_DISTANCE; d += 25) {
      const g = proximity(d, 0).gain;
      expect(g).toBeLessThan(last);
      last = g;
    }
    expect(proximity(300, 0).gain).toBeCloseTo(proximity(0, 300).gain, 10);
    expect(proximity(180, 240).gain).toBeCloseTo(proximity(300, 0).gain, 10); // same distance, 3-4-5
  });

  it("pans toward the side the other ship is on, and never fully into one ear", () => {
    expect(proximity(-200, 0).pan).toBeLessThan(0);
    expect(proximity(200, 0).pan).toBeGreaterThan(0);
    expect(proximity(0, 200).pan).toBe(0);
    expect(Math.abs(proximity(HEAR_DISTANCE - 1, 0).pan)).toBeLessThanOrEqual(0.8);
  });

  it("shots are heard from further away than other sounds", () => {
    expect(SHOT_HEAR_DISTANCE).toBeGreaterThan(HEAR_DISTANCE);
    const d = 650; // out of earshot for an engine, still audible for a shot
    expect(proximity(d, 0, HEAR_DISTANCE).gain).toBe(0);
    expect(proximity(d, 0, SHOT_HEAR_DISTANCE).gain).toBeGreaterThan(0.01);
    expect(proximity(SHOT_HEAR_DISTANCE, 0, SHOT_HEAR_DISTANCE).gain).toBe(0);
  });

  it("a ship a few pixels away is nearly as loud as your own", () => {
    expect(proximity(10, 10).gain).toBeGreaterThan(0.9);
  });
});

import { firedThisTick } from "../src";

describe("shot detection for other ships", () => {
  const ship = (bullets: Array<[boolean, number, number]>) => ({ x: 100, y: 100, bullets: bullets.map(([free, x, y]) => ({ free, x, y })) });

  it("hears a bullet that appeared at the muzzle this tick", () => {
    expect(firedThisTick([true, true], ship([[false, 115, 98], [true, 0, 0]]))).toBe(true);
  });

  it("still hears it when it first shows up several ticks into its flight (it arrived in a snapshot)", () => {
    expect(firedThisTick([true], ship([[false, 115 + 50, 98]]))).toBe(true);
  });

  it("does not hear bullets already in flight, or far from the ship (a rollback moved it)", () => {
    expect(firedThisTick([false, true], ship([[false, 140, 90], [true, 0, 0]]))).toBe(false); // was already live
    expect(firedThisTick([true, true], ship([[false, 400, 300], [true, 0, 0]]))).toBe(false); // appeared far away
  });

  it("has nothing to compare with on the first tick, and counts a triple shot once", () => {
    expect(firedThisTick(undefined, ship([[false, 115, 98]]))).toBe(false);
    expect(firedThisTick([true, true, true], ship([[false, 115, 98], [false, 114, 98], [false, 116, 98]]))).toBe(true);
  });
});
