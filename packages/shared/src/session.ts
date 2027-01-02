import type { MatchConfig, World } from "@mayhem/core";
import { ControlMessage, JoinRequest, SeatType, PROTOCOL_VERSION, Packet, decodeControl, decodeSnapshotFrame, encodeControl, encodeInputPacket, packetType } from "./protocol";
import { Predictor } from "./prediction";
import type { Connection, Message } from "./transport";

const TICK_MS = 25;
const PER_MS = 1 / TICK_MS;

export interface SessionOptions {
  conn: Connection;
  /** Build the starting world of a match (level and ship art come from the client's assets). */
  makeWorld: (c: MatchConfig) => World;
  /** Called once the server says which level is coming (load its assets); resolve when ready. */
  prepare: (level: number) => Promise<void> | void;
  /** The player's current input byte. */
  sampleInput: () => number;
  /** How many ticks to run ahead of the server's estimated arrival time, for jitter. */
  leadTicks?: number;
  /** Inputs sent per packet (the newest plus N-1 earlier ones, so a lost packet costs nothing). */
  redundancy?: number;
  pingEveryMs?: number;
  /** how to join (default: the arena) */
  join?: JoinRequest;
  /** milliseconds on any steady clock (performance.now in the browser) */
  clock: () => number;
}

export type SessionState = "connecting" | "preparing" | "syncing" | "waiting" | "playing" | "closed";

/**
 * The client's whole network game: handshake, clock sync, prediction, input sending. It does not touch the DOM or a
 * real clock; the caller passes `now` (ms) to `update`, so it runs the same in a browser and in a test.
 */
export class ClientSession {
  state: SessionState = "connecting";
  slot = -1;
  ships = 0;
  level = 0;
  predictor: Predictor | null = null;
  error: string | null = null;
  /** smoothed round trip, ms */
  rtt = 0;
  /** ping jitter estimate, ms */
  jitter = 0;
  /** ticks the prediction is ahead of the newest snapshot */
  get ahead(): number { return this.predictor ? this.predictor.world.tick - Math.max(0, this.predictor.snapshotTick) : 0; }
  snapshots = 0;
  /** the clock's reading when the newest snapshot came in (-1 before the first) */
  lastSnapshotAt = -1;
  /** room code (share it so others can join) */
  room = "";
  /** which ships are bots in the current match */
  bots: boolean[] = [];
  /** the clock's reading when the server will remove you for inactivity, or 0 when there is no warning (the server's `idle` message) */
  idleUntil = 0;
  /** ticks a finished match waits for the next one (from the server's start message; 0 if it did not say) */
  rematchTicks = 0;
  /** another person took ship `slot` over from a bot (`joined`), or left and a bot has it again */
  onPresence?: (slot: number, joined: boolean) => void;
  /** the seat types of this room, and the last `wait` news: who is here, who is host, and whether the host may start */
  seats: SeatType[] = [];
  waiting = { seats: [] as SeatType[], filled: [] as boolean[], have: 0, need: 0, host: 0, canStart: false };
  /** ask the server to start the game (host only; bots take the empty seats) */
  startNow(): void { if (this.state === "waiting") this.sendControl({ type: "go" }); }
  private startTick = 0;
  /** a new level is being loaded for the next match: nothing runs until it is */
  loading = false;

  private lead: number;
  private redundancy: number;
  private pingEvery: number;
  private lastPing = -Infinity;
  /** clock model: target tick(now) = K + now * PER_MS + lead */
  private K: number | null = null;
  private samples = 0;
  private sentReady = false;

  constructor(private o: SessionOptions) {
    this.lead = o.leadTicks ?? 3;
    this.redundancy = o.redundancy ?? 6;
    this.pingEvery = o.pingEveryMs ?? 500;
    o.conn.onMessage = (d) => this.onMessage(d);
    o.conn.onClose = () => { if (this.state !== "closed") { this.state = "closed"; this.error ??= "disconnected"; } };
    this.sendControl({ type: "hello", protocol: PROTOCOL_VERSION, mode: "arena", ...o.join });
  }

  get world(): World | null { return this.predictor?.world ?? null; }

  close(): void { this.state = "closed"; this.o.conn.close(); }

  private sendControl(m: ControlMessage): void { this.o.conn.send(encodeControl(m)); }

  private onMessage(d: Message): void {
    if (typeof d === "string") return this.onControl(decodeControl(d));
    if (packetType(d) === Packet.Snapshot && this.predictor && !this.loading) {
      this.predictor.applySnapshot(decodeSnapshotFrame(d));
      this.snapshots++;
      this.lastSnapshotAt = this.o.clock();
    }
  }

