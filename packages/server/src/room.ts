import { BotState, MatchConfig, World, botInput, createBot, createTunables, encodeWorld, step } from "@mayhem/core";
import {
  Connection, ControlMessage, GameSettings, Message, PROTOCOL_VERSION, Packet, decodeControl, decodeInputPacket, encodeControl,
  encodeSnapshotFrame, packetType,
} from "@mayhem/shared";

export interface RoomOptions {
  code?: string;
  /** the game's rules and seat types. Level 0 = random: a new level for every match */
  settings: GameSettings;
  /** how many levels exist (random and rotating pick from 1..levels) */
  levels?: number;
  /** pick the next level in order (1, 2, 3 ... then round again) instead of at random or a fixed one; the arena does this */
  rotate?: boolean;
  /** [0,1) for picking a random level */
  random?: () => number;
  makeWorld: (c: MatchConfig) => World;
  seed?: () => number;
  /** ticks between snapshots (2 = 20 Hz) */
  snapshotEvery?: number;
  /** a finished match restarts this many ticks after it ended (200 = 5 s) */
  rematchAfterTicks?: number;
  /** a human who sends no turn, thrust, fire or shield for this many ticks while their ship is alive in a running match is removed (0 = never) */
  idleKickTicks?: number;
  /** the warning starts this many ticks before the removal */
  idleWarnTicks?: number;
  /** inputs more than this many ticks ahead of the server are ignored */
  maxAhead?: number;
  /** always-on: starts at once with bots, never closes, and stands still while no human is in it */
  persistent?: boolean;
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
  /** consecutive ticks with no input while the ship was alive in a running match, and whether the warning is showing */
  idleTicks: number;
  idleWarned: boolean;
}

/**
 * One match room. It owns no timers and no sockets: the host calls `tick()` 40 times a second and hands new
 * connections to `connect()`, so the whole thing runs the same under a real server and in tests.
 *
 * Each seat has a type (human, bot, any). The host (the lowest seated slot) starts the game with `go` once every human
 * seat is filled and everyone present is ready; seats nobody holds are played by bots. After it starts a person can
 * only take a seat of type `any` (over from its bot), and when a human leaves a bot takes the ship over. The room closes
 * when the last human has gone.
 */
export class Room {
  world: World | null = null;
  config: MatchConfig | null = null;
  readonly seats: Array<Seat | null>;
  readonly code: string;
  readonly settings: GameSettings;
  private bots: Array<BotState | null>;
  private applied: number[];
  private opts: Required<Omit<RoomOptions, "onEmpty" | "code" | "settings">> & Pick<RoomOptions, "onEmpty">;
  private goNow = false;
  private currentLevel = 1;
  matches = 0;

  constructor(o: RoomOptions) {
    this.code = o.code ?? "";
    this.settings = { ...o.settings };
    this.opts = {
      seed: () => (Math.random() * 4294967296) >>> 0, snapshotEvery: 2, rematchAfterTicks: 200, maxAhead: 120, idleKickTicks: 0, idleWarnTicks: 600, persistent: false, onEmpty: undefined,
      levels: 6, rotate: false, random: Math.random,
      ...Object.fromEntries(Object.entries(o).filter(([k, v]) => v !== undefined && k !== "settings" && k !== "code")), // an undefined option keeps its default
    } as typeof this.opts;
    const n = this.settings.seats.length;
    this.currentLevel = this.settings.level > 0 ? this.settings.level : this.randomLevel(0); // the level of the match now or next
    this.seats = new Array(n).fill(null);
    this.bots = new Array(n).fill(null);
    this.applied = new Array(n).fill(0);
    if (this.opts.persistent) this.startMatch(); // all bots, until someone drops in
  }

