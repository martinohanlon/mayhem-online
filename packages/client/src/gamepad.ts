/**
 * Controllers: reads the browser's Gamepad API and turns it into the same input bits as the keys (the mapping is in
 * `shared/src/gamepad.ts`). A pad is only visible to a page after one of its buttons has been pressed once.
 * Pads are numbered in the order they are connected: the first is for ship 1, and so on; a lone human can use any pad.
 */
import { MenuCode, MenuRepeater, PadState, padInputBits, padMenuHeld, padStart } from "@mayhem/shared";

export interface Gamepads {
  /** how many standard-layout pads are connected right now */
  count(): number;
  /** flight bits for the `i`th pad (0 if there is none) */
  bits(i: number): number;
  /** flight bits from every pad together */
  anyBits(): number;
  /** menu key presses since the last call (with key repeat), from every pad */
  menuKeys(now: number): MenuCode[];
  /** true once each time Start goes down on any pad */
  startPressed(): boolean;
  /** called when a pad is plugged in or removed */
  onChange: ((count: number) => void) | null;
}

export function createGamepads(): Gamepads {
  const get = (): PadState[] => {
    const all = navigator.getGamepads ? Array.from(navigator.getGamepads()) : [];
    return all.filter((g): g is Gamepad => !!g && g.connected && g.mapping === "standard");
  };
  const repeat = new MenuRepeater();
  let startWas = false;
  const api: Gamepads = {
    onChange: null,
    count: () => get().length,
    bits: (i) => { const p = get()[i]; return p ? padInputBits(p) : 0; },
    anyBits: () => get().reduce((b, p) => b | padInputBits(p), 0),
    menuKeys(now) {
      const held = new Set<MenuCode>();
      for (const p of get()) for (const c of padMenuHeld(p)) held.add(c);
      return repeat.poll([...held], now);
    },
    startPressed() {
      const now = get().some(padStart);
      const edge = now && !startWas;
      startWas = now;
      return edge;
    },
  };
  addEventListener("gamepadconnected", () => api.onChange?.(api.count()));
  addEventListener("gamepaddisconnected", () => { repeat.reset(); api.onChange?.(api.count()); });
  return api;
}