  private onControl(m: ControlMessage): void {
    switch (m.type) {
      case "welcome":
        if (m.protocol !== PROTOCOL_VERSION) { this.error = "protocol mismatch"; this.close(); return; }
        this.slot = m.slot; this.ships = m.ships; this.level = m.level; this.room = m.room; this.seats = m.seats; this.state = "preparing";
        {
          const ready = () => { if (this.state === "preparing") this.state = "syncing"; };
          const r = this.o.prepare(m.level);
          if (r) r.then(ready, (e) => { this.error = String(e); this.close(); }); else ready();
        }
        break;
      case "wait":
        this.waiting = { seats: m.seats, filled: m.filled, have: m.have, need: m.need, host: m.host, canStart: m.canStart };
        break;
      case "start": {
        const arrived = this.o.clock(); // when the message came in: the clock sample must use this, not the (later) moment a new level has finished loading
        const begin = () => {
          const w = this.o.makeWorld(m.config);
          if (this.predictor) this.predictor.reset(w); else this.predictor = new Predictor(w, this.slot);
          this.state = "playing"; this.loading = false;
          this.bots = m.bots; this.startTick = m.tick; this.rematchTicks = m.rematchTicks ?? 0;
          // the message was sent at server tick m.tick, about rtt/2 before `arrived`: treat it as a clock sample. (Taken at the end of a level
          // load it put the client a second or more behind the server, so its inputs arrived too late to count until the pings had slowly corrected it.)
          this.K = null; this.sample(arrived, m.tick);
        };
        if (m.config.level === this.level) { begin(); break; }
        // a new match on another level (the arena rotates maps): load it first; snapshots and ticking wait until it is ready
        this.level = m.config.level; this.loading = true;
        const r = this.o.prepare(m.config.level);
        if (r) r.then(() => { if (this.state !== "closed") begin(); }, (e) => { this.error = String(e); this.close(); }); else begin();
        break;
      }
      case "who": {
        const was = this.bots;
        this.bots = m.bots;
        m.bots.forEach((b, i) => { if (i !== this.slot && was[i] !== undefined && was[i] !== b) this.onPresence?.(i, !b); });
        break;
      }
      case "pong": {
        const now = this.o.clock();
        const rtt = now - m.t;
        this.jitter += (Math.abs(rtt - this.rtt) - this.jitter) * 0.1;
        this.rtt = this.samples === 0 ? rtt : this.rtt + (rtt - this.rtt) * 0.15;
        this.sample(now, m.tick);
        break;
      }
      case "error": this.error = m.message; this.close(); break;
      case "idle": this.idleUntil = m.seconds > 0 ? this.o.clock() + m.seconds * 1000 : 0; break;
      case "bye": this.close(); break;
      default: break;
    }
  }

  private sample(now: number, serverTick: number): void {
    // the server was at serverTick one-way-delay ago; our input needs a further one-way delay to reach it
    const k = serverTick + this.rtt * PER_MS - now * PER_MS;
    this.K = this.K === null ? k : this.K + (k - this.K) * 0.1;
    this.samples++;
  }

  /** The tick the client wants to be at right now (fractional). */
  targetTick(now: number): number { return this.K === null ? 0 : this.K + now * PER_MS + this.lead; }

  /**
   * Call every frame. Pings the server, announces readiness, and runs the predicted ticks that are due (never more
   * than `maxCatchUp`). Returns how many ticks ran.
   */
  update(maxCatchUp = 12): number {
    const now = this.o.clock();
    if (this.state === "closed") return 0;
    if (now - this.lastPing >= (this.samples < 4 ? 100 : this.pingEvery) && this.state !== "connecting" && this.state !== "preparing") {
      this.lastPing = now;
      this.sendControl({ type: "ping", t: now });
    }
    if (this.state === "syncing" && this.samples >= 4 && !this.sentReady) { this.sentReady = true; this.state = "waiting"; this.sendControl({ type: "ready" }); }
    const p = this.predictor;
    if (this.state !== "playing" || !p || this.K === null || this.loading) return 0;
    if (this.startTick > 0 && p.snapshotTick < 0) return 0; // joined mid-match: wait for the first snapshot
    const target = Math.floor(this.targetTick(now));
    let n = 0;
    while (p.world.tick < target && n < maxCatchUp) {
      const t = p.tick(this.o.sampleInput());
      const r = p.recent(t, this.redundancy);
      this.o.conn.send(encodeInputPacket({ slot: this.slot, ackTick: Math.max(0, p.snapshotTick), firstTick: r.firstTick, inputs: r.inputs }));
      n++;
    }
    return n;
  }
}
