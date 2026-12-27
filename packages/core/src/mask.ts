import { SIN, COS, normAngle } from "./tables";
import { unpackBits } from "./level";

export const SHIP_SIZE = 32;

/** Per-rotation-frame 32x32 collision masks for one ship. */
export interface ShipMasks {
  frames: number;
  angleStep: number;
  /** frames * 32 * 32 bytes, 1 = solid */
  data: Uint8Array;
}

export const decodeBaseMask = (b64: string): Uint8Array => {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return unpackBits(bytes, SHIP_SIZE * SHIP_SIZE);
};

/**
 * Build rotated masks from the base (unrotated) 32x32 mask, nearest-neighbour about the
 * sprite centre — the same approach the original takes (draw rotated sprite, keep non-black).
 * NOTE: not guaranteed pixel-identical to Allegro's rasteriser; to be verified in play-testing.
 * Frame count = 360/step + 1 (one spare for rounding, as the original).
 */
export function buildShipMasks(base: Uint8Array, angleStep: number): ShipMasks {
  const frames = Math.floor(360 / angleStep) + 1;
  const data = new Uint8Array(frames * SHIP_SIZE * SHIP_SIZE);
  const c = SHIP_SIZE / 2;
  for (let f = 0; f < frames; f++) {
    const a = normAngle(f * angleStep);
    const s = SIN[a], co = COS[a];
    for (let y = 0; y < SHIP_SIZE; y++) {
      for (let x = 0; x < SHIP_SIZE; x++) {
        // inverse rotation of the destination pixel centre (screen coords, y down, clockwise-positive)
        const dx = x + 0.5 - c, dy = y + 0.5 - c;
        const sx = Math.floor(dx * co + dy * s + c);
        const sy = Math.floor(-dx * s + dy * co + c);
        if (sx >= 0 && sx < SHIP_SIZE && sy >= 0 && sy < SHIP_SIZE && base[sy * SHIP_SIZE + sx]) {
          data[(f * SHIP_SIZE + y) * SHIP_SIZE + x] = 1;
        }
      }
    }
  }
  return { frames, angleStep, data };
}
