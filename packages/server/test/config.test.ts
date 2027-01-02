import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readConfig } from "../src/config";

const src = join(process.cwd(), "src"); // packages/server/src

describe("server config", () => {
  it("needs no environment: every setting has its current default", () => {
    const c = readConfig({}, src);
    expect(c).toMatchObject({ port: 8787, host: "0.0.0.0", arenaLevel: 1, arenaSkill: "easy", arenaMinutes: 5, arenaSeats: 4, maxRooms: 100, rematchDelaySeconds: 10, idleKickArenaSeconds: 60, idleKickHostedSeconds: 120, heartbeatMs: 5000 });
  });

  it("treats an empty value as unset (compose passes empty strings)", () => {
    expect(readConfig({ PORT: "", ARENA_SKILL: "  " }, src)).toMatchObject({ port: 8787, arenaSkill: "easy" });
  });

  it("reads each variable", () => {
    const c = readConfig({ PORT: "9000", HOST: "127.0.0.1", ARENA_LEVEL: "0", ARENA_SKILL: "hard", ARENA_MINUTES: "10", ARENA_SEATS: "2", MAX_ROOMS: "5", REMATCH_DELAY_SECONDS: "9", HEARTBEAT_MS: "2000" }, src);
    expect(c).toMatchObject({ port: 9000, host: "127.0.0.1", arenaLevel: 0, arenaSkill: "hard", arenaMinutes: 10, arenaSeats: 2, maxRooms: 5, rematchDelaySeconds: 9, heartbeatMs: 2000 });
  });

  it("names the variable when a value is bad", () => {
    expect(() => readConfig({ PORT: "abc" }, src)).toThrow(/PORT/);
    expect(() => readConfig({ PORT: "70000" }, src)).toThrow(/PORT/);
    expect(() => readConfig({ ARENA_SEATS: "5" }, src)).toThrow(/ARENA_SEATS/);
    expect(() => readConfig({ ARENA_LEVEL: "7" }, src)).toThrow(/ARENA_LEVEL/);
    expect(() => readConfig({ ARENA_SKILL: "godlike" }, src)).toThrow(/ARENA_SKILL/);
  });

  it("the .env.example files list every variable with its default", () => {
    const parse = (file: string) => Object.fromEntries(readFileSync(join(process.cwd(), "../..", file), "utf8").split("\n")
      .map((l) => l.match(/^\s*([A-Z_]+)=([^#\s]*)/)).filter((m): m is RegExpMatchArray => !!m).map((m) => [m[1], m[2]]));
    const root = parse(".env.example");
    const deploy = parse("deploy/.env.example");
    const d = readConfig({}, src);
    const defaults: Record<string, string> = { PORT: "8787", HOST: "0.0.0.0", ARENA_LEVEL: "1", ARENA_SKILL: "easy", ARENA_MINUTES: "5", ARENA_SEATS: "4", MAX_ROOMS: "100", REMATCH_DELAY_SECONDS: "10", IDLE_KICK_ARENA_SECONDS: "60", IDLE_KICK_HOSTED_SECONDS: "120", HEARTBEAT_MS: "5000" };
    for (const [k, v] of Object.entries(defaults)) expect(root[k], `.env.example ${k}`).toBe(v);
    expect(d.port).toBe(8787);
    for (const k of ["ARENA_LEVEL", "ARENA_SKILL", "ARENA_MINUTES", "ARENA_SEATS", "MAX_ROOMS", "REMATCH_DELAY_SECONDS", "IDLE_KICK_ARENA_SECONDS", "IDLE_KICK_HOSTED_SECONDS", "HEARTBEAT_MS"]) expect(deploy[k], `deploy/.env.example ${k}`).toBe(defaults[k]);
    expect(deploy.GAME_PORT).toBe("8787");
    expect(deploy.TUNNEL_TOKEN).toBe(""); // the one setting with no default, and never committed with a value
  });
});
