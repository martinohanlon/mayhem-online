import { Input } from "@mayhem/core";
import { DEFAULT_TOUCH, TouchState } from "@mayhem/shared";

/**
 * The on-screen controls for a phone (DESIGN §14): a slide pad under the left thumb, and Fire / Thrust / Shield under the
 * right with Fire + Thrust where the first two overlap. The maths is in `@mayhem/shared` (`touch.ts`); this file is the DOM:
 * it turns pointer events into `TouchState` calls and reads the input bits back each tick.
 *
 * Each control is one element that captures the finger on touch-down, so a thumb can slide across it, and past its edge,
 * without lifting. Both thumbs work at once because every finger is tracked by its pointer id.
 */
export interface TouchControls {
  /** the 5-bit input from every finger that is down, for this moment */
  bits(): number;
  /** fit the control band to the canvas: `width` px wide (centred), `height` px tall */
  layout(width: number, height: number): void;
  show(on: boolean): void;
  readonly state: TouchState;
  /** true = layout() leaves the pad's dead zone alone (the ?dead= override) instead of matching it to the gap */
  keepDeadZone: boolean;
}

export function createTouchControls(host: HTMLElement, onPause: () => void): TouchControls {
  const state = new TouchState({ ...DEFAULT_TOUCH });
  host.innerHTML = `
    <div id="touch-band">
      <div class="zone" id="touch-pad"><div class="btn left"><b>&#9664;</b></div><div class="btn right"><b>&#9654;</b></div></div>
      <div class="zone" id="touch-cluster">
        <div class="btn fire"><b>FIRE</b></div><div class="btn thrust"><b>THRUST</b></div><div class="btn both"></div><div class="btn shield"><b>SHIELD</b></div>
      </div>
    </div>
    <button id="touch-pause" aria-label="Menu">&#9776;</button>`;
  const band = host.querySelector<HTMLElement>("#touch-band")!;
  const pad = host.querySelector<HTMLElement>("#touch-pad")!;
  const cluster = host.querySelector<HTMLElement>("#touch-cluster")!;
  const pause = host.querySelector<HTMLElement>("#touch-pause")!;

  // each button lights by itself, for as long as a finger is on it (Fire stays lit between its automatic shots)
  const lit = (sel: string, on: boolean) => host.querySelector(sel)!.classList.toggle("lit", on);
  const paint = () => {
    const { bits, combo } = state.held();
    lit(".left", (bits & Input.LEFT) !== 0); lit(".right", (bits & Input.RIGHT) !== 0);
    lit(".fire", (bits & Input.FIRE) !== 0); lit(".thrust", (bits & Input.THRUST) !== 0);
    lit(".both", combo); lit(".shield", (bits & Input.SHIELD) !== 0);
  };
  const wire = (el: HTMLElement, zone: "pad" | "cluster") => {
    const down = new Set<number>();
    const frac = (e: PointerEvent) => { const r = el.getBoundingClientRect(); return (e.clientX - r.left) / r.width; };
    el.addEventListener("pointerdown", (e) => {
      el.setPointerCapture(e.pointerId);
      down.add(e.pointerId);
      state.down(e.pointerId, zone, frac(e), performance.now());
      paint();
      e.preventDefault();
    });
    el.addEventListener("pointermove", (e) => { if (down.has(e.pointerId)) { state.move(e.pointerId, frac(e), performance.now()); paint(); } });
    const end = (e: PointerEvent) => { // lostpointercapture follows up/cancel, so this may run twice: harmless
      state.up(e.pointerId); down.delete(e.pointerId);
      paint();
    };
    for (const t of ["pointerup", "pointercancel", "lostpointercapture"]) el.addEventListener(t, (e) => end(e as PointerEvent));
    addEventListener("blur", () => { state.clear(); down.clear(); paint(); });
  };
  wire(pad, "pad");
  wire(cluster, "cluster");

  pause.addEventListener("pointerdown", (e) => { e.preventDefault(); e.stopPropagation(); onPause(); });
  host.addEventListener("contextmenu", (e) => e.preventDefault());
  // the browser must not scroll, zoom or select while a thumb is on the controls
  for (const t of ["touchstart", "touchmove"]) host.addEventListener(t, (e) => e.preventDefault(), { passive: false });

  const GAP = 8, BAND_PAD = 8; // px: the gap between any two buttons, and the band's padding (keep in step with --gap in index.html)
  const controls: TouchControls = {
    state,
    keepDeadZone: false,
    bits: () => state.bits(performance.now()),
    show: (on) => host.classList.toggle("hidden", !on),
    layout: (width, height) => {
      band.style.width = width + "px"; band.style.height = height + "px";
      // the pad's two buttons are as wide as they can be with the same small gap as every other pair of buttons, and that
      // gap is the dead zone (the pad is 38% of the band's inner width), so what is drawn is what the thumb gets
      if (!controls.keepDeadZone) state.tuning.deadZone = Math.min(0.3, Math.max(0.03, GAP / (0.38 * (width - 2 * BAND_PAD))));
      pause.style.right = `calc((100vw - ${width}px) / 2 + 6px)`;
    },
  };
  return controls;
}
