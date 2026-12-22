import { describe, expect, it } from "vitest";
import { linkRng, memoryPair, troubledConnection } from "../src";

describe("troubled link", () => {
  it("delays everything, drops only binary messages, and never drops text", () => {
    const [a, b] = memoryPair();
    const queue: Array<[() => void, number]> = [];
    const t = troubledConnection(a, () => ({ delayMs: 50, jitterMs: 0, loss: 0.5 }), () => ({ delayMs: 0, jitterMs: 0, loss: 0 }), (fn, ms) => queue.push([fn, ms]), linkRng(1));
    const got: Array<string | number> = [];
    b.onMessage = (d) => got.push(typeof d === "string" ? d : d.length);
    for (let i = 0; i < 200; i++) { t.send("x"); t.send(new Uint8Array(3)); }
    expect(got).toEqual([]); // nothing arrives until the scheduler runs it
    expect(queue.every(([, ms]) => ms === 50)).toBe(true);
    queue.forEach(([fn]) => fn());
    expect(got.filter((g) => g === "x").length).toBe(200);
    const binary = got.filter((g) => g === 3).length;
    expect(binary).toBeGreaterThan(60); expect(binary).toBeLessThan(140);
  });
});
