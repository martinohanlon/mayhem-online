import { describe, expect, it } from "vitest";
import { Input, hashWorld } from "@mayhem/core";
import { ClientSession, Connection, PROTOCOL_VERSION, decodeControl, encodeControl, encodeInputPacket, memoryPair } from "@mayhem/shared";
import { Room } from "../src";
import { SeatType, normalizeSettings } from "@mayhem/shared";
import { link, makeGame } from "./harness";
import { worldFromConfig } from "../../core/test/helpers";

const roomOf = (seats: SeatType[] = ["human", "any"]) => new Room({ settings: normalizeSettings({ seats, level: 1 }), makeWorld: worldFromConfig });
const tap = (t: number) => (Math.floor(t / 50) % 3 === 0 ? Input.THRUST : 0) | (Math.floor(t / 37) % 2 ? Input.LEFT : Input.RIGHT) | (t % 20 === 0 ? Input.FIRE : 0);

describe("room", () => {
  it("seats players, waits for ready, starts a match, and ignores a third player", () => {
    const g = makeGame(2, link(0));
    g.run(2000);
    expect(g.clients.map((c) => c.state)).toEqual(["playing", "playing"]);
    expect(g.clients.map((c) => c.slot)).toEqual([0, 1]);
    expect(g.room.matches).toBe(1);
    const [a, b] = memoryPair();
    const msgs: string[] = [];
    b.onMessage = (d) => { if (typeof d === "string") msgs.push(d); };
    g.room.connect(a);
    b.send(encodeControl({ type: "hello", protocol: PROTOCOL_VERSION }));
    expect(msgs.map((m) => decodeControl(m).type)).toContain("error");
  });

  it("rejects a client with the wrong protocol version", () => {
    const room = roomOf();
    const [a, b] = memoryPair();
    const got: string[] = [];
    b.onMessage = (d) => { if (typeof d === "string") got.push(decodeControl(d).type); };
    room.connect(a);
    b.send(encodeControl({ type: "hello", protocol: 999 }));
    expect(got).toEqual(["error"]);
    expect(room.have).toBe(0);
  });

  it("survives garbage from a client", () => {
    const room = roomOf();
    const [a, b] = memoryPair();
    room.connect(a);
    b.send("not json"); b.send(new Uint8Array([1, 2, 3])); b.send(new Uint8Array([9]));
    b.send(encodeControl({ type: "hello", protocol: PROTOCOL_VERSION }));
    b.send(new Uint8Array([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 200])); // count too big
    expect(room.have).toBe(1);
    expect(() => room.tick()).not.toThrow();
  });

  it("applies an input on the tick it is addressed to, and holds the last input when one is missing", () => {
    const room = roomOf();
    const ends: Connection[] = [];
    for (let i = 0; i < 2; i++) {
      const [a, b] = memoryPair(); room.connect(a); ends.push(b);
      b.send(encodeControl({ type: "hello", protocol: PROTOCOL_VERSION })); b.send(encodeControl({ type: "ready" }));
    }
    expect(room.world).toBeNull(); // a full, ready room still waits for the host
    ends[1].send(encodeControl({ type: "go" }));
    expect(room.world).toBeNull(); // only the host may start it
    ends[0].send(encodeControl({ type: "go" }));
    expect(room.world).not.toBeNull();
    // ship 0: thrust only for tick 0; then silence (held)
    const py0 = room.world!.ships[0].py;
    ends[0].send(encodeInputPacket({ slot: 0, ackTick: 0, firstTick: 0, inputs: [Input.THRUST] }));
    room.tick();
    expect(room.seats[0]!.stats.applied).toBe(1);
    for (let i = 0; i < 20; i++) room.tick();
    expect(room.seats[0]!.stats.substituted).toBe(20);
    expect(room.world!.ships[0].py).toBeLessThan(py0 - 2); // THRUST kept being held, so it climbed
    // a late input is counted, not applied
    ends[1].send(encodeInputPacket({ slot: 1, ackTick: 0, firstTick: 0, inputs: [Input.FIRE] }));
    expect(room.seats[1]!.stats.late).toBe(1);
  });

  it("a bot takes over when a player leaves, a new player can take the seat back mid-match, and the room closes when the last human is gone", () => {
    const g = makeGame(2, link(40));
    g.run(1500);
    let emptied = 0;
    (g.room as unknown as { opts: { onEmpty?: () => void } }).opts.onEmpty = () => { emptied++; };
    const w = g.room.world!;
    const news: string[] = [];
    g.clients[0].onPresence = (slot, joined) => { news.push(`${slot}${joined ? "+" : "-"}`); };
    g.clients[1].close();
    g.run(300);
    expect(news).toEqual(["1-"]); // the other player is told that player 2 left (a bot has the ship)
    expect(g.room.world).toBe(w); // the match carries on
    expect(g.room.have).toBe(1);
    // the abandoned ship is flown by a bot: it burns fuel and moves without any input from a human
    const fuel = w.ships[1].fuel, y = w.ships[1].py;
    g.run(3000);
    expect(w.ships[1].fuel !== fuel || w.ships[1].py !== y).toBe(true);
    // a new player takes the free seat and joins the running match
    const [a, b] = memoryPair();
    g.room.connect(a);
    const c2 = new ClientSession({ conn: b, makeWorld: worldFromConfig, prepare: () => {}, clock: () => g.clock.now, sampleInput: () => 0 });
    g.clients[1] = c2;
    g.run(2500);
    expect(g.room.matches).toBe(1); // same match
    expect(c2.state).toBe("playing");
    expect(c2.slot).toBe(1);
    expect(c2.bots).toEqual([false, false]);
    expect(news).toEqual(["1-", "1+"]); // ... and that someone took it over again
    expect(c2.world!.tick).toBeGreaterThan(w.tick - 10);
    expect(Math.abs(c2.world!.tick - g.clients[0].world!.tick)).toBeLessThan(4);
    g.clients[0].close(); g.clients[1].close();
    g.run(100);
    expect(emptied).toBe(1);
  });

  it("a finished match holds still on the server and on the clients, and the start message carries the rematch delay", () => {
    const g = makeGame(2, link(0));
    g.run(1000);
    const w = g.room.world!;
    for (const s of w.ships) { s.landed = false; s.vx = 2; s.vy = -1; }
    w.over = true; w.winner = 0; w.overTick = 0;
    g.run(100); // a few ticks for the freeze to show in a snapshot, well inside the 200 tick rematch delay
    const at = w.ships.map((s) => [s.px, s.py]);
    g.run(400);
    expect(g.room.matches).toBe(1);
    expect(w.ships.map((s) => [s.px, s.py])).toEqual(at);
    const cw = g.clients[0].world!;
    expect(cw.ships.map((s) => [s.px, s.py])).toEqual(at);
    expect(g.clients[0].rematchTicks).toBe(200);
  });

  it("removes a player who presses nothing, with a warning first, and a bot takes the ship", () => {
    const g = makeGame(2, link(0), { idleKickTicks: 400, idleWarnTicks: 80 }); // 10 s, warned for the last 2 s
    g.inputs[1] = tap; // player 2 plays; player 1 sits
    g.run(1500); // the match has started
    expect(g.clients[0].state).toBe("playing");
    expect(g.clients[0].idleUntil).toBe(0);
    g.run(8500); // about 8 s idle: inside the warning
    expect(g.clients[0].state).toBe("playing");
    expect(g.clients[0].idleUntil).toBeGreaterThan(0);
    g.run(3000);
    expect(g.clients[0].state).toBe("closed");
    expect(g.clients[0].error).toBe("Removed for inactivity");
    expect(g.room.seats[0]).toBeNull();
    expect(g.clients[1].state).toBe("playing");
    expect(g.clients[1].bots[0]).toBe(true); // a bot has the ship
  });

  it("a player who keeps pressing is never removed, and pressing after the warning cancels it", () => {
    const g = makeGame(2, link(0), { idleKickTicks: 400, idleWarnTicks: 80 });
    g.inputs[0] = tap; g.inputs[1] = tap;
    g.run(30000);
    expect(g.clients.map((c) => c.state)).toEqual(["playing", "playing"]);
    expect(g.clients[0].idleUntil).toBe(0);
    // stops for a while (warned), then presses again before the limit
    let sit = false;
    g.inputs[0] = (t) => (sit ? 0 : tap(t));
    sit = true; g.run(8500);
    expect(g.clients[0].idleUntil).toBeGreaterThan(0);
    sit = false; g.run(1000);
    expect(g.clients[0].idleUntil).toBe(0);
    g.run(10000);
    expect(g.clients[0].state).toBe("playing");
  });

  it("does nothing while the limit is off (the default)", () => {
    const g = makeGame(2, link(0));
    g.run(60000);
    expect(g.clients.map((c) => c.state)).toEqual(["playing", "playing"]);
  });

  it("restarts a finished match after the rematch delay", () => {
    const g = makeGame(2, link(0));
    g.run(1000);
    const w = g.room.world!;
    w.over = true; w.winner = 0; w.overTick = 0;
    g.run(250 * 25 / 4 * 4); // > 200 ticks
    expect(g.room.matches).toBe(2);
    expect(g.room.world!.over).toBe(false);
    expect(g.clients[0].world!.over).toBe(false);
  });
});

