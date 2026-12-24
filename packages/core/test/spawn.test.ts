import { describe, expect, it } from "vitest";
import { BASES, bestBase, botInput, createBot, createTunables, spawnShip, step, World } from "../src";
import { _botGrid } from "../src/bot";
import { loadWorld } from "./helpers";

const { gridFor, bfs, nearestOk } = _botGrid;
const SHIP_HALF = 16;

/** ship `i` sits on platform `p` (landed, as at the start of a match) */
function place(w: World, i: number, p: number) { spawnShip(w.ships[i], w.level.platforms[p], w.tunables); }

/** the base the rule should pick for a lone enemy at `p`, worked out here from the distance fields directly */
function expectedBase(w: World, enemyPlatform: number): number {
  const g = gridFor(w.level), e = w.ships[1];
  const cell = nearestOk(g, e.x + SHIP_HALF, e.y + SHIP_HALF);
  let best = -1, bestD = -1;
  for (let b = 0; b < BASES; b++) {
    const pl = w.level.platforms[b];
    const f = bfs(g, nearestOk(g, Math.trunc((pl.xmin + pl.xmax) / 2), pl.yflat - 13));
    const d = f[cell];
    if (b !== enemyPlatform && d > bestD) { bestD = d; best = b; }
  }
  return best;
}

describe("smart respawn (ADR 0017)", () => {
  it("is on in a normal match and off in the original tunables", () => {
    expect(createTunables().smartRespawn).toBe(true);
    expect(loadWorld(2, [0, 1], 1, 1, { ...createTunables(), smartRespawn: false }).tunables.smartRespawn).toBe(false);
  });

  it("does not touch the first spawn: ship i starts on base i", () => {
    for (const lvl of [1, 3, 5]) {
      const w = loadWorld(4, [0, 1, 2, 3], lvl);
      w.ships.forEach((s, i) => { const p = w.level.platforms[i]; expect(s.y).toBe(p.yflat - 29); expect(s.x).toBe(Math.trunc((p.xmin + p.xmax) / 2) - 16); });
    }
  });

  it("picks the base farthest by path from the enemy, whichever base the enemy is on", () => {
    for (const lvl of [1, 2, 4, 6]) {
      for (let enemyBase = 0; enemyBase < BASES; enemyBase++) {
        const w = loadWorld(2, [0, 1], lvl);
        place(w, 1, enemyBase);
        const got = bestBase(w, 0);
        expect(got, `level ${lvl}, enemy on base ${enemyBase}`).toBe(expectedBase(w, enemyBase));
        expect(got).not.toBe(enemyBase);
      }
    }
  });

  it("never respawns on a base another ship is sitting on", () => {
    const w = loadWorld(3, [0, 1, 2], 2);
    place(w, 1, 1); place(w, 2, 3); // both enemies landed
    const got = bestBase(w, 0);
    expect([1, 3]).not.toContain(got);
  });

  it("goes back to its own base when there is no live enemy", () => {
    const w = loadWorld(2, [2, 1], 1);
    place(w, 1, 0);
    w.ships[1].explode = true; // a ship that is exploding is not a threat
    expect(bestBase(w, 0)).toBe(2);
    w.ships[1].explode = false; w.ships[1].out = true;
    expect(bestBase(w, 0)).toBe(2);
  });

  it("only ever returns one of the four bases, on every level, for an enemy anywhere on any platform", () => {
    for (let lvl = 1; lvl <= 6; lvl++) {
      const w = loadWorld(2, [0, 1], lvl);
      for (let p = 0; p < w.level.platforms.length; p++) {
        place(w, 1, p);
        const b = bestBase(w, 0);
        expect(b).toBeGreaterThanOrEqual(0);
        expect(b).toBeLessThan(BASES);
      }
    }
  });

  it("measures an enemy flying where no path leads (inside rock) by straight line instead of failing", () => {
    const w = loadWorld(2, [0, 1], 1);
    const l = w.level;
    let x = 0, y = 0; // find a solid pixel well inside the rock
    outer: for (y = 200; y < l.height - 200; y += 7) for (x = 100; x < l.width - 100; x += 7) if (l.solid[y * l.width + x]) break outer;
    w.ships[1].x = x - SHIP_HALF; w.ships[1].y = y - SHIP_HALF;
    const b = bestBase(w, 0);
    expect(b).toBeGreaterThanOrEqual(0);
    expect(b).toBeLessThan(BASES);
  });

  it("is used when a ship respawns in a match, and the match stays deterministic", () => {
    const run = () => {
      const t = createTunables(); t.timeLimitTicks = 4000;
      const w = loadWorld(4, [0, 1, 2, 3], 2, 7, t);
      const bots = [0, 1, 2, 3].map(() => createBot("hunter", "normal"));
      let moved = 0; const was = [false, false, false, false];
      while (!w.over) {
        step(w, bots.map((b, i) => botInput(w, i, b)));
        w.ships.forEach((s, i) => {
          if (was[i] && !s.explode && !s.out) { // just respawned
            const own = w.level.platforms[w.spawns[i]];
            if (s.y !== own.yflat - 29 || s.x !== Math.trunc((own.xmin + own.xmax) / 2) - 16) moved++;
          }
          was[i] = s.explode;
        });
      }
      return { moved, ticks: w.tick, kills: w.ships.map((s) => s.kills), deaths: w.ships.map((s) => s.deaths) };
    };
    const a = run(), b = run();
    expect(a).toEqual(b);
    expect(a.moved).toBeGreaterThan(0); // some ships came back on a base other than their own
  });

  it("with the tunable off a ship always comes back on its own base (the original)", () => {
    const t = { ...createTunables(), smartRespawn: false, timeLimitTicks: 4000 };
    const w = loadWorld(4, [0, 1, 2, 3], 2, 7, t);
    const bots = [0, 1, 2, 3].map(() => createBot("hunter", "normal"));
    const was = [false, false, false, false]; let respawns = 0;
    while (!w.over) {
      step(w, bots.map((b, i) => botInput(w, i, b)));
      w.ships.forEach((s, i) => {
        if (was[i] && !s.explode && !s.out) {
          respawns++;
          const own = w.level.platforms[w.spawns[i]];
          expect(s.y).toBe(own.yflat - 29); expect(s.x).toBe(Math.trunc((own.xmin + own.xmax) / 2) - 16);
        }
        was[i] = s.explode;
      });
    }
    expect(respawns).toBeGreaterThan(0);
  });
});
