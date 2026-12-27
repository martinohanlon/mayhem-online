import { SKILLS, SKILL_NAMES, SkillName } from "@mayhem/core";
import type { Tunables } from "@mayhem/core";
import { sound } from "./audio";

export type Controller = "human" | "turret" | "hunter";
export interface Setup { count: number; controllers: Controller[]; spawns: number[]; level: number; difficulty: SkillName }
interface View { w: number; h: number; scale: number }

/** Live panel: match setup + every feel-relevant tunable. "Reset to original" restores the C++ values. */
export function buildPanel(
  root: HTMLElement, t: Tunables, original: Readonly<Tunables>, view: View, onView: () => void, onRestart: () => void,
  setup: Setup, maxShips: number, onSound: () => void, levelNames: string[],
): { refresh: () => void } {
  root.innerHTML = "<b>Mayhem</b> (Tab hides) ";
  const reset = document.createElement("button");
  reset.textContent = "Reset tunables";
  reset.onclick = () => { Object.assign(t, original); refresh(); onRestart(); };
  root.appendChild(reset);

  const refreshers: Array<() => void> = [];
  const refresh = () => refreshers.forEach((f) => f());
  const h = (s: string) => { const e = document.createElement("h4"); e.textContent = s; root.appendChild(e); };
  const row = (label: string, el: HTMLElement) => { const r = document.createElement("label"); r.append(label); r.appendChild(el); root.appendChild(r); };

  const add = (label: string, get: () => number | boolean, set: (v: number | boolean) => void, step = "any") => {
    const inp = document.createElement("input");
    if (typeof get() === "boolean") {
      inp.type = "checkbox"; inp.checked = get() as boolean;
      inp.onchange = () => set(inp.checked);
    } else {
      inp.type = "number"; inp.step = step; inp.value = String(get());
      inp.onchange = () => { const v = parseFloat(inp.value); if (!Number.isNaN(v)) set(v); };
    }
    refreshers.push(() => { if (typeof get() === "boolean") inp.checked = get() as boolean; else inp.value = String(get()); });
    row(label, inp);
  };

  h("Match (restarts)  keys: 1-4 cycle controller, +/- players");
  add("players (2-4)", () => setup.count, (v) => { setup.count = Math.max(2, Math.min(maxShips, Math.round(v as number))); onRestart(); }, "1");
  for (let i = 0; i < maxShips; i++) {
    const sel = document.createElement("select");
    for (const c of ["human", "turret", "hunter"]) { const o = document.createElement("option"); o.value = c; o.textContent = c; sel.appendChild(o); }
    sel.onchange = () => { setup.controllers[i] = sel.value as Controller; onRestart(); };
    refreshers.push(() => { sel.value = setup.controllers[i]; sel.disabled = i >= setup.count; });
    row(`P${i + 1}`, sel);
  }
  const lsel = document.createElement("select");
  levelNames.forEach((n, i) => { const o = document.createElement("option"); o.value = String(i); o.textContent = n; lsel.appendChild(o); });
  lsel.onchange = () => { setup.level = Number(lsel.value); onRestart(); };
  refreshers.push(() => { lsel.value = String(setup.level); });
  row("level ( [ and ] keys )", lsel);
  const sp = document.createElement("input");
  sp.type = "text"; sp.style.width = "80px";
  sp.onchange = () => { const v = sp.value.split(",").map((x) => parseInt(x, 10)); if (v.every((n) => n >= 0 && n < 10)) { setup.spawns = v; onRestart(); } };
  refreshers.push(() => { sp.value = setup.spawns.slice(0, setup.count).join(","); });
  row("spawn platforms", sp);

  const dsel = document.createElement("select");
  for (const n of SKILL_NAMES) { const o = document.createElement("option"); o.value = n; o.textContent = n; dsel.appendChild(o); }
  dsel.onchange = () => { setup.difficulty = dsel.value as SkillName; onRestart(); };
  refreshers.push(() => { dsel.value = setup.difficulty; });
  row("bot difficulty", dsel);

  h("View (client only; per-view size)");
  add("view width", () => view.w, (v) => { view.w = v as number; onView(); }, "10");
  add("view height", () => view.h, (v) => { view.h = v as number; onView(); }, "10");
  add("scale (0=auto)", () => view.scale, (v) => { view.scale = v as number; onView(); }, "0.25");

  h("Sound (client only)  F9 mutes");
  add("muted", () => sound.muted, (v) => { sound.muted = v as boolean; onSound(); });
  add("volume (0-1)", () => sound.volume, (v) => { sound.volume = Math.max(0, Math.min(1, v as number)); onSound(); }, "0.05");
  add("loop hold (ticks)", () => sound.loopHoldTicks, (v) => { sound.loopHoldTicks = Math.max(0, Math.round(v as number)); }, "1");
  add("refuel pitch step", () => sound.refuelPitchStep, (v) => { sound.refuelPitchStep = v as number; }, "0.001");

  for (const name of SKILL_NAMES) { // live-editable bot skills; bots read them every decision, so changes apply at once
    h(`Bot skill: ${name}`);
    for (const k of Object.keys(SKILLS[name]) as Array<keyof typeof SKILLS.easy>) {
      add(k, () => SKILLS[name][k], (v) => { SKILLS[name][k] = v as number; }, "any");
    }
  }

  h("Sim tunables");
  for (const k of Object.keys(original) as Array<keyof Tunables>) {
    add(k, () => t[k] as number | boolean, (v) => { (t as unknown as Record<string, number | boolean>)[k] = v; },
      k === "angleStep" ? "1" : "any");
  }
  const note = document.createElement("p");
  note.textContent = "angleStep / startLives changes need a restart (R).";
  root.appendChild(note);
  refresh();
  return { refresh };
}
