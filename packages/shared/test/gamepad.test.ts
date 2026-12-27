import { describe, expect, it } from "vitest";
import { Input } from "@mayhem/core";
import { MENU_REPEAT_FIRST_MS, MENU_REPEAT_MS, MenuRepeater, PAD, PadState, padInputBits, padMenuHeld, padStart } from "../src";

/** a pad with nothing pressed; `press` lists button indexes, `axes` the sticks' [lx, ly] */
function pad(press: number[] = [], axes: [number, number] = [0, 0]): PadState {
  return {
    axes: [axes[0], axes[1], 0, 0],
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: press.includes(i), value: press.includes(i) ? 1 : 0 })),
  };
}

describe("flying with a pad", () => {
  it("does nothing with the pad at rest, even when the stick drifts a little", () => {
    expect(padInputBits(pad())).toBe(0);
    expect(padInputBits(pad([], [0.2, -0.3]))).toBe(0);
  });
  it("turns with the left stick or the D-pad", () => {
    expect(padInputBits(pad([], [-0.9, 0]))).toBe(Input.LEFT);
    expect(padInputBits(pad([], [0.9, 0]))).toBe(Input.RIGHT);
    expect(padInputBits(pad([PAD.LEFT]))).toBe(Input.LEFT);
    expect(padInputBits(pad([PAD.RIGHT]))).toBe(Input.RIGHT);
  });
  it("thrusts on A or the left trigger, fires on X or the right trigger, shields on B or the left bumper", () => {
    expect(padInputBits(pad([PAD.A]))).toBe(Input.THRUST);
    expect(padInputBits(pad([PAD.LT]))).toBe(Input.THRUST);
    expect(padInputBits(pad([PAD.X]))).toBe(Input.FIRE);
    expect(padInputBits(pad([PAD.RT]))).toBe(Input.FIRE);
    expect(padInputBits(pad([PAD.B]))).toBe(Input.SHIELD);
    expect(padInputBits(pad([PAD.LB]))).toBe(Input.SHIELD);
  });
  it("leaves the right bumper unused", () => {
    expect(padInputBits(pad([PAD.RB]))).toBe(0);
  });
  it("combines: turn while thrusting and firing", () => {
    expect(padInputBits(pad([PAD.A, PAD.X], [-1, 0]))).toBe(Input.LEFT | Input.THRUST | Input.FIRE);
  });
  it("counts a trigger that reports only a value (no pressed flag) once it is past half way", () => {
    const p: PadState = { axes: [0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: false, value: i === PAD.LT ? 0.8 : 0.2 })) };
    expect(padInputBits(p)).toBe(Input.THRUST);
  });
  it("copes with a pad that reports fewer buttons or axes", () => {
    expect(padInputBits({ axes: [], buttons: [] })).toBe(0);
  });
});

describe("menus with a pad", () => {
  it("stick or D-pad moves, A is Enter, B is Escape", () => {
    expect(padMenuHeld(pad([PAD.UP]))).toEqual(["ArrowUp"]);
    expect(padMenuHeld(pad([], [0, 0.9]))).toEqual(["ArrowDown"]);
    expect(padMenuHeld(pad([PAD.LEFT]))).toEqual(["ArrowLeft"]);
    expect(padMenuHeld(pad([], [0.9, 0]))).toEqual(["ArrowRight"]);
    expect(padMenuHeld(pad([PAD.A]))).toEqual(["Enter"]);
    expect(padMenuHeld(pad([PAD.B]))).toEqual(["Escape"]);
    expect(padMenuHeld(pad())).toEqual([]);
  });
  it("Start is its own button", () => {
    expect(padStart(pad([PAD.START]))).toBe(true);
    expect(padStart(pad([PAD.A]))).toBe(false);
  });
});

describe("menu key repeat", () => {
  it("fires a held direction once, pauses, then repeats steadily", () => {
    const r = new MenuRepeater();
    expect(r.poll(["ArrowDown"], 0)).toEqual(["ArrowDown"]);
    expect(r.poll(["ArrowDown"], MENU_REPEAT_FIRST_MS - 1)).toEqual([]);
    expect(r.poll(["ArrowDown"], MENU_REPEAT_FIRST_MS)).toEqual(["ArrowDown"]);
    expect(r.poll(["ArrowDown"], MENU_REPEAT_FIRST_MS + MENU_REPEAT_MS - 1)).toEqual([]);
    expect(r.poll(["ArrowDown"], MENU_REPEAT_FIRST_MS + MENU_REPEAT_MS)).toEqual(["ArrowDown"]);
  });
  it("fires Enter once per press, however long it is held, and again after a release", () => {
    const r = new MenuRepeater();
    expect(r.poll(["Enter"], 0)).toEqual(["Enter"]);
    expect(r.poll(["Enter"], 5000)).toEqual([]);
    expect(r.poll([], 5100)).toEqual([]);
    expect(r.poll(["Enter"], 5200)).toEqual(["Enter"]);
  });
  it("starts the delay again after a release", () => {
    const r = new MenuRepeater();
    r.poll(["ArrowUp"], 0);
    r.poll([], 10);
    expect(r.poll(["ArrowUp"], 20)).toEqual(["ArrowUp"]);
    expect(r.poll(["ArrowUp"], 20 + MENU_REPEAT_MS)).toEqual([]);
  });
});
