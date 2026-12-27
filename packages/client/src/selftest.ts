import { InputLog, LevelJson, MatchConfig, ShipMasks, World, buildShipMasks, createWorld, decodeBaseMask, hashWorld, parseLevel, replayLog } from "@mayhem/core";

// ?selftest: replay the golden match logs (public/golden) in this browser and check every checkpoint hash. The same
// logs are replayed by the Node tests, so a pass here means this JS engine simulates bit-for-bit like Node did.

const get = async (url: string) => { const r = await fetch(url); if (!r.ok) throw new Error(`${url}: ${r.status}`); return r; };

export async function runSelfTest(): Promise<boolean> {
  document.title = "Mayhem selftest: running";
  document.body.innerHTML = '<pre id="selftest" style="color:#ccc;font:14px monospace;padding:12px">running...</pre>';
  const out = document.getElementById("selftest")!;
  const lines: string[] = [];
  const say = (s: string) => { lines.push(s); out.textContent = lines.join("\n"); console.log(s); };
  let pass = true;
  try {
    const A = "/assets/";
    const ships = (await (await get(A + "ships/ships.json")).json()) as { masks: Record<string, string> };
    const names = (await (await get("/golden/index.json")).json()) as string[];
    say(`engine: ${navigator.userAgent}`);
    for (const name of names) {
      const log = (await (await get(`/golden/${name}.json`)).json()) as InputLog;
      const d = `${A}level${log.config.level}/`;
      const json = (await (await get(d + "level.json")).json()) as LevelJson;
      const bin = new Uint8Array(await (await get(d + "collision.bin")).arrayBuffer());
      const level = parseLevel(json, bin);
      const make = (c: MatchConfig): World => {
        const masks: ShipMasks[] = Array.from({ length: 4 }, (_, i) => buildShipMasks(decodeBaseMask(ships.masks[`ship${i + 1}`]), c.tunables.angleStep));
        return createWorld(level, masks, { ...c.tunables }, c.ships, c.spawns, c.seed);
      };
      const t0 = performance.now();
      const r = replayLog(log, make);
      const ms = Math.round(performance.now() - t0);
      if (r.ok) say(`PASS ${name}: ${log.ticks} ticks, ${log.checkpoints.length} checkpoints, final ${hashWorld(r.world)} (${ms} ms)`);
      else { pass = false; say(`FAIL ${name}: diverged at tick ${r.mismatch!.tick}: expected ${r.mismatch!.expected}, got ${r.mismatch!.got}`); }
    }
  } catch (e) { pass = false; say(`ERROR ${(e as Error).message}`); }
  say(pass ? "SELFTEST PASS" : "SELFTEST FAIL");
  document.title = pass ? "Mayhem selftest: PASS" : "Mayhem selftest: FAIL";
  return pass;
}
