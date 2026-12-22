import { BotState, MatchConfig, SkillName, World, botInput, createBot, createTunables, encodeWorld, step } from "@mayhem/core";
import {
  Connection, ControlMessage, FillMode, Message, PROTOCOL_VERSION, Packet, decodeControl, decodeInputPacket, encodeControl,
  encodeSnapshotFrame, packetType,
} from "@mayhem/shared";

export interface RoomOptions {
  code?: string;
  /** public rooms are found by quick-match; private ones only by their code */
  public?: boolean;
  ships: number;
  /** 1-based level number */
  level: number;
  makeWorld: (c: MatchConfig) => World;
  seed?: () => number;
  /** ticks between snapshots (2 = 20 Hz) */
  snapshotEvery?: number;
  /** a finished match restarts this many ticks after it ended (200 = 5 s) */
  rematchAfterTicks?: number;
  /** inputs more than this many ticks ahead of the server are ignored */
  maxAhead?: number;
  /** with fill `auto`: once a player is ready in a room that is not full, bots fill the empty seats after this many ticks */
  fillAfterTicks?: number;
  /** what happens when the room is not full (see FillMode) */
  fill?: FillMode;
  /** always-on: starts at once with bots, never closes, and stands still while no human is in it */
  persistent?: boolean;
  botSkill?: SkillName;
  /** called when the last human has left */
  onEmpty?: () => void;
}

interface Seat {
  conn: Connection;
  slot: number;
  ready: boolean;
  /** a human is playing this ship in the running match */
  active: boolean;
  /** inputs received for ticks the server has not run yet */
  buffer: Map<number, number>;
  /** newest tick an input was received for, and that input (used when a tick's own input is missing) */
  latestTick: number;
  latestInput: number;
  stats: { applied: number; substituted: number; late: number };
}

/**
 * One match room. It owns no timers and no sockets: the host calls `tick()` 40 times a second and hands new
 * connections to `connect()`, so the whole thing runs the same under a real server and in tests.
 *
 * Seats are filled by humans. A match starts when every seat is filled and ready, when the host says `go`, or when the
 * fill timer runs out; empty seats are played by bots. A human can join a running match by taking over a bot's seat,
 * and when a human leaves a bot takes the ship over. The room closes when the last human has gone.
 */
export class Room {
  world: World | null = null;
  config: MatchConfig | null = null;
  readonly seats: Array<Seat | null>;
  readonly code: string;
  readonly public: boolean;
  private bots: Array<BotState | null>;
  private applied: number[];
  private opts: Required<Omit<RoomOptions, "onEmpty" | "code" | "public">> & Pick<RoomOptions, "onEmpty">;
  readonly fill: FillMode;
  private fillTicks = 0;
  private fillExpired = false;
  private goNow = false;
  matches = 0;

