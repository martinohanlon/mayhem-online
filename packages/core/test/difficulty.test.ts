import { describe, expect, it } from "vitest";
import { botInput, createBot, createTunables, Input, isSolid, SKILLS, SKILL_NAMES, SkillName, step } from "../src";
import { loadWorld } from "./helpers";

const SCEN: Array<[number, number[]]> = [];
for (const lvl of [1, 2, 3, 4, 5, 6]) for (const sp of [[0, 1], [2, 5], [3, 7]]) SCEN.push([lvl, sp]);

/** a hunter of the given skill against an idle victim (who cannot shoot, so every death of the bot is its own crash) */
function solo(skill: SkillName) {
  let crashes = 0, ticks = 0, dry = 0;
  for (const [lvl, sp] of SCEN) {
    const w = loadWorld(2, sp, lvl); const bot = createBot("hunter", skill); const L0 = w.tunables.startLives;
    w.ships[0].lives = 1000;
    for (let i = 0; i < 5000; i++) {
      step(w, [0, botInput(w, 1, bot)]); ticks++;
      if (w.ships[1].fuel <= 0 && !w.ships[1].landed) dry++;
    }
    crashes += L0 - w.ships[1].lives;
  }
  return { crashesPer1000: (crashes * 1000) / ticks, dry };
}

