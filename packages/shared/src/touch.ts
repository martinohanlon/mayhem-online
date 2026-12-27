// Touch controls: what a finger on the screen means. DESIGN §14 has the layout and the reasoning.
// Pure maths with no DOM, so it can be tested; the client (`touch.ts` there) feeds it pointer events and reads the bits.
import { Input } from "@mayhem/core";

export interface TouchTuning {
  /** share of the slide pad's width, centred, where neither rotate key is held */
  deadZone: number;
  /** while Fire is held it fires again every this many ticks (a person can tap faster than that) */
  autoFireTicks: number;
  /** how long each automatic shot holds the fire bit; the sim fires on the press edge, so this is the pulse width */
  pulseTicks: number;
  /**
   * A touch on the slide pad that ends sooner than this turns the ship exactly one step (one tick of rotation, 8 degrees),
   * however long the tap was, so a tap aims in small amounts. A touch held longer turns continuously from this point on.
   * 0 turns the old way: the ship turns for as long as the finger is down (a tap is then 2 to 4 steps).
   */
  tapMs: number;
}
export const DEFAULT_TOUCH: TouchTuning = { deadZone: 0.2, autoFireTicks: 10, pulseTicks: 2, tapMs: 50 };

const TICK_MS = 25; // the sim's step (40 Hz)

/**
 * Where the right thumb's cluster divides, as shares of its width, left to right: Fire | Fire + Thrust | Thrust | Shield.
 * The two inner edges bound the combined target where the Fire and Thrust buttons overlap.
 */
export const CLUSTER_EDGES: readonly [number, number, number] = [0.3, 0.46, 0.72];

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);

/** The slide pad: `frac` is the finger's position across the pad (0 = left edge, 1 = right edge; clamped). */
export function padBits(frac: number, deadZone = DEFAULT_TOUCH.deadZone): number {
  const f = clamp01(frac), half = clamp01(deadZone) / 2;
  if (f < 0.5 - half) return Input.LEFT;
  if (f > 0.5 + half) return Input.RIGHT;
  return 0;
}

/** The fire/thrust/shield cluster: `frac` is the finger's position across it. */
export function clusterBits(frac: number): number {
  const f = clamp01(frac);
  if (f < CLUSTER_EDGES[0]) return Input.FIRE;
  if (f < CLUSTER_EDGES[1]) return Input.FIRE | Input.THRUST;
  if (f < CLUSTER_EDGES[2]) return Input.THRUST;
  return Input.SHIELD;
}

/** Is the automatic fire pulse up, `heldMs` after Fire was touched? The first pulse is at once (0 ms). */
export function autoFire(heldMs: number, t: TouchTuning = DEFAULT_TOUCH): boolean {
  if (heldMs < 0) return false;
  return heldMs % (t.autoFireTicks * TICK_MS) < t.pulseTicks * TICK_MS;
}

type Zone = "pad" | "cluster";
interface Finger { zone: Zone; frac: number; fireSince: number | null; padDir: number; padSince: number }

/**
 * Every finger that is down, and the input they add up to. The pad and the cluster are each one control, so a finger
 * that slides across them changes state without lifting. Fire is a pulse: a tap fires once at once, and a finger that stays
 * on Fire (or Fire + Thrust) keeps firing at the auto-fire rate. `latchMs` keeps the fire bit up long enough for the 40 Hz
 * input sampling to see even a very short tap.
 */
export class TouchState {
  tuning: TouchTuning;
  private fingers = new Map<number, Finger>();
  private latchUntil = 0;
  private nudge = 0; // rotate bits owed to the next sample: a tap's one step, held until a tick has seen it

  constructor(tuning: TouchTuning = { ...DEFAULT_TOUCH }) { this.tuning = tuning; }

  get active(): number { return this.fingers.size; }

  down(id: number, zone: Zone, frac: number, now: number): void {
    const f: Finger = { zone, frac, fireSince: null, padDir: 0, padSince: 0 };
    this.fingers.set(id, f);
    this.update(f, now);
  }
  move(id: number, frac: number, now: number): void {
    const f = this.fingers.get(id);
    if (!f) return;
    f.frac = frac;
    this.update(f, now);
  }
  up(id: number): void { this.fingers.delete(id); }
  clear(): void { this.fingers.clear(); }

  private update(f: Finger, now: number): void {
    if (f.zone === "pad") {
      const d = padBits(f.frac, this.tuning.deadZone);
      if (d !== f.padDir) { // a new direction (or the middle): its clock starts now, and a tap is owed one step
        f.padDir = d; f.padSince = now;
        if (d && this.tuning.tapMs > 0) this.nudge |= d;
      }
    }
    const fire = f.zone === "cluster" && (clusterBits(f.frac) & Input.FIRE) !== 0;
    if (fire && f.fireSince === null) { f.fireSince = now; this.latchUntil = Math.max(this.latchUntil, now + this.tuning.pulseTicks * TICK_MS); }
    else if (!fire) f.fireSince = null;
  }

  /**
   * What the fingers are on right now, for lighting the buttons: unlike `bits` this does not pulse, so Fire stays lit while
   * it is held. `combo` is true while a finger is on the overlap of Fire and Thrust.
   */
  held(): { bits: number; combo: boolean } {
    let bits = 0, combo = false;
    for (const f of this.fingers.values()) {
      if (f.zone === "pad") { bits |= padBits(f.frac, this.tuning.deadZone); continue; }
      const c = clusterBits(f.frac);
      bits |= c;
      if (c === (Input.FIRE | Input.THRUST)) combo = true;
    }
    return { bits, combo };
  }

  /** The 5-bit input to send this tick. */
  bits(now: number): number {
    let bits = this.nudge, fire = now < this.latchUntil;
    this.nudge = 0;
    for (const f of this.fingers.values()) {
      if (f.zone === "pad") {
        // held past tapMs it is a turn, not a tap: from there the ship turns for as long as the finger stays
        if (f.padDir && now - f.padSince >= this.tuning.tapMs) bits |= f.padDir;
        continue;
      }
      bits |= clusterBits(f.frac) & ~Input.FIRE;
      if (f.fireSince !== null && autoFire(now - f.fireSince, this.tuning)) fire = true;
    }
    return fire ? bits | Input.FIRE : bits;
  }
}
