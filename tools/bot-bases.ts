// Does the starting platform matter? Four bots play many timed matches on a level; each match gives the ships the level's
// first four platforms in a random order (so a ship's own sprite does not matter), and we tally results per platform.
//   pnpm --filter @mayhem/server exec tsx ../../tools/bot-bases.ts [games=40] [skill=easy] [minutes=2] [levels=1,2,3,4,5,6]
// Wins exclude draws. Kills and deaths are per ship per match. "rank" is where a platform sits by height (1 = highest).
import { createBot, createTunables, botInput, step, SKILL_NAMES, type SkillName } from "../packages/core/src";
import { loadWorld } from "../packages/core/test/helpers";

const games = Number(process.argv[2] ?? 40);
const skill = (process.argv[3] ?? "easy") as SkillName;
const minutes = Number(process.argv[4] ?? 2);
const levels = (process.argv[5] ?? "1,2,3,4,5,6").split(",").map(Number);
if (!SKILL_NAMES.includes(skill)) throw new Error(`skill must be one of ${SKILL_NAMES.join(", ")}`);

let seed = 12345; // a small PRNG so a run is repeatable
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
const shuffle = <T,>(a: T[]) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

const t0 = Date.now();
for (const lv of levels) {
  const wins = [0, 0, 0, 0], kills = [0, 0, 0, 0], deaths = [0, 0, 0, 0];
  let draws = 0;
  let heights: number[] = [];
  for (let g = 0; g < games; g++) {
    const t = createTunables();
    t.timeLimitTicks = minutes * 60 * 40;
    const order = shuffle([0, 1, 2, 3]); // ship i starts on platform order[i]
    const w = loadWorld(4, order, lv, 1000 + g, t);
    heights = [0, 1, 2, 3].map((p) => w.level.platforms[p].yflat);
    const bots = [0, 1, 2, 3].map(() => createBot("hunter", skill));
    while (!w.over) step(w, [0, 1, 2, 3].map((i) => botInput(w, i, bots[i])));
    if (w.winner < 0) draws++; else wins[order[w.winner]]++;
    w.ships.forEach((s, i) => { kills[order[i]] += s.kills; deaths[order[i]] += s.deaths; });
  }
  const rank = heights.map((h) => heights.filter((o) => o < h).length + 1);
  console.log(`\nLevel ${lv}: ${games} matches of ${minutes} min, ${skill} bots, ${draws} draws`);
  console.log("platform  height(y)  rank  wins  win%   kills/match  deaths/match");
  for (let p = 0; p < 4; p++) {
    const decided = games - draws;
    console.log(`   ${p}       ${String(heights[p]).padStart(5)}      ${rank[p]}    ${String(wins[p]).padStart(3)}  ${(decided ? (100 * wins[p]) / decided : 0).toFixed(0).padStart(3)}%   ${(kills[p] / games).toFixed(2).padStart(8)}     ${(deaths[p] / games).toFixed(2).padStart(8)}`);
  }
  console.error(`(level ${lv} done, ${((Date.now() - t0) / 1000).toFixed(0)} s elapsed)`);
}
