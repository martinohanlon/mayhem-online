import { describe, expect, it } from "vitest";
import { ClientSession, GameSettings, JoinRequest, SeatType, linkRng, memoryPair, troubledConnection } from "@mayhem/shared";
import { Lobby } from "../src";
import { VirtualClock } from "./harness";
import { worldFromConfig } from "../../core/test/helpers";

/** A lobby with clients that join in different ways, on a virtual clock. */
function setup(opts: { codes?: string[]; maxRooms?: number; arena?: { level: number }; random?: () => number } = {}) {
  const clock = new VirtualClock();
  const codes = opts.codes ?? ["AAAA", "BBBB", "CCCC", "DDDD"];
  const lobby = new Lobby({ makeWorld: worldFromConfig, random: opts.random, makeCode: () => codes.shift() ?? "ZZZZ", seed: () => 3, maxRooms: opts.maxRooms, arena: opts.arena });
  const rng = linkRng(4);
  const clients: ClientSession[] = [];
  const join = (j: JoinRequest = {}, rtt = 40): ClientSession => {
    const [a, b] = memoryPair();
    const conn = troubledConnection(a, () => ({ delayMs: rtt / 2, jitterMs: 0, loss: 0 }), () => ({ delayMs: rtt / 2, jitterMs: 0, loss: 0 }), clock.schedule, rng);
    lobby.connect(b);
    const c = new ClientSession({ conn, makeWorld: worldFromConfig, prepare: () => {}, clock: () => clock.now, sampleInput: () => 0, join: j });
    clients.push(c);
    return c;
  };
  let nextS = 0, nextC = 0;
  const run = (ms: number) => {
    const end = clock.now + ms;
    while (clock.now < end) {
      clock.advanceTo(clock.now + Math.min(4, end - clock.now));
      while (nextS <= clock.now) { lobby.tick(); nextS += 25; }
      while (nextC <= clock.now) { for (const c of clients) c.update(); nextC += 16; }
    }
  };
  /** host a game: seat 0 is the host, the rest as given */
  const host = (seats: SeatType[], more: Partial<GameSettings> = {}, rtt = 40) => join({ mode: "create", settings: { seats: ["human", ...seats], ...more } }, rtt);
  const guest = (room: string, rtt = 40) => join({ mode: "join", room }, rtt);
  return { lobby, join, host, guest, run, clock, clients };
}

