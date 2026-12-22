import { World, decodeWorld, step } from "@mayhem/core";
import type { SnapshotFrame } from "./protocol";

/**
 * Client-side prediction by re-simulating the whole world (DESIGN §5.2/5.3).
 *
 * The client runs the same `step` as the server, ahead of it, with its own inputs and its best guess for everyone
 * else's (they keep holding whatever the server last applied). Each authoritative snapshot replaces the world, and
 * the ticks since then are simulated again with the client's recorded inputs, so the prediction converges on the
 * server's truth and only the guess about the other players can be wrong.
 */
export class Predictor {
  /** the predicted world, at `world.tick` */
  world: World;
  /** tick of the newest snapshot applied (-1: none yet) */
  snapshotTick = -1;
  /** how far (px) the own ship moved because of the last snapshot; 0 when the prediction was right */
  lastCorrection = 0;
  /** how many ticks were re-simulated for the last snapshot */
  lastReplay = 0;
  private history = new Map<number, number>();
  private remote: number[];
  private lastOwn = 0;

  constructor(world: World, readonly slot: number) {
    this.world = world;
    this.remote = new Array(world.ships.length).fill(0);
  }

  /** Start over on a fresh world (a new match). */
  reset(world: World): void {
    this.world = world; this.snapshotTick = -1; this.lastCorrection = 0; this.lastReplay = 0;
    this.history.clear(); this.remote.fill(0); this.lastOwn = 0;
  }

  /** The inputs recorded for the last `count` ticks up to and including `tick`, oldest first (for redundancy). */
  recent(tick: number, count: number): { firstTick: number; inputs: number[] } {
    const first = Math.max(0, tick - count + 1);
    const inputs: number[] = [];
    for (let t = first; t <= tick; t++) inputs.push(this.history.get(t) ?? this.lastOwn);
    return { firstTick: first, inputs };
  }

  /** Run one predicted tick with the player's current input. Returns the tick that was simulated. */
  tick(own: number): number {
    const t = this.world.tick;
    this.history.set(t, own);
    this.lastOwn = own;
    this.history.delete(t - 256);
    this.simulate(own);
    return t;
  }

  private simulate(own: number): void {
    const inputs = this.remote.slice();
    inputs[this.slot] = own;
    step(this.world, inputs);
  }

  /** Apply an authoritative snapshot, then re-simulate up to where the prediction had got to. */
  applySnapshot(f: SnapshotFrame): void {
    if (f.tick <= this.snapshotTick) return; // old or duplicate
    const w = this.world;
    const target = w.tick;
    const mine = w.ships[this.slot];
    const bx = mine.px, by = mine.py;
    decodeWorld(w, f.world);
    this.snapshotTick = f.tick;
    this.remote = f.inputs.slice();
    let n = 0;
    for (let t = w.tick; t < target; t++) {
      this.simulate(this.history.get(t) ?? this.lastOwn);
      n++;
    }
    const m = w.ships[this.slot];
    this.lastCorrection = Math.hypot(m.px - bx, m.py - by);
    this.lastReplay = n;
    for (const k of this.history.keys()) if (k < f.tick - 8) this.history.delete(k);
  }
}
