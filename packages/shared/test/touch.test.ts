import { describe, expect, it } from "vitest";
import { Input } from "@mayhem/core";
import { CLUSTER_EDGES, DEFAULT_TOUCH, TouchState, autoFire, clusterBits, padBits } from "../src";

describe("slide pad", () => {
  it("rotates left on the left, right on the right, and nothing in the dead zone", () => {
    expect(padBits(0)).toBe(Input.LEFT);
    expect(padBits(0.3)).toBe(Input.LEFT);
    expect(padBits(0.5)).toBe(0);
    expect(padBits(0.7)).toBe(Input.RIGHT);
    expect(padBits(1)).toBe(Input.RIGHT);
  });

  it("has a dead zone of the tuned width, centred", () => {
    expect(padBits(0.41)).toBe(0);
    expect(padBits(0.59)).toBe(0);
    expect(padBits(0.39)).toBe(Input.LEFT);
    expect(padBits(0.61)).toBe(Input.RIGHT);
    expect(padBits(0.45, 0)).toBe(Input.LEFT); // no dead zone
    expect(padBits(0.1, 1)).toBe(0); // all dead zone
  });

  it("keeps left or right when the finger slides past the pad's edge", () => {
    expect(padBits(-3)).toBe(Input.LEFT);
    expect(padBits(4)).toBe(Input.RIGHT);
  });
});

describe("fire / thrust / shield cluster", () => {
  it("maps each share of the width to one target, with Fire + Thrust where they overlap", () => {
    const [a, b, c] = CLUSTER_EDGES;
    expect(clusterBits(0)).toBe(Input.FIRE);
    expect(clusterBits(a - 0.01)).toBe(Input.FIRE);
    expect(clusterBits(a + 0.01)).toBe(Input.FIRE | Input.THRUST);
    expect(clusterBits(b + 0.01)).toBe(Input.THRUST);
    expect(clusterBits(c + 0.01)).toBe(Input.SHIELD);
    expect(clusterBits(1)).toBe(Input.SHIELD);
  });
});

describe("auto fire", () => {
  it("fires at once, pulses on and off, and repeats at the tuned rate", () => {
    const t = DEFAULT_TOUCH, period = t.autoFireTicks * 25, pulse = t.pulseTicks * 25;
    expect(autoFire(0)).toBe(true);
    expect(autoFire(pulse - 1)).toBe(true);
    expect(autoFire(pulse)).toBe(false);
    expect(autoFire(period - 1)).toBe(false);
    expect(autoFire(period)).toBe(true);
    expect(autoFire(period * 3 + 1)).toBe(true);
  });

  it("is slower than a person can tap by hand (about 6 a second)", () => {
    const shotsPerSecond = 1000 / (DEFAULT_TOUCH.autoFireTicks * 25);
    expect(shotsPerSecond).toBeLessThan(6);
  });
});