describe("lobby", () => {
  it("a hosted game waits for the host: a full room does not start by itself", () => {
    const t = setup();
    const a = t.host(["human"]), b = t.guest("AAAA");
    t.run(3000);
    expect([a.state, b.state]).toEqual(["waiting", "waiting"]);
    expect(a.waiting).toMatchObject({ have: 2, need: 2, host: 0, canStart: true, filled: [true, true], seats: ["human", "human"] });
    b.startNow(); t.run(500);
    expect(b.state).toBe("waiting"); // only the host may start it
    a.startNow(); t.run(1500);
    expect([a.state, b.state]).toEqual(["playing", "playing"]);
    expect([a.slot, b.slot]).toEqual([0, 1]);
    expect(a.bots).toEqual([false, false]);
  });

  it("the host cannot start while a human seat is empty", () => {
    const t = setup();
    const a = t.host(["human", "any"]);
    t.run(2000);
    expect(a.waiting).toMatchObject({ have: 1, need: 3, canStart: false });
    a.startNow(); t.run(1000);
    expect(a.state).toBe("waiting");
    const b = t.guest("AAAA"); // takes the free human seat (before the any seat)
    t.run(2000);
    expect(b.slot).toBe(1);
    expect(a.waiting.canStart).toBe(true);
    a.startNow(); t.run(1500);
    expect([a.state, b.state]).toEqual(["playing", "playing"]);
    expect(a.bots).toEqual([false, false, true]); // the empty any seat is a bot
  });

  it("bot seats are never taken by a person, and any seats are taken after human seats", () => {
    const t = setup();
    const a = t.host(["bot", "any", "human"]);
    const b = t.guest("AAAA"), c = t.guest("AAAA"), d = t.guest("AAAA");
    t.run(3000);
    expect(b.slot).toBe(3); // the human seat first
    expect(c.slot).toBe(2); // then the any seat
    expect(d.error).toBe("room full"); // a bot seat is not open
    a.startNow(); t.run(1500);
    expect(a.bots).toEqual([false, true, false, false]);
  });

  it("after the start only `any` seats can be taken, over from their bot", () => {
    const t = setup();
    const a = t.host(["any", "bot", "human"]);
    const b = t.guest("AAAA");
    t.run(2000);
    a.startNow(); t.run(1500);
    expect(a.bots).toEqual([false, true, true, false]);
    const late = t.guest("AAAA");
    t.run(2500);
    expect(late.state).toBe("playing");
    expect(late.slot).toBe(1); // the any seat
    expect(late.bots).toEqual([false, false, true, false]);
    const another = t.guest("AAAA");
    t.run(500);
    expect(another.error).toBe("game already started"); // bot seat and human seat stay as they are
    b.close(); t.run(300);
    const rejoin = t.guest("AAAA");
    t.run(500);
    expect(rejoin.error).toBe("game already started"); // a human seat is not retaken once the game runs
  });

  it("the game's rules reach the match: lives, wall collision, timed game, bot skill, level", () => {
    const t = setup();
    const a = t.host([], { lives: 3, wallCollision: false, minutes: 5, level: 4, skill: "hard" });
    t.run(1500);
    a.startNow(); t.run(1500);
    const room = t.lobby.rooms.get("AAAA")!;
    const tun = room.config!.tunables;
    expect([tun.startLives, tun.wallCollision, tun.timeLimitTicks]).toEqual([3, false, 5 * 60 * 40]);
    expect(tun.smartRespawn).toBe(true); // matches use the respawn rule of ADR 0017
    expect(room.settings.skill).toBe("hard");
    expect(a.level).toBe(4);
  });

  it("random level is picked by the server; a lives game by default", () => {
    const t = setup({ random: () => 0.5 });
    const a = t.host([], { level: 0 });
    t.run(1500);
    expect(a.level).toBe(4); // 1 + floor(0.5 * 6)
    a.startNow(); t.run(1500);
    expect(t.lobby.rooms.get("AAAA")!.config!.tunables.timeLimitTicks).toBe(0);
  });

  it("clamps what a client asks for", () => {
    const t = setup();
    const a = t.join({ mode: "create", settings: { seats: ["bot", "weird", "any", "any", "any", "any"] as never, lives: 99, minutes: 7, level: 99, skill: "godlike" as never } });
    t.run(1500);
    const s = t.lobby.rooms.get("AAAA")!.settings;
    expect(s.seats).toEqual(["human", "any", "any", "any"]); // 4 seats at most, the host's seat is human
    expect([s.lives, s.minutes, s.level, s.skill]).toEqual([19, 0, 6, "normal"]);
    expect(a.state).toBe("waiting");
  });

  it("there is no quick-match: a hello must say create, join or arena", () => {
    const t = setup();
    const q = t.join({ mode: "quick" as never }); // the old quick-match request
    t.run(500);
    expect(q.error).toBe("say whether to create or join a game");
    expect(t.lobby.rooms.size).toBe(0);
  });

  it("tells a client why it could not join", () => {
    const t = setup({ maxRooms: 1 });
    const missing = t.join({ mode: "join", room: "NOPE" });
    const a = t.host(["human"]), b = t.guest("AAAA");
    const late = t.guest("AAAA");
    const another = t.host([]);
    t.run(2500);
    expect(missing.error).toBe("room not found");
    expect([a.state, b.state]).toEqual(["waiting", "waiting"]);
    expect(late.error).toBe("room full");
    expect(another.error).toBe("server full");
  });

  it("deletes a room when its last human leaves", () => {
    const t = setup();
    const a = t.host(["human"]), b = t.guest("AAAA");
    t.run(2000);
    a.close(); t.run(200);
    expect(t.lobby.rooms.size).toBe(1);
    b.close(); t.run(200);
    expect(t.lobby.rooms.size).toBe(0);
  });

  it("ignores junk before hello", () => {
    const t = setup();
    const [a, b] = memoryPair();
    t.lobby.connect(b);
    a.send("nope"); a.send(new Uint8Array([1, 2])); a.send(JSON.stringify({ type: "ping", t: 1 }));
    t.run(100);
    expect(t.lobby.rooms.size).toBe(0);
  });

  it("the arena's bots play at the skill the server gives it", () => {
    const lobby = new Lobby({ makeWorld: worldFromConfig, arena: { level: 1 }, botSkill: "easy" });
    expect(lobby.rooms.get("ARENA")!.settings.skill).toBe("easy");
  });

  it("the arena's match length and seat count are settings, and default to 5 minutes and 4 seats", () => {
    const def = new Lobby({ makeWorld: worldFromConfig, arena: { level: 1 } }).rooms.get("ARENA")!;
    expect(def.settings.seats.length).toBe(4);
    expect(def.world!.tunables.timeLimitTicks).toBe(5 * 60 * 40);
    const custom = new Lobby({ makeWorld: worldFromConfig, arena: { level: 1, minutes: 2, seats: 3 } }).rooms.get("ARENA")!;
    expect(custom.settings.seats.length).toBe(3);
    expect(custom.world!.tunables.timeLimitTicks).toBe(2 * 60 * 40);
  });

  it("the arena is always on: a match is running with bots before anyone arrives, and standing still until someone does", () => {
    const t = setup({ arena: { level: 2 } });
    const arena = t.lobby.rooms.get("ARENA")!;
    expect(arena.world).not.toBeNull();
    expect(arena.world!.tick).toBe(0);
    t.run(2000);
    expect(arena.world!.tick).toBe(0); // paused with nobody in it
    const a = t.join({ mode: "arena" });
    t.run(2500);
    expect(a.state).toBe("playing");
    expect(a.room).toBe("ARENA");
    expect(a.level).toBe(2);
    expect(a.bots.filter(Boolean).length).toBe(3);
    expect(arena.world!.tick).toBeGreaterThan(40);
    const b = t.join({ mode: "arena" });
    t.run(2500);
    expect(b.state).toBe("playing");
    expect(b.slot).not.toBe(a.slot);
    expect(b.world!.tick).toBeGreaterThan(40);
    a.close(); b.close(); t.run(200);
    expect(t.lobby.rooms.has("ARENA")).toBe(true); // it never closes
    const frozen = arena.world!.tick;
    t.run(1000);
    expect(arena.world!.tick).toBe(frozen);
    const c = t.join({ mode: "arena" });
    t.run(2500);
    expect(c.state).toBe("playing"); // and picks up where it was
    expect(arena.matches).toBe(1);
  });

  it("the arena is a rolling 5 minute timed game, and the map changes every match", () => {
    const t = setup({ arena: { level: 5 } });
    const arena = t.lobby.rooms.get("ARENA")!;
    const a = t.join({ mode: "arena" });
    t.run(2500);
    expect(a.level).toBe(5);
    expect(arena.config!.tunables.timeLimitTicks).toBe(5 * 60 * 40);
    expect(arena.config!.tunables.smartRespawn).toBe(true);
    const levels = [a.level];
    for (let i = 0; i < 2; i++) {
      arena.world!.over = true; arena.world!.winner = 0; arena.world!.overTick = 0;
      t.run(200 * 25 + 2500); // the rematch delay, then the client loads the new level and starts
      levels.push(a.level);
      expect(a.state).toBe("playing");
      expect(a.world!.over).toBe(false);
      expect(arena.config!.level).toBe(a.level);
    }
    expect(levels).toEqual([5, 6, 1]); // in order, then round again
    expect(arena.matches).toBe(3);
  });

  it("a client waits for the new level to load before it plays the next match", async () => {
    const t = setup({ arena: { level: 1 } });
    const loaded: number[] = [];
    let release: () => void = () => {};
    const [x, y] = memoryPair();
    t.lobby.connect(y);
    const c = new ClientSession({ conn: x, makeWorld: worldFromConfig, prepare: (l) => { loaded.push(l); return loaded.length === 1 ? undefined : new Promise<void>((r) => { release = r; }); }, clock: () => t.clock.now, sampleInput: () => 0, join: { mode: "arena" } });
    t.clients.push(c);
    t.run(2500);
    const arena = t.lobby.rooms.get("ARENA")!;
    arena.world!.over = true; arena.world!.winner = 0; arena.world!.overTick = 0;
    t.run(200 * 25 + 1500);
    expect(loaded).toEqual([1, 2]);
    expect(c.loading).toBe(true);
    const before = c.world!.tick, snaps = c.snapshots;
    t.run(500);
    expect([c.world!.tick, c.snapshots]).toEqual([before, snaps]); // frozen while loading
    release(); await Promise.resolve(); await Promise.resolve();
    t.run(1500);
    expect(c.loading).toBe(false);
    expect(c.level).toBe(2);
    expect(c.world!.tick).toBeGreaterThan(0);
  });

  it("a hosted game keeps its level, unless it is set to random: then every match gets another", () => {
    const t = setup({ random: () => 0 });
    const fixed = t.host([], { level: 3 });
    t.run(1500); fixed.startNow(); t.run(1500);
    const room = t.lobby.rooms.get("AAAA")!;
    room.world!.over = true; room.world!.overTick = 0; t.run(200 * 25 + 2500);
    expect([room.matches, room.level, fixed.level]).toEqual([2, 3, 3]);
    const rnd = t.host([], { level: 0 });
    t.run(1500); rnd.startNow(); t.run(1500);
    const r2 = t.lobby.rooms.get("BBBB")!;
    expect(rnd.level).toBe(1); // random() = 0 picks level 1
    r2.world!.over = true; r2.world!.overTick = 0; t.run(200 * 25 + 2500);
    expect(r2.matches).toBe(2);
    expect(r2.level).toBe(2); // never the same one twice in a row
    expect(rnd.level).toBe(2);
  });

  it("a server without an arena says so", () => {
    const t = setup();
    const x = t.join({ mode: "arena" });
    t.run(300);
    expect(x.error).toBe("no arena on this server");
  });

  it("a newcomer to a running match gets a ship that is still alive", () => {
    const t = setup({ arena: { level: 1 } });
    const arena = t.lobby.rooms.get("ARENA")!;
    const w = arena.world!;
    w.ships[0].out = true; w.ships[1].lives = 1; w.ships[2].lives = 5; w.ships[3].lives = 3;
    const a = t.join({ mode: "arena" });
    t.run(2500);
    expect(a.slot).toBe(2); // most lives among the living
  });
});
