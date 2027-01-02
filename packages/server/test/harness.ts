import { Connection, LinkOptions, SeatType, memoryPair, troubledConnection, linkRng, ClientSession, normalizeSettings } from "@mayhem/shared";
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
export function makeGame(n: number, trouble: Trouble, opts: { seed?: number; lead?: number; makeWorld?: (c: MatchConfig) => World; seats?: SeatType[]; autoGo?: boolean; rotate?: boolean; idleKickTicks?: number; idleWarnTicks?: number; /** clients load a level for this many ms of virtual time */ loadMs?: number } = {}): Game {
  const clock = new VirtualClock();
  const rng = linkRng(opts.seed ?? 1);
  const room = new Room({ settings: normalizeSettings({ seats: opts.seats ?? new Array(n).fill("any"), level: 1 }), makeWorld: opts.makeWorld ?? worldFromConfig, seed: () => 7, rotate: opts.rotate, idleKickTicks: opts.idleKickTicks, idleWarnTicks: opts.idleWarnTicks });
  const inputs: Array<(tick: number) => number> = Array.from({ length: n }, () => () => 0);
  const clients: ClientSession[] = [];
  for (let i = 0; i < n; i++) {
    const [clientEnd, serverEnd] = memoryPair();
    const conn: Connection = troubledConnection(clientEnd, () => trouble.up, () => trouble.down, clock.schedule, rng);
    room.connect(serverEnd);
    const c: ClientSession = new ClientSession({
      conn, makeWorld: opts.makeWorld ?? worldFromConfig, prepare: opts.loadMs ? () => ({ then: (ok: () => void) => { clock.schedule(ok, opts.loadMs!); } }) as unknown as Promise<void> : () => {}, clock: () => clock.now, leadTicks: opts.lead,
      sampleInput: () => inputs[i](c.predictor?.world.tick ?? 0),
    });
    clients.push(c);
  }
  const serverHashes = new Map<number, string>();
  let nextServer = 0, nextClient = 0, went = false;
  const game: Game = {
    clock, room, clients, inputs, serverHashes,
    run(ms) {
      const end = clock.now + ms;
      while (clock.now < end) {
        const step = Math.min(4, end - clock.now);
        clock.advanceTo(clock.now + step);
        while (nextServer <= clock.now) { room.tick(); if (room.world) serverHashes.set(room.world.tick, hashWorld(room.world)); nextServer += 25; }
        while (nextClient <= clock.now) {
          for (const c of clients) c.update();
          // the host presses start as soon as the lobby allows it
          const host = clients.find((c) => c.slot === room.host); // jitter can seat the clients in either order
          if (opts.autoGo !== false && !went && host?.state === "waiting" && room.canStart) { went = true; host.startNow(); }
          nextClient += 16;
        }
      }
    },
  };
  return game;
}

export { loadWorld };
