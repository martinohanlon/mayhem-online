// Gamepad: what a controller's sticks and buttons mean (the "standard" layout, which an Xbox pad has in every browser).
// Pure maths with no DOM, so it can be tested; the client (`gamepad.ts` there) reads `navigator.getGamepads()` and feeds it.
import { Input } from "@mayhem/core";

/** the parts of a browser `Gamepad` this file reads */
export interface PadState {
  axes: readonly number[];
  buttons: readonly { pressed: boolean; value: number }[];
}

/** button indexes in the standard mapping (Xbox names) */
export const PAD = {
  A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, BACK: 8, START: 9, L_STICK: 10, R_STICK: 11,
  UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15,
} as const;

/** how far the stick must move before it counts, as a share of its travel; below it the stick is at rest */
export const PAD_DEAD_ZONE = 0.35;

const down = (p: PadState, i: number) => !!p.buttons[i]?.pressed || (p.buttons[i]?.value ?? 0) > 0.5;

/** the stick's x and y, with the dead zone applied (a stick at rest never drifts the ship) */
function stick(p: PadState, dead: number): { x: number; y: number } {
  const x = p.axes[0] ?? 0, y = p.axes[1] ?? 0;
  return { x: Math.abs(x) > dead ? x : 0, y: Math.abs(y) > dead ? y : 0 };
}

/**
 * Flight: left stick or D-pad turns, A or the left trigger is thrust, X or the right trigger fires,
 * B or the left bumper is the shield. Everything is a button press, as for a person at the keys.
 */
export function padInputBits(p: PadState, dead = PAD_DEAD_ZONE): number {
  const s = stick(p, dead);
  let bits = 0;
  if (s.x < 0 || down(p, PAD.LEFT)) bits |= Input.LEFT;
  if (s.x > 0 || down(p, PAD.RIGHT)) bits |= Input.RIGHT;
  if (down(p, PAD.A) || down(p, PAD.LT)) bits |= Input.THRUST;
  if (down(p, PAD.X) || down(p, PAD.RT)) bits |= Input.FIRE;
  if (down(p, PAD.B) || down(p, PAD.LB)) bits |= Input.SHIELD;
  return bits;
}

/** the menu's key codes (the same strings as a keyboard's `KeyboardEvent.code`) */
export type MenuCode = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight" | "Enter" | "Escape";

/** Menus: stick or D-pad moves, A chooses, B or Start goes back. Returns the codes held right now. */
export function padMenuHeld(p: PadState, dead = PAD_DEAD_ZONE): MenuCode[] {
  const s = stick(p, dead), held: MenuCode[] = [];
  if (s.y < 0 || down(p, PAD.UP)) held.push("ArrowUp");
  if (s.y > 0 || down(p, PAD.DOWN)) held.push("ArrowDown");
  if (s.x < 0 || down(p, PAD.LEFT)) held.push("ArrowLeft");
  if (s.x > 0 || down(p, PAD.RIGHT)) held.push("ArrowRight");
  if (down(p, PAD.A)) held.push("Enter");
  if (down(p, PAD.B)) held.push("Escape");
  return held;
}

/** Start opens the game menu while playing. */
export const padStart = (p: PadState): boolean => down(p, PAD.START);

export const MENU_REPEAT_FIRST_MS = 400;
export const MENU_REPEAT_MS = 120;

/**
 * Turns "what is held now" into key presses for a menu: a press on the first poll, then (for the directions only) again
 * after a pause and then steadily while held, as a keyboard repeats. One of these per controller.
 */
export class MenuRepeater {
  private since = new Map<MenuCode, number>(); // when each held code was last fired
  private fired = new Set<MenuCode>(); // held codes that have fired at least once
  poll(held: readonly MenuCode[], now: number): MenuCode[] {
    const out: MenuCode[] = [];
    for (const c of [...this.since.keys()]) if (!held.includes(c)) { this.since.delete(c); this.fired.delete(c); }
    for (const c of held) {
      const last = this.since.get(c);
      const dir = c.startsWith("Arrow");
      if (last === undefined) { this.since.set(c, now); out.push(c); continue; }
      if (!dir) continue; // Enter and Escape fire once per press
      const wait = this.fired.has(c) ? MENU_REPEAT_MS : MENU_REPEAT_FIRST_MS;
      if (now - last >= wait) { this.since.set(c, now); this.fired.add(c); out.push(c); }
    }
    return out;
  }
  reset(): void { this.since.clear(); this.fired.clear(); }
}
