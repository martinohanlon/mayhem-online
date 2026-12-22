import { Connection, LinkOptions, memoryPair, troubledConnection, linkRng, ClientSession } from "@mayhem/shared";
import { MatchConfig, World, hashWorld } from "@mayhem/core";
import { Room } from "../src";
import { loadWorld, worldFromConfig } from "../../core/test/helpers";

/** Virtual time: events fire in order as `advance` moves the clock. */
export class VirtualClock {
  now = 0;
  private q: Array<{ at: number; n: number; fn: () => void }> = [];
  private n = 0;
  schedule = (fn: () => void, ms: number) => { this.q.push({ at: this.now + ms, n: this.n++, fn }); };
  /** run everything due up to `t` */
  advanceTo(t: number): void {
    for (;;) {
      this.q.sort((a, b) => a.at - b.at || a.n - b.n);
      const e = this.q[0];
      if (!e || e.at > t) break;
      this.q.shift(); this.now = Math.max(this.now, e.at); e.fn();
    }
    this.now = t;
  }
}

export interface Trouble { up: LinkOptions; down: LinkOptions }
export const link = (rttMs: number, jitterMs = 0, loss = 0): Trouble => ({ up: { delayMs: rttMs / 2, jitterMs, loss }, down: { delayMs: rttMs / 2, jitterMs, loss } });

export interface Game {
  clock: VirtualClock;
  room: Room;
  clients: ClientSession[];
  /** per-client scripted input as a function of the client's own tick */
  inputs: Array<(tick: number) => number>;
  /** server world hash at each tick, to compare with clients */
  serverHashes: Map<number, string>;
  run(ms: number): void;
}

/** A room and N clients wired through simulated links, on a virtual clock. Server ticks every 25 ms, clients update every 16 ms. */
export function makeGame(n: number, trouble: Trouble, opts: { seed?: number; lead?: number; makeWorld?: (c: MatchConfig) => World } = {}): Game {
  const clock = new VirtualClock();
  const rng = linkRng(opts.seed ?? 1);
  const room = new Room({ ships: n, level: 1, makeWorld: opts.makeWorld ?? worldFromConfig, seed: () => 7 });
  const inputs: Array<(tick: number) => number> = Array.from({ length: n }, () => () => 0);
  const clients: ClientSession[] = [];
  for (let i = 0; i < n; i++) {
    const [clientEnd, serverEnd] = memoryPair();
    const conn: Connection = troubledConnection(clientEnd, () => trouble.up, () => trouble.down, clock.schedule, rng);
    room.connect(serverEnd);
    const c: ClientSession = new ClientSession({
      conn, makeWorld: opts.makeWorld ?? worldFromConfig, prepare: () => {}, clock: () => clock.now, leadTicks: opts.lead,
      sampleInput: () => inputs[i](c.predictor?.world.tick ?? 0),
    });
    clients.push(c);
  }
  const serverHashes = new Map<number, string>();
  let nextServer = 0, nextClient = 0;
  const game: Game = {
    clock, room, clients, inputs, serverHashes,
    run(ms) {
      const end = clock.now + ms;
      while (clock.now < end) {
        const step = Math.min(4, end - clock.now);
        clock.advanceTo(clock.now + step);
        while (nextServer <= clock.now) { room.tick(); if (room.world) serverHashes.set(room.world.tick, hashWorld(room.world)); nextServer += 25; }
        while (nextClient <= clock.now) { for (const c of clients) c.update(); nextClient += 16; }
      }
    },
  };
  return game;
}

export { loadWorld };