describe("a new match on another level (the arena rotates maps)", () => {
  it("the client's clock is right once the level has loaded, so its inputs are not thrown away as late", () => {
    const g = makeGame(2, link(80), { rotate: true });
    g.run(1500);
    // the next match is on level 2, and the clients need 1.5 s to load it
    const loaders = g.clients as unknown as Array<{ o: { prepare: unknown } }>;
    for (const c of loaders) c.o.prepare = () => ({ then: (ok: () => void) => { g.clock.schedule(ok, 1500); } });
    const w = g.room.world!;
    w.over = true; w.winner = 0; w.overTick = 0;
    g.run(5000 + 1500); // the rematch delay and the load
    expect(g.room.matches).toBe(2);
    const before = g.room.seats.map((s) => s!.stats.late);
    g.run(600); // a moment of play
    const late = g.room.seats.map((s, i) => s!.stats.late - before[i]);
    const c = g.clients[0];
    const ahead = c.targetTick(g.clock.now) - g.room.world!.tick; // about the round trip plus the lead: a few ticks
    expect(ahead).toBeGreaterThan(0);
    expect(ahead).toBeLessThan(15);
    expect(late.every((n) => n < 5)).toBe(true);
  });
});

describe("netcode over a simulated link", () => {
  const settle = (g: ReturnType<typeof makeGame>) => { g.run(2500); };

  it("clients run slightly ahead of the server, by about the round trip", () => {
    for (const rtt of [0, 60, 150]) {
      const g = makeGame(2, link(rtt));
      g.inputs[0] = tap; g.inputs[1] = (t) => tap(t + 11);
      settle(g); g.run(3000);
      const lead = g.clients[0].world!.tick - g.room.world!.tick;
      const expected = rtt / 50 + 3; // half a round trip for the snapshot, plus the 3-tick safety lead
      expect(lead, `rtt ${rtt}`).toBeGreaterThanOrEqual(Math.floor(expected) - 3);
      expect(lead, `rtt ${rtt}`).toBeLessThanOrEqual(Math.ceil(expected) + 3);
    }
  });

  it("with a clean link the prediction is right: the server applies the real inputs and nothing is corrected", () => {
    const g = makeGame(2, link(100));
    g.inputs[0] = tap; g.inputs[1] = (t) => tap(t + 11);
    settle(g);
    const seat = g.room.seats[0]!.stats;
    const late0 = seat.late, subst0 = seat.substituted; // the first few ticks are late by design: the client fast-forwards to its lead
    let worst = 0;
    for (let i = 0; i < 400; i++) { g.run(25); worst = Math.max(worst, g.clients[0].predictor!.lastCorrection); }
    expect(seat.late - late0).toBe(0);
    expect(seat.substituted - subst0).toBe(0);
    expect(worst).toBeLessThan(0.5);
    expect(g.clients[0].snapshots).toBeGreaterThan(50);
  });

  it("at 100 ms and 5% loss with jitter, inputs still arrive in time and corrections stay small", () => {
    const g = makeGame(2, link(100, 20, 0.05), { seed: 5 });
    g.inputs[0] = tap; g.inputs[1] = (t) => tap(t + 11);
    settle(g);
    const corr: number[] = [];
    for (let i = 0; i < 800; i++) { g.run(25); corr.push(g.clients[0].predictor!.lastCorrection); }
    corr.sort((a, b) => a - b);
    const p95 = corr[Math.floor(corr.length * 0.95)];
    const s = g.room.seats[0]!.stats;
    console.log(`100ms/5% loss: applied ${s.applied}, substituted ${s.substituted}, late ${s.late}, correction p95 ${p95.toFixed(2)}px max ${corr[corr.length - 1].toFixed(2)}px, rtt ${g.clients[0].rtt.toFixed(0)}ms`);
    expect(g.clients[0].state).toBe("playing");
    expect(s.substituted / (s.applied + s.substituted)).toBeLessThan(0.1);
    expect(p95).toBeLessThan(4);
  });

  it("once everyone's input is steady the client's prediction matches the server tick for tick", () => {
    const g = makeGame(2, link(120, 15, 0.03), { seed: 3 });
    const SWITCH = 120;
    g.inputs[0] = (t) => (t < SWITCH ? tap(t) : Input.THRUST | Input.LEFT);
    g.inputs[1] = (t) => (t < SWITCH ? tap(t + 11) : Input.THRUST | Input.RIGHT | Input.FIRE);
    g.run(2500);
    const mine = new Map<number, string>();
    for (let i = 0; i < 1500; i++) {
      g.run(10);
      const w = g.clients[0].world!;
      mine.set(w.tick, hashWorld(w));
    }
    let compared = 0, wrong = 0;
    for (const [tick, h] of mine) {
      const server = g.serverHashes.get(tick);
      if (server === undefined || tick < SWITCH + 40) continue;
      compared++;
      if (server !== h) wrong++;
    }
    console.log(`steady-input prediction: ${compared} ticks compared, ${wrong} differ`);
    expect(compared).toBeGreaterThan(200);
    expect(wrong).toBe(0);
  });

  it("a stalled client (no input for a second) does not break the room; the other player carries on", () => {
    const g = makeGame(2, link(60));
    g.inputs[0] = tap;
    settle(g);
    const t0 = g.room.world!.tick;
    g.run(2000);
    expect(g.room.world!.tick - t0).toBeGreaterThan(70);
    expect(g.room.seats[1]!.stats.applied).toBeGreaterThan(0);
  });
});
