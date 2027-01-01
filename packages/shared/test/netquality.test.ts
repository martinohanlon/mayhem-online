import { describe, expect, it } from "vitest";
import { NetMeter, rateConnection } from "../src";

const ok = { rtt: 40, jitter: 5, ahead: 3, sinceSnapshotMs: 50 };

describe("connection quality (the signal bars)", () => {
  it("rates a moment: good, slow, bad, lost", () => {
    expect(rateConnection(ok)).toBe(0);
    expect(rateConnection({ ...ok, rtt: 150 })).toBe(1);
    expect(rateConnection({ ...ok, jitter: 60 })).toBe(1);
    expect(rateConnection({ ...ok, rtt: 300 })).toBe(2);
    expect(rateConnection({ ...ok, ahead: 12 })).toBe(2);
    expect(rateConnection({ ...ok, sinceSnapshotMs: 2000 })).toBe(3);
  });

  it("gets worse at once but only better after a second of better readings", () => {
    const m = new NetMeter();
    expect(m.update({ ...ok, rtt: 300 }, 0)).toBe(2);
    expect(m.update(ok, 100)).toBe(2); // one good sample does not clear it
    expect(m.update(ok, 900)).toBe(2);
    expect(m.update(ok, 1200)).toBe(0); // 1.1 s of good readings
    expect(m.update({ ...ok, rtt: 150 }, 1300)).toBe(1); // worse again: at once
  });

  it("a bad sample restarts the wait to recover", () => {
    const m = new NetMeter();
    m.update({ ...ok, rtt: 300 }, 0);
    m.update(ok, 100);
    m.update({ ...ok, rtt: 300 }, 600);
    expect(m.update(ok, 1300)).toBe(2);
    expect(m.update(ok, 2400)).toBe(0);
  });
});