describe("bot difficulty", () => {
  const results = Object.fromEntries(SKILL_NAMES.map((k) => [k, solo(k)])) as Record<SkillName, ReturnType<typeof solo>>;

  it("easy bots crash more than hard bots in a real fight (terrain or ramming, not being shot)", () => {
    const crashRate = (skill: SkillName) => {
      let crashes = 0, ticks = 0;
      for (const [lvl, sp] of SCEN.filter((_, i) => i % 3 !== 2)) {
        const w = loadWorld(2, sp, lvl, 1, { ...createTunables(), smartRespawn: false }); // the original respawn rule: this measures bot skill, and a changed rule only reshuffles the same chaotic fights
         const bots = [createBot("hunter", skill), createBot("hunter", skill)];
        w.ships.forEach((s) => (s.lives = 1000));
        const was = [false, false];
        for (let i = 0; i < 3500; i++) {
          // an explosion with no enemy bullet or debris close by is a crash
          const shotNear = w.ships.map((s, k) => w.ships[1 - k].bullets.some((b) => !b.free && Math.hypot(b.x - s.x - 16, b.y - s.y - 16) < 45) ||
            w.ships[1 - k].debris.some((d) => d.active && Math.hypot(d.x - s.x - 16, d.y - s.y - 16) < 45));
          step(w, bots.map((b, k) => botInput(w, k, b))); ticks++;
          w.ships.forEach((s, k) => { if (s.explode && !was[k] && !shotNear[k]) crashes++; was[k] = s.explode; });
        }
      }
      return (crashes * 1000) / ticks;
    };
    const e = crashRate("easy"), n = crashRate("normal"), h = crashRate("hard");
    expect(e).toBeGreaterThan(h * 1.15); // 1.68 vs 1.30 per 1000 ticks when written
    expect(n).toBeGreaterThanOrEqual(h * 0.95);
  });

  it("normal and hard bots never run dry (they plan the flight home); easy bots can", () => {
    expect(results.hard.dry).toBe(0);
    expect(results.normal.dry).toBe(0);
  });

  it("easier bots fire fewer bullets", () => {
    const shots = (skill: SkillName) => {
      let n = 0;
      for (const [lvl, sp] of SCEN.slice(0, 9)) {
        const w = loadWorld(2, sp, lvl); const bots = [createBot("hunter", skill), createBot("hunter", skill)];
        for (let i = 0; i < 4000 && !w.over; i++) {
          step(w, bots.map((b, k) => botInput(w, k, b)));
          for (const s of w.ships) if (s.fireDelay) n++;
        }
      }
      return n;
    };
    const e = shots("easy"), nm = shots("normal"), h = shots("hard");
    expect(e).toBeLessThan(nm);
    expect(nm).toBeLessThan(h);
  });

  it("every skill obeys the human input limit: no re-press of thrust or shield inside botHoldTicks", () => {
    for (const skill of SKILL_NAMES) {
      const w = loadWorld(2, undefined, 1); const bots = [createBot("hunter", skill), createBot("hunter", skill)];
      const hold = w.tunables.botHoldTicks;
      const lastOff = [{ thrust: -1e9, shield: -1e9 }, { thrust: -1e9, shield: -1e9 }];
      const was = [{ thrust: false, shield: false }, { thrust: false, shield: false }];
      for (let i = 0; i < 3000 && !w.over; i++) {
        const inp = bots.map((b, k) => botInput(w, k, b));
        inp.forEach((v, k) => {
          for (const [key, bit] of [["thrust", Input.THRUST], ["shield", Input.SHIELD]] as const) {
            const on = (v & bit) !== 0;
            if (on && !was[k][key]) expect(i - lastOff[k][key]).toBeGreaterThanOrEqual(hold);
            if (!on && was[k][key]) lastOff[k][key] = i;
            was[k][key] = on;
          }
        });
        step(w, inp);
      }
    }
  });

  it("a hard hunter goes for a powerup in range and collects it; an easy one ignores it", () => {
    const grab = (skill: SkillName) => {
      const w = loadWorld(2, [0, 1], 1); const bot = createBot("hunter", skill);
      w.ships[0].lives = 1000;
      // let the hunter get airborne, then drop a powerup in open air nearby
      for (let i = 0; i < 200; i++) step(w, [0, botInput(w, 1, bot)]);
      const s = w.ships[1];
      // open air about 40 px away in sight of the ship (all of the 13x13 box and the line to it are clear)
      const free = (x: number, y: number) => [0, 6, 12].every((i) => [0, 6, 12].every((j) => !isSolid(w.level, x + i, y + j)));
      let spot: [number, number] | null = null;
      for (const dy of [-40, -20, 0, -60, 20]) for (const dx of [40, -40, 30, -30, 55, -55]) {
        const x = s.x + 16 + dx - 6, y = s.y + 16 + dy - 6;
        if (!spot && free(x, y) && [0.25, 0.5, 0.75].every((f) => free(s.x + 10 + (x - s.x - 10) * f, s.y + 10 + (y - s.y - 10) * f))) spot = [x, y];
      }
      expect(spot).not.toBeNull();
      w.powerup.active = true; w.powerup.type = 3; w.powerup.tick = 0; w.powerup.x = spot![0]; w.powerup.y = spot![1];
      let got = false;
      for (let i = 0; i < 149 && !got; i++) { step(w, [0, botInput(w, 1, bot)]); if (s.option) got = true; }
      return got;
    };
    expect(SKILLS.easy.powerupRange).toBe(0);
    expect(grab("easy")).toBe(false);
    // the hard bot should get it in most open-air placements; this one is a straight, short flight
    expect(grab("hard")).toBe(true);
  });

  it("slow bots do not waggle: they steer every tick, only their decisions are slow", () => {
    for (const skill of ["easy", "normal"] as const) {
      let turning = 0, ticks = 0;
      for (const [lvl, sp] of SCEN.slice(0, 6)) {
        const w = loadWorld(2, sp, lvl); const bot = createBot("hunter", skill); w.ships[0].lives = 1000;
        for (let i = 0; i < 3000; i++) {
          const inp = botInput(w, 1, bot); step(w, [0, inp]); ticks++;
          if (inp & (Input.LEFT | Input.RIGHT)) turning++;
        }
      }
      expect(turning / ticks).toBeLessThan(0.25); // it was 0.57 (easy) and 0.37 (normal) when held keys overshot
    }
  });

  it("easy and normal bots leave their base (level 1, ship 2) instead of crashing into the same rock forever", () => {
    for (const skill of ["easy", "normal"] as const) {
      const w = loadWorld(2, [0, 1], 1); const bot = createBot("hunter", skill); w.ships[0].lives = 1000;
      let closest = Infinity;
      for (let i = 0; i < 6000; i++) {
        step(w, [0, botInput(w, 1, bot)]);
        closest = Math.min(closest, Math.hypot(w.ships[1].x - w.ships[0].x, w.ships[1].y - w.ships[0].y));
        if (closest < 300) break;
      }
      expect(closest).toBeLessThan(300); // it was stuck at ~700 px, crashing into the same rock tip every ~500 ticks
      expect(w.tunables.startLives - w.ships[1].lives).toBeLessThanOrEqual(2); // and it should not take many tries
    }
  });

  it("travelling is careful at every skill: few crashes before a bot first reaches the enemy", () => {
    for (const skill of SKILL_NAMES) {
      let crashes = 0, n = 0;
      for (const [lvl, sp] of SCEN) {
        const w = loadWorld(2, sp, lvl); const bot = createBot("hunter", skill); w.ships[0].lives = 1000;
        const L0 = w.ships[1].lives;
        for (let i = 0; i < 6000; i++) {
          step(w, [0, botInput(w, 1, bot)]);
          if (Math.hypot(w.ships[1].x - w.ships[0].x, w.ships[1].y - w.ships[0].y) < 300) break;
        }
        crashes += L0 - w.ships[1].lives; n++;
      }
      expect(crashes / n).toBeLessThan(0.6); // easy was 0.72 per trip before sloppiness was limited to fights
    }
  });

  it("a bot taking off from level 6 base 4, which has a low ceiling, climbs slowly enough not to hit it", () => {
    for (const skill of SKILL_NAMES) {
      const w = loadWorld(4, [0, 1, 2, 3], 6); const bots = [0, 1, 2, 3].map(() => createBot("hunter", skill));
      for (let i = 0; i < 150; i++) {
        step(w, bots.map((b, k) => botInput(w, k, b)));
        expect(w.ships[3].explode, skill + " exploded at tick " + i).toBe(false); // it used to coast up into the rock above the pad at tick ~54, every life
        for (const s of w.ships) s.lives = 1000;
      }
    }
  });

  it("is deterministic for every skill", () => {
    for (const skill of SKILL_NAMES) {
      const run = () => {
        const w = loadWorld(2, [0, 1]); const bots = [createBot("hunter", skill), createBot("turret", skill)];
        for (let i = 0; i < 1500; i++) step(w, bots.map((b, k) => botInput(w, k, b)));
        return [w.ships[0].x, w.ships[0].y, w.ships[0].lives, w.ships[1].lives, w.tick];
      };
      expect(run()).toEqual(run());
    }
  });

  it("a bot taking off with an enemy near does not turn over its own pad and crash (it stays upright until clear)", () => {
    let early = 0;
    for (const skill of SKILL_NAMES) for (const lvl of [1, 2, 3, 4, 5, 6]) for (const n of [2, 3, 4]) {
      const w = loadWorld(n, undefined, lvl, 1);
      const bots = w.ships.map(() => createBot("hunter", skill));
      const dead = new Set<number>();
      for (let i = 0; i < 60; i++) {
        step(w, w.ships.map((_, k) => botInput(w, k, bots[k])));
        w.ships.forEach((s, k) => { if (s.explode) dead.add(k); });
      }
      early += dead.size;
    }
    expect(early).toBeLessThanOrEqual(3); // was 30+: a bot that tilted over a 1 px high pad fell back and exploded (L6 ship 3 is a wall crash in flight)
  });
});
