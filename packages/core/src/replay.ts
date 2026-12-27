import { hashWorld } from "./snapshot";
import { step, World } from "./sim";
import type { Tunables } from "./tunables";

// Input log + replay. A match is a pure function of its config and the inputs, so recording both is enough to
// replay it exactly: a regression test, a bug report ("here is the match that went wrong"), and later a spectator
// or server-side replay. Checkpoint hashes let a replay say WHICH tick diverged when it does.

/** Everything needed to rebuild the match's starting world (the level and ship art come from the assets). */
export interface MatchConfig {
  /** 1-based level number, as in assets/levelN */
  level: number;
  ships: number;
  spawns: number[];
  seed: number;
  tunables: Tunables;
}

export interface InputLog {
  version: 1;
  config: MatchConfig;
  /** number of ticks recorded */
  ticks: number;
  /** one byte per ship per tick (the Input bitfield), as hex: tick 0 ship 0, tick 0 ship 1, ... */
  inputs: string;
  /** full tunables from the tick they changed (the dev panel can change them mid-match) */
  tunableChanges: Array<[number, Tunables]>;
  /** [tick, hash of the world after that many ticks]; tick 0 is the start */
  checkpoints: Array<[number, string]>;
}

const hex = (n: number) => (n & 255).toString(16).padStart(2, "0");
const sameTunables = (a: Tunables, b: Tunables) => (Object.keys(a) as Array<keyof Tunables>).every((k) => a[k] === b[k]);

export class Recorder {
  private bytes: number[] = [];
  private changes: Array<[number, Tunables]> = [];
  private checkpoints: Array<[number, string]> = [];
  private lastTunables: Tunables;
  private ticks = 0;

  constructor(w: World, readonly config: MatchConfig, private every = 40) {
    this.lastTunables = { ...config.tunables };
    this.checkpoints.push([0, hashWorld(w)]);
  }

  /** Step the world and record the inputs. Use this in place of `step` while recording. */
  step(w: World, inputs: ArrayLike<number>): void {
    if (!sameTunables(w.tunables, this.lastTunables)) {
      this.lastTunables = { ...w.tunables };
      this.changes.push([this.ticks, { ...w.tunables }]);
    }
    for (let i = 0; i < w.ships.length; i++) this.bytes.push(inputs[i] & 255);
    step(w, inputs);
    this.ticks++;
    if (this.ticks % this.every === 0) this.checkpoints.push([this.ticks, hashWorld(w)]);
  }

  /** The log so far; the world's current state is added as a final checkpoint. */
  finish(w: World): InputLog {
    const checkpoints = this.checkpoints.slice();
    if (checkpoints[checkpoints.length - 1][0] !== this.ticks) checkpoints.push([this.ticks, hashWorld(w)]);
    return {
      version: 1, config: { ...this.config, tunables: { ...this.config.tunables } }, ticks: this.ticks,
      inputs: this.bytes.map(hex).join(""), tunableChanges: this.changes.map(([t, v]) => [t, { ...v }]), checkpoints,
    };
  }
}

export interface ReplayResult {
  world: World;
  ok: boolean;
  /** the first checkpoint that did not match */
  mismatch?: { tick: number; expected: string; got: string };
}

/** Replay a log from its start. `makeWorld` builds the starting world from the config (level and masks are assets). */
export function replayLog(log: InputLog, makeWorld: (c: MatchConfig) => World, stopAtTick = log.ticks): ReplayResult {
  const w = makeWorld(log.config);
  const n = log.config.ships;
  const changes = new Map(log.tunableChanges);
  const checks = new Map(log.checkpoints);
  const verify = (): ReplayResult | null => {
    const expected = checks.get(w.tick);
    if (expected === undefined) return null;
    const got = hashWorld(w);
    return got === expected ? null : { world: w, ok: false, mismatch: { tick: w.tick, expected, got } };
  };
  const bad0 = verify();
  if (bad0) return bad0;
  const inputs = new Array<number>(n).fill(0);
  for (let t = 0; t < Math.min(stopAtTick, log.ticks); t++) {
    const tun = changes.get(t);
    if (tun) Object.assign(w.tunables, tun);
    for (let i = 0; i < n; i++) inputs[i] = parseInt(log.inputs.substr((t * n + i) * 2, 2), 16);
    step(w, inputs);
    const bad = verify();
    if (bad) return bad;
  }
  return { world: w, ok: true };
}
