import { describe, expect, it } from "vitest";
import { ClientSession, JoinRequest, linkRng, memoryPair, troubledConnection } from "@mayhem/shared";
import { Lobby } from "../src";
import { VirtualClock } from "./harness";
import { worldFromConfig } from "../../core/test/helpers";

/** A lobby with clients that join in different ways, on a virtual clock. */
function setup(opts: { fillAfterTicks?: number; codes?: string[]; maxRooms?: number; arena?: { level: number } } = {}) {
  const clock = new VirtualClock();
  const codes = opts.codes ?? ["AAAA", "BBBB", "CCCC", "DDDD"];
  const lobby = new Lobby({ makeWorld: worldFromConfig, fillAfterTicks: opts.fillAfterTicks ?? 400, makeCode: () => codes.shift() ?? "ZZZZ", seed: () => 3, maxRooms: opts.maxRooms, arena: opts.arena });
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
  return { lobby, join, run, clock, clients };
}

describe("lobby", () => {
  it("quick-match pairs two players in one room and starts straight away", () => {
    const t = setup();
    const a = t.join(), b = t.join();
    t.run(2500);
    expect(t.lobby.rooms.size).toBe(1);
    expect([a.state, b.state]).toEqual(["playing", "playing"]);
    expect([a.slot, b.slot]).toEqual([0, 1]);
    expect(a.room).toBe("AAAA");
    expect(a.bots).toEqual([false, false]);
  });

  it("a third quick-match player gets a new room; different settings never share a room", () => {
    const t = setup();
    t.join(); t.join(); const c = t.join(); const d = t.join({ level: 3 });
    t.run(1500);
    expect(t.lobby.rooms.size).toBe(3);
    expect(c.room).not.toBe("AAAA");
    expect(d.level).toBe(3);
    expect(d.room).not.toBe(c.room);
  });

  it("a lone player gets bots after the fill timer, and a second player can take a bot's seat mid-match", () => {
    const t = setup({ fillAfterTicks: 200 });
    const a = t.join({ ships: 3 });
    t.run(2000);
    expect(a.state).toBe("waiting");
    expect(a.waiting.fillAt).not.toBeNull();
    t.run(6000);
    expect(a.state).toBe("playing");
    expect(a.bots).toEqual([false, true, true]);
    const b = t.join({ ships: 3 });
    t.run(3000);
    expect(b.state).toBe("playing");
    expect(b.slot).toBe(1);
    expect(b.bots).toEqual([false, false, true]);
    expect(t.lobby.rooms.size).toBe(1);
    expect(t.lobby.rooms.get("AAAA")!.matches).toBe(1);
  });

  it("the host can start early with bots", () => {
    const t = setup({ fillAfterTicks: 100000 });
    const a = t.join({ ships: 4 }), b = t.join({ ships: 4 });
    t.run(2000);
    expect(a.state).toBe("waiting");
    expect(a.waiting).toMatchObject({ have: 2, ships: 4, host: 0 });
    b.startNow(); t.run(500);
    expect(b.state).toBe("waiting"); // only the host may start it
    a.startNow(); t.run(1500);
    expect([a.state, b.state]).toEqual(["playing", "playing"]);
    expect(a.bots).toEqual([false, false, true, true]);
  });

  it("private rooms are joined by code only", () => {
    const t = setup();
    const host = t.join({ mode: "create", ships: 2, level: 2 });
    const other = t.join({ ships: 2, level: 2 }); // quick-match must not land in a private room
    t.run(1000);
    expect(host.room).toBe("AAAA");
    expect(other.room).not.toBe("AAAA");
    const friend = t.join({ mode: "join", room: "aaaa" });
    t.run(2500);
    expect(friend.room).toBe("AAAA");
    expect([host.state, friend.state]).toEqual(["playing", "playing"]);
    expect(host.level).toBe(2);
  });

  it("tells a client why it could not join", () => {
    const t = setup({ maxRooms: 1 });
    const missing = t.join({ mode: "join", room: "NOPE" });
    const a = t.join({ mode: "create" }), b = t.join({ mode: "join", room: "AAAA" });
    const late = t.join({ mode: "join", room: "AAAA" });
    const another = t.join({ mode: "create" });
    t.run(2500);
    expect(missing.error).toBe("room not found");
    expect([a.state, b.state]).toEqual(["playing", "playing"]);
    expect(late.error).toBe("room full");
    expect(another.error).toBe("server full");
  });

  it("deletes a room when its last human leaves", () => {
    const t = setup();
    const a = t.join(), b = t.join();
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

  it("fill modes: auto counts down, host waits for Enter, none never starts with bots", () => {
    const t = setup({ fillAfterTicks: 200 });
    const auto = t.join({ ships: 3, fill: "auto" });
    const host = t.join({ ships: 3, fill: "host" });
    const none = t.join({ ships: 3, fill: "none" });
    t.run(12000);
    expect(auto.state).toBe("playing");
    expect(host.state).toBe("waiting");
    expect(host.waiting.fillAt).toBeNull();
    expect(host.waiting.fill).toBe("host");
    expect(none.state).toBe("waiting");
    none.startNow(); host.startNow(); t.run(1500);
    expect(host.state).toBe("playing"); expect(host.bots).toEqual([false, true, true]);
    expect(none.state).toBe("waiting"); // humans only: Enter does nothing
    expect(t.lobby.rooms.size).toBe(3); // the three modes never share a room
  });

  it("a created room defaults to host-starts, a quick-match room to auto", () => {
    const t = setup();
    const c = t.join({ mode: "create", ships: 4 }), q = t.join({ ships: 4 });
    t.run(1500);
    expect(c.waiting.fill).toBe("host");
    expect(q.waiting.fill).toBe("auto");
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

  it("quick-match never lands in the arena, and a server without one says so", () => {
    const t = setup({ arena: { level: 1 } });
    const q = t.join({ ships: 4 });
    t.run(500);
    expect(q.room).not.toBe("ARENA");
    const t2 = setup();
    const x = t2.join({ mode: "arena" });
    t2.run(300);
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
