export interface Platform { xmin: number; xmax: number; yflat: number }

/** A box that teleports a ship to `to` (velocity kept). Missing bounds are open-ended. */
export interface Warp {
  from: { xmin?: number; xmax?: number; ymin?: number; ymax?: number };
  to: { x: number; y: number };
}

export interface LevelJson {
  id: string;
  name?: string;
  width: number;
  height: number;
  platforms: Platform[];
  edge: { leftx: number; rightx: number; topy: number; bottomy: number; wrapx: boolean; wrapy: boolean };
  warps?: Warp[];
  assets: Record<string, string>;
}

export interface LevelData {
  id: string;
  width: number;
  height: number;
  /** 1 byte per pixel, row-major; 1 = solid. */
  solid: Uint8Array;
  platforms: Platform[];
  edge: LevelJson["edge"];
  warps: Warp[];
}

/** Unpack a 1-bit-per-pixel MSB-first buffer (as written by tools/convert_assets.py). */
export function unpackBits(packed: Uint8Array, count: number): Uint8Array {
  const out = new Uint8Array(count);
  for (let i = 0; i < count; i++) out[i] = (packed[i >> 3] >> (7 - (i & 7))) & 1;
  return out;
}

export function parseLevel(json: LevelJson, collisionBin: Uint8Array): LevelData {
  return {
    id: json.id,
    width: json.width,
    height: json.height,
    solid: unpackBits(collisionBin, json.width * json.height),
    platforms: json.platforms,
    edge: json.edge,
    warps: json.warps ?? [],
  };
}

export const isSolid = (l: LevelData, x: number, y: number) => l.solid[y * l.width + x] === 1;