  get have(): number { return this.seats.filter(Boolean).length; }
  get ships(): number { return this.settings.seats.length; }
  /** the level of the running match, or of the one that will start */
  get level(): number { return this.currentLevel; }
  /** a level other than `not` (when there is a choice) */
  private randomLevel(not: number): number {
    const n = this.opts.levels;
    let l = 1 + Math.floor(this.opts.random() * n);
    if (l === not && n > 1) l = (l % n) + 1;
    return l;
  }
  /** the level for match number `this.matches` (0-based): the first uses the one chosen at creation, later ones change if asked to */
  private nextLevel(): number {
    if (this.matches === 0) return this.currentLevel;
    if (this.opts.rotate) return (this.currentLevel % this.opts.levels) + 1;
    return this.settings.level > 0 ? this.currentLevel : this.randomLevel(this.currentLevel);
  }
  /** a person could take a seat right now */
  get open(): boolean { return this.pickSlot() >= 0; }
  get started(): boolean { return this.world !== null; }
  /** the lowest seated slot is the host: it starts the game */
  get host(): number { return this.seats.findIndex(Boolean); }
  /** seats a person can take (human and any) */
  get need(): number { return this.settings.seats.filter((t) => t !== "bot").length; }
  private get humansFilled(): boolean { return this.settings.seats.every((t, i) => t !== "human" || !!this.seats[i]); }
  /** every human seat is filled and everyone present is ready, so the host may start */
  get canStart(): boolean {
    const present = this.seats.filter((s): s is Seat => !!s);
    return !this.world && present.length > 0 && this.humansFilled && present.every((s) => s.ready);
  }

  /** A new connection; it becomes a player when it sends `hello`. */
  connect(conn: Connection): void {
    conn.onMessage = (d) => this.onMessage(conn, d);
    conn.onClose = () => this.onClose(conn);
  }

  private send(c: Connection, m: ControlMessage): void { c.send(encodeControl(m)); }
  private seatOf(c: Connection): Seat | undefined { return this.seats.find((s) => s?.conn === c) ?? undefined; }
  private newBot(): BotState { return createBot("hunter", this.settings.skill); }

  private onClose(conn: Connection): void {
    const seat = this.seatOf(conn);
    if (!seat) return;
    this.seats[seat.slot] = null;
    if (!this.humansFilled) this.goNow = false;
    if (this.have === 0 && !this.opts.persistent) { this.world = null; this.opts.onEmpty?.(); return; }
    if (this.world) { if (seat.active) { this.bots[seat.slot] = this.newBot(); this.broadcastWho(); } } // a bot takes the ship over
    else this.broadcastWait();
  }

  private broadcastWait(): void {
    if (this.world) return;
    const m: ControlMessage = {
      type: "wait", seats: this.settings.seats, filled: this.seats.map(Boolean), have: this.have, need: this.need, host: this.host, canStart: this.canStart,
    };
    for (const s of this.seats) if (s) this.send(s.conn, m);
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
        if (slot < 0) { this.send(conn, { type: "error", message: this.world ? "game already started" : "room full" }); conn.close(); return; }
        this.seats[slot] = { conn, slot, ready: false, active: false, buffer: new Map(), latestTick: -1, latestInput: 0, stats: { applied: 0, substituted: 0, late: 0 }, idleTicks: 0, idleWarned: false };
        this.send(conn, { type: "welcome", protocol: PROTOCOL_VERSION, slot, ships: this.ships, level: this.level, room: this.code, seats: this.settings.seats });
        this.broadcastWait();
        break;
      }
      case "ready":
        if (!seat) break;
        seat.ready = true;
        if (this.world) this.activate(seat); else { this.broadcastWait(); this.maybeStart(); }
        break;
      case "go":
        if (seat && seat.slot === this.host && !this.world && this.humansFilled) { this.goNow = true; this.maybeStart(); }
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

  /**
   * A free seat a person may take. Before the game starts: human seats first, then any. Once it runs: only `any` seats,
   * the one whose ship is still alive with the most lives first, since a dead ship is no fun. -1 if there is none.
   */
  private pickSlot(): number {
    const w = this.world, types = this.settings.seats;
    const free = this.seats.map((s, i) => (s || types[i] === "bot" || (w && types[i] !== "any") ? -1 : i)).filter((i) => i >= 0);
    if (!w) return free.sort((a, b) => Number(types[a] === "any") - Number(types[b] === "any") || a - b)[0] ?? -1;
    free.sort((a, b) => Number(w.ships[a].out) - Number(w.ships[b].out) || w.ships[b].lives - w.ships[a].lives || a - b);
    return free[0] ?? -1;
  }

  /** Start the first match when the host has said go and every human seat is filled and everyone present is ready. */
  private maybeStart(): void {
    if (this.canStart && this.goNow) this.startMatch();
  }