  constructor(o: RoomOptions) {
    this.code = o.code ?? "";
    this.public = o.public ?? false;
    this.opts = {
      seed: () => (Math.random() * 4294967296) >>> 0, snapshotEvery: 2, rematchAfterTicks: 200, maxAhead: 120, fillAfterTicks: 0, fill: "auto", persistent: false,
      botSkill: "normal", onEmpty: undefined,
      ...Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)), // an undefined option keeps its default
    } as typeof this.opts;
    this.fill = this.opts.fill;
    this.seats = new Array(o.ships).fill(null);
    this.bots = new Array(o.ships).fill(null);
    this.applied = new Array(o.ships).fill(0);
    if (this.opts.persistent) this.startMatch(); // all bots, until someone drops in
  }

  get have(): number { return this.seats.filter(Boolean).length; }
  get ships(): number { return this.opts.ships; }
  get level(): number { return this.opts.level; }
  get open(): boolean { return this.have < this.opts.ships; }
  /** the lowest seated slot may start the match early */
  get host(): number { return this.seats.findIndex(Boolean); }

  /** A new connection; it becomes a player when it sends `hello`. */
  connect(conn: Connection): void {
    conn.onMessage = (d) => this.onMessage(conn, d);
    conn.onClose = () => this.onClose(conn);
  }

  private send(c: Connection, m: ControlMessage): void { c.send(encodeControl(m)); }
  private seatOf(c: Connection): Seat | undefined { return this.seats.find((s) => s?.conn === c) ?? undefined; }
  private newBot(): BotState { return createBot("hunter", this.opts.botSkill); }

  private onClose(conn: Connection): void {
    const seat = this.seatOf(conn);
    if (!seat) return;
    this.seats[seat.slot] = null;
    if (this.have === 0 && !this.opts.persistent) { this.world = null; this.opts.onEmpty?.(); return; }
    if (this.world) { if (seat.active) this.bots[seat.slot] = this.newBot(); } // a bot takes the ship over
    else this.broadcastWait();
  }

  private broadcastWait(): void {
    if (this.world) return;
    const timing = this.fill === "auto" && this.opts.fillAfterTicks > 0 && this.seats.some((s) => s?.ready);
    const fillMs = timing ? Math.max(0, (this.opts.fillAfterTicks - this.fillTicks) * 25) : null;
    for (const s of this.seats) if (s) this.send(s.conn, { type: "wait", have: this.have, ships: this.opts.ships, fillMs, host: this.host, fill: this.fill });
  }

  private onMessage(conn: Connection, d: Message): void {
    try {
      if (typeof d === "string") this.onControl(conn, decodeControl(d));
      else if (packetType(d) === Packet.Input) this.onInput(conn, d);
    } catch { /* malformed message from a client: ignore it */ }
  }

  private onControl(conn: Connection, m: ControlMessage): void {
    const seat = this.seatOf(conn);
    switch (m.type) {
      case "hello": {
        if (seat) return;
        if (m.protocol !== PROTOCOL_VERSION) { this.send(conn, { type: "error", message: "protocol mismatch" }); conn.close(); return; }
        const slot = this.pickSlot();
        if (slot < 0) { this.send(conn, { type: "error", message: "room full" }); conn.close(); return; }
        this.seats[slot] = { conn, slot, ready: false, active: false, buffer: new Map(), latestTick: -1, latestInput: 0, stats: { applied: 0, substituted: 0, late: 0 } };
        this.send(conn, { type: "welcome", protocol: PROTOCOL_VERSION, slot, ships: this.opts.ships, level: this.opts.level, room: this.code });
        this.broadcastWait();
        break;
      }
      case "ready":
        if (!seat) break;
        seat.ready = true;
        if (this.world) this.activate(seat); else { this.broadcastWait(); this.maybeStart(); }
        break;
      case "go":
        if (seat && seat.slot === this.host && !this.world && this.fill !== "none") { this.goNow = true; this.maybeStart(); }
        break;
      case "ping": this.send(conn, { type: "pong", t: m.t, tick: this.world?.tick ?? 0 }); break;
      case "bye": conn.close(); break;
      default: break;
    }
  }

  private onInput(conn: Connection, d: Uint8Array): void {
    const seat = this.seatOf(conn);
    if (!seat) return;
    const p = decodeInputPacket(d);
    const now = this.world?.tick ?? 0;
    p.inputs.forEach((b, i) => {
      const t = p.firstTick + i;
      if (t < now) { if (i === p.inputs.length - 1) seat.stats.late++; return; }
      if (t > now + this.opts.maxAhead) return;
      seat.buffer.set(t, b);
      if (t > seat.latestTick) { seat.latestTick = t; seat.latestInput = b; }
    });
  }

  /** A free seat; in a running match one whose ship is still alive (most lives first), since a dead ship is no fun. */
  private pickSlot(): number {
    const free = this.seats.map((s, i) => (s ? -1 : i)).filter((i) => i >= 0);
    if (!this.world || free.length === 0) return free[0] ?? -1;
    const w = this.world;
    free.sort((a, b) => Number(w.ships[a].out) - Number(w.ships[b].out) || w.ships[b].lives - w.ships[a].lives || a - b);
    return free[0];
  }

  /** Start the first match once everyone present is ready and the room is full, the host said go, or the fill timer ran out. */
  private maybeStart(): void {
    if (this.world) return;
    const present = this.seats.filter((s): s is Seat => !!s);
    if (present.length === 0 || present.some((s) => !s.ready)) return;
    if (present.length === this.opts.ships || this.goNow || this.fillExpired) this.startMatch();
  }

  private botFlags(): boolean[] { return this.seats.map((s) => !s?.active); }

  private startMatch(): void {
    const n = this.opts.ships;
    const config: MatchConfig = { level: this.opts.level, ships: n, spawns: Array.from({ length: n }, (_, i) => i), seed: this.opts.seed(), tunables: createTunables() };
    this.config = config;
    this.world = this.opts.makeWorld(config);
    this.applied.fill(0);
    this.matches++;
    this.goNow = false; this.fillExpired = false; this.fillTicks = 0;
    for (let i = 0; i < n; i++) {
      const s = this.seats[i];
      s?.buffer.clear();
      if (s) { s.latestTick = -1; s.latestInput = 0; s.active = s.ready; }
      this.bots[i] = s?.active ? null : this.newBot();
    }
    const bots = this.botFlags();
    for (const s of this.seats) if (s?.active) this.send(s.conn, { type: "start", config, tick: 0, bots });
  }

  /** A human who became ready while a match runs takes over a bot's ship. */
  private activate(seat: Seat): void {
    if (!this.world || !this.config || seat.active) return;
    seat.active = true; seat.buffer.clear(); seat.latestTick = -1; seat.latestInput = 0;
    this.bots[seat.slot] = null;
    this.send(seat.conn, { type: "start", config: this.config, tick: this.world.tick, bots: this.botFlags() });
  }

  /** Advance by one tick (call at 40 Hz). */
  tick(): void {
    const w = this.world;
    if (!w) {
      if (this.fill === "auto" && this.opts.fillAfterTicks > 0 && !this.fillExpired && this.seats.some((s) => s?.ready)) {
        if (++this.fillTicks >= this.opts.fillAfterTicks) { this.fillExpired = true; this.maybeStart(); }
        else if (this.fillTicks % 40 === 0) this.broadcastWait();
      }
      return;
    }
    if (this.opts.persistent && !this.seats.some((s) => s?.active)) return; // nobody is watching: stand still
    const t = w.tick;
    const inputs = this.seats.map((s, i) => {
      if (!s?.active) { const b = this.bots[i]; return b && !w.ships[i].out ? botInput(w, i, b) : 0; }
      const b = s.buffer.get(t);
      s.buffer.delete(t);
      if (b !== undefined) { s.stats.applied++; return b; }
      s.stats.substituted++;
      return s.latestTick >= 0 ? s.latestInput : 0; // keep holding the last known input
    });
    step(w, inputs);
    this.applied = inputs;
    if (w.tick % this.opts.snapshotEvery === 0) this.broadcastSnapshot(w);
    if (w.over && w.overTick >= this.opts.rematchAfterTicks) this.startMatch();
  }

  private broadcastSnapshot(w: World): void {
    const bytes = encodeSnapshotFrame({
      tick: w.tick, ackTicks: this.seats.map((s) => Math.max(0, s?.latestTick ?? 0)), inputs: this.applied, world: encodeWorld(w),
    });
    for (const s of this.seats) if (s?.active) s.conn.send(bytes);
  }
}
