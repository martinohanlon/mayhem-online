import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LevelData, MatchConfig, ShipMasks, World, buildShipMasks, createWorld, decodeBaseMask, parseLevel } from "@mayhem/core";

/** Reads the converted level and ship data the client ships in packages/client/public/assets. */
export function worldFactory(assetsDir: string): (c: MatchConfig) => World {
  const ships = JSON.parse(readFileSync(join(assetsDir, "ships/ships.json"), "utf8")) as { masks: Record<string, string> };
  const levels = new Map<number, LevelData>();
  const maskCache = new Map<number, ShipMasks[]>();
  return (c) => {
    let level = levels.get(c.level);
    if (!level) {
      const d = join(assetsDir, `level${c.level}`);
      level = parseLevel(JSON.parse(readFileSync(join(d, "level.json"), "utf8")), new Uint8Array(readFileSync(join(d, "collision.bin"))));
      levels.set(c.level, level);
    }
    let masks = maskCache.get(c.tunables.angleStep);
    if (!masks) {
      masks = Array.from({ length: 4 }, (_, i) => buildShipMasks(decodeBaseMask(ships.masks[`ship${i + 1}`]), c.tunables.angleStep));
      maskCache.set(c.tunables.angleStep, masks);
    }
    return createWorld(level, masks, { ...c.tunables }, c.ships, c.spawns, c.seed);
  };
}
