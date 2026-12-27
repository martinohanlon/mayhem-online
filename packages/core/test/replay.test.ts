import { describe, expect, it } from "vitest";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { InputLog, MatchConfig, Recorder, SkillName, botInput, createBot, createTunables, hashWorld, replayLog } from "../src";
import { loadWorld, worldFromConfig } from "./helpers";

const GOLDEN_DIR = join(dirname(fileURLToPath(import.meta.url)), "../../client/public/golden");

interface Scenario { name: string; level: number; ships: number; seed: number; skill: SkillName; ticks: number; tweakAt?: number; smart?: boolean }

/** Play a bot match through the Recorder. `tweakAt` changes a tunable mid-match, as the dev panel can. */
function record(sc: Scenario): { log: InputLog; stats: { shots: number; deaths: number; pickups: number } } {
  const tunables = createTunables();
  tunables.smartRespawn = !!sc.smart; // the first three golden logs keep the original respawn rule; `smart` ones use ADR 0017
  const config: MatchConfig = { level: sc.level, ships: sc.ships, spawns: [], seed: sc.seed, tunables };
  const w = worldFromConfig(config);
  const bots = w.ships.map((_, i) => createBot(i % 2 ? "turret" : "hunter", sc.skill));
  const rec = new Recorder(w, config);
  let shots = 0, pickups = 0, prevBullets = 0, prevOption = w.ships.map((s) => s.option);
  for (let t = 0; t < sc.ticks; t++) {
    if (sc.tweakAt === t) w.tunables.powerupLiveTicks += 40;
    rec.step(w, w.ships.map((_, k) => botInput(w, k, bots[k])));
    const live = w.ships.reduce((n, s) => n + s.bullets.filter((b) => !b.free).length, 0);
    if (live > prevBullets) shots++;
    prevBullets = live;
    w.ships.forEach((s, i) => { if (s.option !== prevOption[i] && s.option) pickups++; prevOption[i] = s.option; });
  }
  const deaths = w.ships.reduce((n, s) => n + (w.tunables.startLives - s.lives), 0);
  return { log: rec.finish(w), stats: { shots, deaths, pickups } };
}

const SCENARIOS: Scenario[] = [
  { name: "duel-level1", level: 1, ships: 2, seed: 11, skill: "easy", ticks: 4000 },
  { name: "four-level2", level: 2, ships: 4, seed: 22, skill: "normal", ticks: 4000, tweakAt: 1500 },
  { name: "wrap-level6", level: 6, ships: 3, seed: 33, skill: "easy", ticks: 4000 },
  { name: "smart-four-level6", level: 6, ships: 4, seed: 47, skill: "normal", ticks: 4000, smart: true },
];

describe("input log + replay (2.2)", () => {
  const sc: Scenario = { name: "t", level: 2, ships: 3, seed: 5, skill: "easy", ticks: 2500, tweakAt: 900 };
  const { log, stats } = record(sc);

  it("replays a recorded match to exactly the same final state", () => {
    const r = replayLog(log, worldFromConfig);
    expect(r.ok).toBe(true);
    expect(hashWorld(r.world)).toBe(log.checkpoints[log.checkpoints.length - 1][1]);
    expect(log.inputs.length).toBe(log.ticks * sc.ships * 2);
    expect(stats.shots).toBeGreaterThan(0);
  });

  it("records a mid-match tunables change and replays it", () => {
    expect(log.tunableChanges.length).toBe(1);
    expect(log.tunableChanges[0][0]).toBe(900);
    expect(replayLog(log, worldFromConfig).ok).toBe(true);
    const wrong = { ...log, tunableChanges: [] };
    expect(replayLog(wrong, worldFromConfig).ok).toBe(false);
  });

  it("survives a JSON round trip (the log is a file or a network message)", () => {
    expect(replayLog(JSON.parse(JSON.stringify(log)), worldFromConfig).ok).toBe(true);
  });

  it("reports where a tampered log first diverges", () => {
    const at = 1000, n = sc.ships;
    const hexIdx = (at * n + 0) * 2;
    const flipped = ((parseInt(log.inputs.substr(hexIdx, 2), 16) ^ 0x04) & 255).toString(16).padStart(2, "0");
    const bad = { ...log, inputs: log.inputs.slice(0, hexIdx) + flipped + log.inputs.slice(hexIdx + 2) };
    const r = replayLog(bad, worldFromConfig);
    // a flipped input can be harmless, but then the whole log still verifies; if it matters, the first bad checkpoint is after it
    if (!r.ok) { expect(r.mismatch!.tick).toBeGreaterThan(at); expect(r.mismatch!.tick % 40).toBe(0); }
    const bad2 = { ...log, config: { ...log.config, seed: log.config.seed + 1 } };
    expect(() => replayLog(bad2, worldFromConfig)).not.toThrow(); // the seed picks powerup types: it may or may not diverge
  });

  it("can stop part way through", () => {
    const r = replayLog(log, worldFromConfig, 777);
    expect(r.ok).toBe(true);
    expect(r.world.tick).toBe(777);
  });

  it("a different start (other level) fails at the first checkpoint", () => {
    const r = replayLog(log, (c) => loadWorld(c.ships, c.spawns, 1, c.seed, c.tunables));
    expect(r.ok).toBe(false);
    expect(r.mismatch!.tick).toBe(0);
  });
});

describe("golden replays: the same logs must replay on every machine (2.3)", () => {
  if (process.env.GOLDEN_UPDATE) {
    it("regenerates the golden logs", () => {
      mkdirSync(GOLDEN_DIR, { recursive: true });
      const names: string[] = [];
      for (const s of SCENARIOS) {
        const { log, stats } = record(s);
        expect(stats.shots, `${s.name} should have shooting`).toBeGreaterThan(0);
        expect(stats.deaths, `${s.name} should have deaths`).toBeGreaterThan(0);
        writeFileSync(join(GOLDEN_DIR, `${s.name}.json`), JSON.stringify(log));
        names.push(s.name);
        console.log(`golden ${s.name}: ${log.ticks} ticks, shots ${stats.shots}, deaths ${stats.deaths}, pickups ${stats.pickups}`);
      }
      writeFileSync(join(GOLDEN_DIR, "index.json"), JSON.stringify(names));
    });
    return;
  }
  const files = existsSync(GOLDEN_DIR) ? readdirSync(GOLDEN_DIR).filter((f) => f.endsWith(".json") && f !== "index.json") : [];
  it("has golden logs (generate with GOLDEN_UPDATE=1 pnpm --filter @mayhem/core test replay)", () => {
    expect(files.length).toBe(SCENARIOS.length);
  });
  for (const f of files) {
    it(`replays ${f} identically`, () => {
      const log = JSON.parse(readFileSync(join(GOLDEN_DIR, f), "utf8")) as InputLog;
      const r = replayLog(log, worldFromConfig);
      expect(r.mismatch).toBeUndefined();
      expect(r.ok).toBe(true);
    });
  }
});
