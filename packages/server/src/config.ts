import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { SKILL_NAMES, type SkillName } from "@mayhem/core";

/** Every server setting, read once from the environment. Each has a default, so a `.env` is only needed to change one (see `.env.example`). */
export interface ServerConfig {
  port: number;
  /** address to listen on */
  host: string;
  /** folder of the converted game assets */
  assets: string;
  /** folder of the built client, served over http if it exists */
  staticDir: string;
  /** the arena's first map (1 to 6); 0 = no arena */
  arenaLevel: number;
  arenaSkill: SkillName;
  /** length of each arena match */
  arenaMinutes: number;
  arenaSeats: number;
  maxRooms: number;
  /** a finished match restarts this many seconds later */
  rematchDelaySeconds: number;
  /** seconds of no input before a player is removed (0 = never), in the arena and in hosted games */
  idleKickArenaSeconds: number;
  idleKickHostedSeconds: number;
  /** ping interval for the websocket keepalive */
  heartbeatMs: number;
}

/** Loads a `.env` file into `process.env` if there is one. Variables that are already set (by Docker, compose or the shell) win. */
export function loadEnvFile(path: string): boolean {
  if (!existsSync(path)) return false;
  process.loadEnvFile(path);
  return true;
}

/** Reads and checks the settings. An empty value counts as unset. Throws a message naming the variable when a value is not usable.
 * `srcDir` is this folder (packages/server/src), which the default asset and client folders are found from. */
export function readConfig(env: Record<string, string | undefined>, srcDir: string): ServerConfig {
  const raw = (name: string): string | undefined => { const v = env[name]?.trim(); return v ? v : undefined; };
  const int = (name: string, def: number, min: number, max: number): number => {
    const v = raw(name);
    if (v === undefined) return def;
    const n = Number(v);
    if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${name} must be a whole number from ${min} to ${max} (got "${v}")`);
    return n;
  };
  const skill = raw("ARENA_SKILL") ?? "easy"; // beginners land in the arena, so its bots are easy
  if (!(SKILL_NAMES as string[]).includes(skill)) throw new Error(`ARENA_SKILL must be one of ${SKILL_NAMES.join(", ")} (got "${skill}")`);
  return {
    port: int("PORT", 8787, 1, 65535),
    host: raw("HOST") ?? "0.0.0.0",
    assets: raw("ASSETS") ?? join(srcDir, "../../client/public/assets"),
    staticDir: resolve(raw("STATIC") ?? join(srcDir, "../../client/dist")),
    arenaLevel: int("ARENA_LEVEL", 1, 0, 6),
    arenaSkill: skill as SkillName,
    arenaMinutes: int("ARENA_MINUTES", 5, 1, 60),
    arenaSeats: int("ARENA_SEATS", 4, 2, 4),
    maxRooms: int("MAX_ROOMS", 100, 1, 10000),
    rematchDelaySeconds: int("REMATCH_DELAY_SECONDS", 10, 1, 120),
    idleKickArenaSeconds: int("IDLE_KICK_ARENA_SECONDS", 60, 0, 3600),
    idleKickHostedSeconds: int("IDLE_KICK_HOSTED_SECONDS", 120, 0, 3600),
    heartbeatMs: int("HEARTBEAT_MS", 5000, 500, 60000),
  };
}
