import { describe, expect, it } from "vitest";
import { createTunables, decodeWorld, encodeWorld, hashWorld, step } from "@mayhem/core";
import { ControlMessage, decodeControl, decodeInputPacket, decodeSnapshotFrame, encodeControl, encodeInputPacket, encodeSnapshotFrame, packetType, PROTOCOL_VERSION } from "../src";
import { loadWorld } from "../../core/test/helpers";

describe("protocol", () => {
  it("control messages round trip as JSON, including a match config", () => {
    const m: ControlMessage = { type: "start", tick: 0, bots: [false, true, true, true], config: { level: 3, ships: 4, spawns: [0, 1, 2, 3], seed: 9, tunables: createTunables() } };
    expect(decodeControl(encodeControl(m))).toEqual(m);
    expect(() => decodeControl("{}")).toThrow();
  });

  it("input packets round trip, are tiny, and are addressed by tick", () => {
    const p = { slot: 3, ackTick: 123456, firstTick: 123460, inputs: [0, 1, 31, 255, 7] };
    const b = encodeInputPacket(p);
    expect(b.length).toBe(11 + 5);
    expect(packetType(b)).toBe(1);
    expect(decodeInputPacket(b)).toEqual(p);
  });

  it("rejects malformed input packets", () => {
    const b = encodeInputPacket({ slot: 0, ackTick: 0, firstTick: 0, inputs: [1, 2] });
    expect(() => decodeInputPacket(b.subarray(0, b.length - 1))).toThrow();
    expect(() => decodeInputPacket(new Uint8Array([2, 0, 0]))).toThrow();
    expect(() => encodeInputPacket({ slot: 0, ackTick: 0, firstTick: 0, inputs: new Array(33).fill(0) })).toThrow();
  });

  it("a snapshot frame carries a world that decodes to the identical state, through a byte copy", () => {
    const w = loadWorld(3, undefined, 2);
    for (let i = 0; i < 600; i++) step(w, [4 | (i % 3), 8, i & 31]);
    const frame = { tick: w.tick, ackTicks: [590, 588, 591], inputs: [4, 8, 31], world: encodeWorld(w) };
    const bytes = encodeSnapshotFrame(frame);
    expect(packetType(bytes)).toBe(2);
    const got = decodeSnapshotFrame(new Uint8Array(bytes)); // a fresh copy, as a socket would deliver
    expect(got.tick).toBe(600);
    expect(got.ackTicks).toEqual([590, 588, 591]);
    expect(got.inputs).toEqual([4, 8, 31]);
    const other = loadWorld(3, undefined, 2);
    decodeWorld(other, got.world);
    expect(hashWorld(other)).toBe(hashWorld(w));
    console.log(`snapshot frame: ${bytes.length} bytes for 3 ships`);
  });

  it("snapshot doubles are 8-byte aligned inside the frame", () => {
    for (const n of [1, 2, 3, 4]) {
      const b = encodeSnapshotFrame({ tick: 1, ackTicks: new Array(n).fill(0), inputs: new Array(n).fill(0), world: Float64Array.of(1.5) });
      expect((b.length - 8) % 8).toBe(0);
      expect(decodeSnapshotFrame(b).world[0]).toBe(1.5);
    }
  });
});