  private botFlags(): boolean[] { return this.seats.map((s) => !s?.active); }
  /** tell the people in the match who is a person now (someone joined or left mid-match) */
  private broadcastWho(): void {
    const m: ControlMessage = { type: "who", bots: this.botFlags() };
    for (const s of this.seats) if (s?.active) this.send(s.conn, m);
  }

  private startMatch(): void {
    const n = this.ships, g = this.settings;
    this.currentLevel = this.nextLevel();
    const tunables = createTunables();
    tunables.startLives = g.lives; tunables.wallCollision = g.wallCollision; tunables.timeLimitTicks = g.minutes * 60 * 40;
    const config: MatchConfig = { level: this.level, ships: n, spawns: Array.from({ length: n }, (_, i) => i), seed: this.opts.seed(), tunables };
    this.config = config;
    this.world = this.opts.makeWorld(config);
    this.applied.fill(0);
    this.matches++;
    this.goNow = false;
    for (let i = 0; i < n; i++) {
      const s = this.seats[i];
      s?.buffer.clear();
      if (s) { s.latestTick = -1; s.latestInput = 0; s.idleTicks = 0; s.idleWarned = false; s.active = s.ready; }
      this.bots[i] = s?.active ? null : this.newBot();
    }
    const bots = this.botFlags();
    for (const s of this.seats) if (s?.active) this.send(s.conn, { type: "start", config, tick: 0, bots, rematchTicks: this.opts.rematchAfterTicks });
  }

  /** A human who became ready while a match runs takes over a bot's ship. */
  private activate(seat: Seat): void {
    if (!this.world || !this.config || seat.active) return;
    seat.active = true; seat.buffer.clear(); seat.latestTick = -1; seat.latestInput = 0;
    this.bots[seat.slot] = null;
    this.send(seat.conn, { type: "start", config: this.config, tick: this.world.tick, bots: this.botFlags(), rematchTicks: this.opts.rematchAfterTicks });
    this.broadcastWho(); // the others see someone arrive (the newcomer gets this too, which changes nothing)
  }

  /** Advance by one tick (call at 40 Hz). */
  tick(): void {
    const w = this.world;
    if (!w) return; // waiting in the lobby: nothing runs until the host starts
    if (this.opts.persistent && !this.seats.some((s) => s?.active)) return; // nobody is watching: stand still
    const t = w.tick;
    this.watchIdle(w, t); // before the inputs are taken out of the buffers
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

  /**
   * Idle watch (3.17). Only a human whose ship is alive in a running match counts: a dead ship, the game-over countdown and
   * the lobby never do. Any turn, thrust, fire or shield resets the clock; an input that did not arrive counts as none, so a
   * locked phone or a hidden tab is idle even though the server keeps repeating its last input.
   */
  private watchIdle(w: World, t: number): void {
    const limit = this.opts.idleKickTicks;
    if (limit <= 0) return;
    for (const s of [...this.seats]) {
      if (!s || !s.active) continue;
      const ship = w.ships[s.slot];
      if (w.over || ship.explode || ship.out) continue; // not counted, and not reset
      const b = s.buffer.get(t);
      if (b !== undefined && b !== 0) {
        s.idleTicks = 0;
        if (s.idleWarned) { s.idleWarned = false; this.send(s.conn, { type: "idle", seconds: 0 }); }
        continue;
      }
      s.idleTicks++;
      if (!s.idleWarned && s.idleTicks >= limit - this.opts.idleWarnTicks) {
        s.idleWarned = true;
        this.send(s.conn, { type: "idle", seconds: Math.ceil((limit - s.idleTicks) / 40) });
      }
      if (s.idleTicks >= limit) {
        this.send(s.conn, { type: "error", message: "Removed for inactivity" });
        s.conn.close();
        this.onClose(s.conn); // the seat goes and a bot takes the ship (the socket's own close event then finds no seat)
      }
    }
  }

  private broadcastSnapshot(w: World): void {
    const bytes = encodeSnapshotFrame({
      tick: w.tick, ackTicks: this.seats.map((s) => Math.max(0, s?.latestTick ?? 0)), inputs: this.applied, world: encodeWorld(w),
    });
    for (const s of this.seats) if (s?.active) s.conn.send(bytes);
  }
}
