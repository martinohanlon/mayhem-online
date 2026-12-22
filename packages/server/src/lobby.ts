import { MatchConfig, SkillName, World } from "@mayhem/core";
import { Connection, ControlMessage, FillMode, Message, PROTOCOL_VERSION, decodeControl, encodeControl } from "@mayhem/shared";
import { Room } from "./room";

export interface LobbyOptions {
  makeWorld: (c: MatchConfig) => World;
  /** number of levels available */
  levels?: number;
  maxRooms?: number;
  /** see RoomOptions.fillAfterTicks */
  fillAfterTicks?: number;
  botSkill?: SkillName;
  seed?: () => number;
  /** room code generator (tests pass a fixed one) */
  makeCode?: () => string;
  /** an always-on public room, joined with mode "arena" (code ARENA): 4 ships on this level, a match always running */
  arena?: { level: number } | null;
}

const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ"; // no I or O: they look like 1 and 0
const randomCode = (): string => Array.from({ length: 4 }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join("");
const clamp = (v: unknown, lo: number, hi: number, dflt: number): number => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : dflt);

/** Finds or makes the room for each new connection: quick-match, create a private room, or join by code. */
export class Lobby {
  readonly rooms = new Map<string, Room>();
  private o: Required<Omit<LobbyOptions, "botSkill" | "seed" | "arena">> & Pick<LobbyOptions, "botSkill" | "seed" | "arena">;
  private arena: Room | null = null;

  constructor(o: LobbyOptions) {
    this.o = { levels: 6, maxRooms: 100, fillAfterTicks: 400, makeCode: randomCode, ...o };
    if (o.arena) {
      this.arena = new Room({ code: "ARENA", public: false, persistent: true, ships: 4, level: o.arena.level, makeWorld: o.makeWorld, botSkill: o.botSkill, seed: o.seed });
      this.rooms.set("ARENA", this.arena);
    }
  }

  connect(conn: Connection): void {
    conn.onMessage = (d) => this.first(conn, d);
  }

  private fail(conn: Connection, message: string): void {
    conn.send(encodeControl({ type: "error", message }));
    conn.close();
  }

  private first(conn: Connection, d: Message): void {
    if (typeof d !== "string") return;
    let m: ControlMessage;
    try { m = decodeControl(d); } catch { return; }
    if (m.type !== "hello") return;
    if (m.protocol !== PROTOCOL_VERSION) return this.fail(conn, "protocol mismatch");
    const room = this.route(conn, m);
    if (!room) return;
    room.connect(conn);
    conn.onMessage?.(d); // let the room seat the player
  }

  private route(conn: Connection, m: Extract<ControlMessage, { type: "hello" }>): Room | null {
    const ships = clamp(m.ships, 2, 4, 2), level = clamp(m.level, 1, this.o.levels, 1);
    const fill: FillMode = m.fill === "auto" || m.fill === "host" || m.fill === "none" ? m.fill : m.mode === "create" ? "host" : "auto";
    if (m.mode === "arena") {
      if (!this.arena) { this.fail(conn, "no arena on this server"); return null; }
      if (!this.arena.open) { this.fail(conn, "arena full"); return null; }
      return this.arena;
    }
    if (m.mode === "join") {
      const room = this.rooms.get(String(m.room ?? "").toUpperCase());
      if (!room) { this.fail(conn, "room not found"); return null; }
      if (!room.open) { this.fail(conn, "room full"); return null; }
      return room;
    }
    if (m.mode !== "create") { // quick-match: the fullest open public room asking for the same game
      let best: Room | null = null;
      for (const r of this.rooms.values()) if (r.public && r.open && r.ships === ships && r.level === level && r.fill === fill && (!best || r.have > best.have)) best = r;
      if (best) return best;
    }
    if (this.rooms.size >= this.o.maxRooms) { this.fail(conn, "server full"); return null; }
    let code = this.o.makeCode();
    while (this.rooms.has(code)) code = this.o.makeCode();
    const room = new Room({
      code, public: m.mode !== "create", fill, ships, level, makeWorld: this.o.makeWorld, fillAfterTicks: this.o.fillAfterTicks,
      botSkill: this.o.botSkill, seed: this.o.seed, onEmpty: () => { this.rooms.delete(code); },
    });
    this.rooms.set(code, room);
    return room;
  }

  /** Advance every room by one tick (call at 40 Hz). */
  tick(): void { for (const r of this.rooms.values()) r.tick(); }
}
