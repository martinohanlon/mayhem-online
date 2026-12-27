import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { MatchConfig, Tunables, buildShipMasks, createTunables, createWorld, decodeBaseMask, parseLevel, World } from "../src";

const assets = join(dirname(fileURLToPath(import.meta.url)), "../../client/public/assets");

export function loadWorld(ships = 1, spawns?: number[], levelNo = 1, seed = 1, tunables?: Tunables): World {
  const json = JSON.parse(readFileSync(join(assets, `level${levelNo}/level.json`), "utf8"));
  const bin = new Uint8Array(readFileSync(join(assets, `level${levelNo}/collision.bin`)));
  const shipJson = JSON.parse(readFileSync(join(assets, "ships/ships.json"), "utf8"));
  const t = tunables ? { ...tunables } : createTunables();
  const masks = [];
  for (let i = 0; i < ships; i++) masks.push(buildShipMasks(decodeBaseMask(shipJson.masks[`ship${i + 1}`]), t.angleStep));
  return createWorld(parseLevel(json, bin), masks, t, ships, spawns, seed);
}

/** Build the starting world of a match config (what a replay needs). */
export const worldFromConfig = (c: MatchConfig): World => loadWorld(c.ships, c.spawns, c.level, c.seed, c.tunables);
