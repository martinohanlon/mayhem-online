// Proximity sound: how loud, and on which side, another ship sounds to the listener (online play: your own ship).
// Pure maths so it can be tested; the client's audio (`audio.ts`) applies it to each ship's sound bus.

/** Distance (px) beyond which another ship is not heard at all. About one screen. */
export const HEAR_DISTANCE = 500;

/** Gunfire is the biggest threat, so it carries further than engines and explosions. */
export const SHOT_HEAR_DISTANCE = 800;

export interface Proximity {
  /** 0..1 volume */
  gain: number;
  /** -1 (left) .. 1 (right) */
  pan: number;
}

/**
 * `dx`, `dy`: the other ship's position minus the listener's. Volume falls off smoothly (squared) to silence at `hear`,
 * and the pan follows the horizontal offset (up to 0.8 so a ship far to one side is not in one ear only).
 */
export function proximity(dx: number, dy: number, hear = HEAR_DISTANCE): Proximity {
  const d = Math.hypot(dx, dy);
  if (d >= hear) return { gain: 0, pan: 0 };
  const near = 1 - d / hear;
  return { gain: near * near, pan: Math.max(-1, Math.min(1, dx / (hear * 0.5))) * 0.8 };
}

/**
 * Did this ship fire during the last tick? Online, other ships are predicted by holding their last input, so the "fire
 * pressed" edge never shows for them; what does show is a bullet slot that was free before and is in flight now, next to
 * the ship. Another player's bullet only shows up here when a server snapshot arrives, by which time it has flown for the
 * snapshot's age (up to ~10 ticks on a slow link, ~5 px each), so `reach` is generous: a bullet starts ~23 px from the
 * ship's centre; one that appears much further away than `reach` is a rollback artefact, not a shot. `prevFree` is each
 * bullet slot's state at the previous tick, or undefined on the first tick (nothing to compare with).
 */
export function firedThisTick(
  prevFree: boolean[] | undefined,
  ship: { x: number; y: number; bullets: Array<{ free: boolean; x: number; y: number }> },
  reach = 90,
): boolean {
  if (!prevFree) return false;
  const cx = ship.x + 15, cy = ship.y + 16;
  return ship.bullets.some((b, i) => !b.free && prevFree[i] === true && Math.hypot(b.x - cx, b.y - cy) <= reach);
}