describe("touch state", () => {
  const sample = (s: TouchState, from: number, to: number) => {
    const out: number[] = [];
    for (let t = from; t <= to; t += 25) out.push(s.bits(t));
    return out;
  };

  it("adds up two thumbs at once", () => {
    const s = new TouchState();
    s.down(1, "pad", 0.1, 0);
    s.down(2, "cluster", 0.6, 0);
    expect(s.bits(0)).toBe(Input.LEFT | Input.THRUST);
    s.up(1);
    expect(s.bits(25)).toBe(Input.THRUST);
    s.up(2);
    expect(s.bits(50)).toBe(0);
  });

  it("a thumb sliding across the pad goes left, none, right without lifting", () => {
    const s = new TouchState();
    s.down(1, "pad", 0.05, 0);
    expect(s.bits(0)).toBe(Input.LEFT);
    s.move(1, 0.5, 10);
    expect(s.bits(10)).toBe(0);
    s.move(1, 0.95, 20);
    expect(s.bits(20)).toBe(Input.RIGHT);
  });

  it("a quick tap on the pad turns the ship exactly one step, however long the finger stayed", () => {
    for (const heldFor of [0, 10, 60, 110]) { // (the finger is already up when the sim samples)
      const s = new TouchState();
      s.down(1, "pad", 0.05, 1000);
      s.up(1); // the tap is over before the sim has sampled
      const bits = sample(s, 1000 + heldFor, 1000 + heldFor + 25 * 10);
      expect(bits.filter((b) => b & Input.LEFT).length).toBe(1); // one sample sees it, once
    }
    // a finger that is still down but gone again before the tap time is still one step
    const s = new TouchState();
    s.down(1, "pad", 0.95, 0);
    expect(sample(s, 0, 25).filter((b) => b & Input.RIGHT).length).toBe(1); // samples at 0 and 25 ms
    s.up(1);
    expect(sample(s, 50, 150).filter((b) => b & Input.RIGHT).length).toBe(0);
  });

  it("a finger held past the tap time turns continuously", () => {
    const s = new TouchState();
    s.down(1, "pad", 0.05, 0);
    const bits = sample(s, 0, 600);
    expect(bits[0]).toBe(Input.LEFT); // the first step, at once
    expect(bits[1]).toBe(0); // 25 ms: still within a tap
    expect(bits.slice(2).every((b) => b === Input.LEFT)).toBe(true); // 50 ms on (DEFAULT_TOUCH.tapMs): turning
  });

  it("two quick taps are two steps, and a tap each way is one step each way", () => {
    const s = new TouchState();
    s.down(1, "pad", 0.05, 0); s.up(1);
    expect(s.bits(0)).toBe(Input.LEFT);
    s.down(1, "pad", 0.05, 200); s.up(1);
    expect(s.bits(200)).toBe(Input.LEFT);
    s.down(1, "pad", 0.95, 400); s.up(1);
    expect(s.bits(400)).toBe(Input.RIGHT);
    expect(s.bits(425)).toBe(0);
  });

  it("tapMs 0 turns the old way: for as long as the finger is down, and nothing for a tap that is gone before the sample", () => {
    const s = new TouchState({ ...DEFAULT_TOUCH, tapMs: 0 });
    s.down(1, "pad", 0.05, 0);
    expect(sample(s, 0, 100).every((b) => b === Input.LEFT)).toBe(true);
    s.up(1);
    expect(s.bits(125)).toBe(0);
  });

  it("sliding from one side to the other starts a new tap in the new direction", () => {
    const s = new TouchState();
    s.down(1, "pad", 0.05, 0);
    expect(s.bits(0)).toBe(Input.LEFT);
    s.move(1, 0.95, 40);
    expect(s.bits(50)).toBe(Input.RIGHT);
    expect(s.bits(75)).toBe(0);
  });

  it("holding Fire shoots at once and then in pulses; thrust + fire does both", () => {
    const s = new TouchState();
    s.down(1, "cluster", 0.1, 1000);
    const bits = sample(s, 1000, 1000 + 25 * 25);
    const edges = bits.filter((b, i) => (b & Input.FIRE) && !(bits[i - 1] & Input.FIRE)).length;
    expect(bits[0] & Input.FIRE).toBeTruthy(); // the first shot is on touch-down
    expect(edges).toBe(Math.floor(25 / DEFAULT_TOUCH.autoFireTicks) + 1); // one press edge per interval
    expect(bits.some((b) => !(b & Input.FIRE))).toBe(true); // and it lets go between shots, so the sim sees edges

    const t = new TouchState();
    t.down(1, "cluster", 0.38, 0);
    expect(t.bits(0)).toBe(Input.FIRE | Input.THRUST);
    expect(t.bits(100) & Input.THRUST).toBe(Input.THRUST); // thrust stays held between the shots
  });

  it("held() says what is under the fingers, without the fire pulse, for lighting the buttons", () => {
    const s = new TouchState();
    expect(s.held()).toEqual({ bits: 0, combo: false });
    s.down(1, "cluster", 0.1, 0);
    expect(s.held()).toEqual({ bits: Input.FIRE, combo: false });
    expect(s.bits(100) & Input.FIRE).toBe(0); // between pulses the input is off, the button is still lit
    s.move(1, 0.38, 600);
    expect(s.held()).toEqual({ bits: Input.FIRE | Input.THRUST, combo: true });
    s.down(2, "pad", 0.9, 600);
    expect(s.held().bits).toBe(Input.FIRE | Input.THRUST | Input.RIGHT);
    s.clear();
    expect(s.held()).toEqual({ bits: 0, combo: false });
  });

  it("a very short tap still holds fire long enough for the 40 Hz sampling to see it", () => {
    const s = new TouchState();
    s.down(1, "cluster", 0.1, 0);
    s.up(1); // lifted straight away
    expect(s.bits(10) & Input.FIRE).toBeTruthy();
    expect(s.bits(60) & Input.FIRE).toBeFalsy();
  });

  it("sliding from Fire onto Thrust stops the shooting; sliding onto Fire starts a fresh shot", () => {
    const s = new TouchState();
    s.down(1, "cluster", 0.1, 0);
    s.move(1, 0.6, 500);
    expect(s.bits(500) & Input.FIRE).toBeFalsy();
    expect(s.bits(500) & Input.THRUST).toBeTruthy();
    s.move(1, 0.1, 2000);
    expect(s.bits(2000) & Input.FIRE).toBeTruthy();
  });

  it("tapping faster than the auto-fire rate gives more shots than holding", () => {
    const interval = DEFAULT_TOUCH.autoFireTicks * 25;
    const shots = (taps: boolean) => {
      const s = new TouchState();
      let n = 0, was = false;
      if (!taps) s.down(1, "cluster", 0.1, 0);
      for (let t = 0; t < 2000; t += 25) {
        if (taps && t % 150 === 0) { s.up(1); s.down(1, "cluster", 0.1, t); } // a tap every 150 ms, about 6.7 a second
        const f = (s.bits(t) & Input.FIRE) !== 0;
        if (f && !was) n++;
        was = f;
      }
      return n;
    };
    expect(shots(true)).toBeGreaterThan(shots(false));
    expect(shots(false)).toBeCloseTo(2000 / interval, 0);
  });
});
