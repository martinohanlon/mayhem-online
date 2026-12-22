import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { buildShipMasks, createTunables, createWorld, decodeBaseMask, parseLevel, World } from "../src";

const assets = join(dirname(fileURLToPath(import.meta.url)), "../../client/public/assets");

export function loadWorld(ships = 1, spawns?: number[], levelNo = 1): World {
  const json = JSON.parse(readFileSync(join(assets, `level${levelNo}/level.json`), "utf8"));
  const bin = new Uint8Array(readFileSync(join(assets, `level${levelNo}/collision.bin`)));
  const shipJson = JSON.parse(readFileSync(join(assets, "ships/ships.json"), "utf8"));
  const t = createTunables();
  const masks = [];
  for (let i = 0; i < ships; i++) masks.push(buildShipMasks(decodeBaseMask(shipJson.masks[`ship${i + 1}`]), t.angleStep));
  return createWorld(parseLevel(json, bin), masks, t, ships, spawns);
}
