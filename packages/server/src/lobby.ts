import { MatchConfig, SkillName, World } from "@mayhem/core";
import { Connection, ControlMessage, Message, PROTOCOL_VERSION, decodeControl, encodeControl, normalizeSettings } from "@mayhem/shared";
import { Room } from "./room";

export interface LobbyOptions {
  makeWorld: (c: MatchConfig) => World;
  /** number of levels available */
  levels?: number;
  maxRooms?: number;
  /** bot skill in the arena (hosted games choose their own) */
  botSkill?: SkillName;
  seed?: () => number;
  /** room code generator (tests pass a fixed one) */
  makeCode?: () => string;
  /** picks a random level for "random": returns [0,1) */
  random?: () => number;
  /** an always-on public room, joined with mode "arena" (code ARENA): 4 ships on this level, a match always running, 5 minutes each, the map changing every match */
  arena?: { level: number } | null;
}

const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ"; // no I or O: they look like 1 and 0
const randomCode = (): string => Array.from({ length: 4 }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join("");

/** Makes the room for each new connection: create a hosted game, join one by its code, or drop into the arena. */
export class Lobby {
  readonly rooms = new Map<string, Room>();
  private o: Required<Omit<LobbyOptions, "botSkill" | "seed" | "arena">> & Pick<LobbyOptions, "botSkill" | "seed" | "arena">;
  private arena: Room | null = null;

  constructor(o: LobbyOptions) {
    this.o = { levels: 6, maxRooms: 100, makeCode: randomCode, random: Math.random, ...Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) } as typeof this.o; // an undefined option keeps its default
    if (o.arena) {
      const settings = normalizeSettings({ seats: ["human", "any", "any", "any"], level: o.arena.level, skill: o.botSkill }, this.o.levels);
      settings.seats[0] = "any";
      settings.minutes = 5; // a rolling 5 minute timed game; the map changes every match
      this.arena = new Room({ code: "ARENA", persistent: true, rotate: true, levels: this.o.levels, settings, makeWorld: o.makeWorld, seed: o.seed });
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
    if (m.mode === "arena") {
      if (!this.arena) { this.fail(conn, "no arena on this server"); return null; }
      if (!this.arena.open) { this.fail(conn, "arena full"); return null; }
      return this.arena;
    }
    if (m.mode === "join") {
      const room = this.rooms.get(String(m.room ?? "").toUpperCase());
      if (!room) { this.fail(conn, "room not found"); return null; }
      if (!room.open) { this.fail(conn, room.started ? "game already started" : "room full"); return null; }
      return room;
    }
    if (m.mode !== "create") { this.fail(conn, "say whether to create or join a game"); return null; }
    if (this.rooms.size >= this.o.maxRooms) { this.fail(conn, "server full"); return null; }
    const settings = normalizeSettings(m.settings, this.o.levels);
    let code = this.o.makeCode();
    while (this.rooms.has(code)) code = this.o.makeCode();
    const room = new Room({ code, settings, levels: this.o.levels, random: this.o.random, makeWorld: this.o.makeWorld, seed: this.o.seed, onEmpty: () => { this.rooms.delete(code); } });
    this.rooms.set(code, room);
    return room;
  }

  /** Advance every room by one tick (call at 40 Hz). */
  tick(): void { for (const r of this.rooms.values()) r.tick(); }
}
