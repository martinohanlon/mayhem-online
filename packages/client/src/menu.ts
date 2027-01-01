/**
 * Data-driven game menu. A menu is a set of screens; a screen is a titled list of entries.
 * Features register their own screens and entries (`addScreen`, `addEntry`), so later work
 * (gamepad, online lobby, settings) extends the menu without rewriting it.
 * Keyboard: arrows (or W/S) move, left/right (or A/D) change a value, Enter/Space activates, Esc goes back.
 * Pointer/touch: tap a row; tap the left or right half of a choice row to step it.
 */
export type Entry =
  /** a button */
  | { kind: "action"; label: string | (() => string); run: () => void; hidden?: () => boolean }
  /** a value stepped through a list of options */
  | { kind: "choice"; label: string; options: () => string[]; get: () => number; set: (i: number) => void; hidden?: () => boolean; disabled?: () => boolean }
  /** opens another screen */
  | { kind: "screen"; label: string; screen: string; hidden?: () => boolean }
  /** non-interactive text */
  | { kind: "text"; label: string | (() => string); /** shown right-aligned in yellow, as a label and value (Code, ZWWP) */ value?: () => string; hidden?: () => boolean }
  /** a short line of text typed in (a real input element, so phones show their keyboard); Enter calls `submit` */
  | { kind: "input"; label: string; get: () => string; set: (v: string) => void; max: number; submit: () => void; hidden?: () => boolean };

export interface MenuScreen { id: string; title: string | (() => string); entries: Entry[]; back?: string; /** small print under the hint, e.g. the version */ footer?: string }

export class Menu {
  private screens = new Map<string, MenuScreen>();
  private stack: string[] = [];
  private cursor = 0;
  private root: HTMLElement;
  visible = false;
  /** a phone: menus get a tappable Back row (there is no Esc key) */
  touch = false;
  /** called after any change that may need the game to react (e.g. repaint); optional */
  onChange: () => void = () => {};
  /** Esc pressed on the top screen (e.g. resume the game) */
  onEscape: () => void = () => {};

  constructor(root: HTMLElement) {
    this.root = root;
    root.addEventListener("pointerdown", (e) => this.pointer(e));
    root.addEventListener("input", (e) => {
      const el = e.target as HTMLInputElement, cur = this.shown()[this.cursor];
      if (!(el instanceof HTMLInputElement) || cur?.kind !== "input") return;
      el.value = el.value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, cur.max); // codes are letters
      cur.set(el.value);
    });
  }

  /** Put the cursor on the first selectable row (e.g. a Start button that has just appeared). */
  home(): void { this.cursor = this.firstSelectable(0, 1); this.render(); }

  /** Open another screen on top of this one (Esc comes back). */
  push(id: string): void { this.stack.push(id); this.cursor = this.firstSelectable(0, 1); this.render(); }

  addScreen(s: MenuScreen): void { this.screens.set(s.id, s); }
  /** Add an entry to an existing screen; `index` places it (default: end). */
  addEntry(screenId: string, e: Entry, index?: number): void {
    const s = this.screens.get(screenId);
    if (!s) throw new Error(`no menu screen ${screenId}`);
    if (index === undefined) s.entries.push(e); else s.entries.splice(index, 0, e);
  }

  get current(): MenuScreen { return this.screens.get(this.stack[this.stack.length - 1])!; }

  show(id: string): void { this.stack = [id]; this.cursor = this.firstSelectable(0, 1); this.visible = true; this.root.classList.remove("hidden"); this.render(); }
  hide(): void { this.visible = false; this.root.classList.add("hidden"); }

  private shown(): Entry[] { return this.current.entries.filter((e) => !e.hidden?.()); }
  private selectable(e: Entry): boolean {
    return e.kind !== "text" && !(e.kind === "choice" && e.disabled?.());
  }
  private firstSelectable(from: number, dir: 1 | -1): number {
    const es = this.stack.length ? this.shown() : this.screens.get(this.stack[0])?.entries ?? [];
    for (let k = 0; k < es.length; k++) {
      const i = (((from + dir * k) % es.length) + es.length) % es.length;
      if (this.selectable(es[i])) return i;
    }
    return 0;
  }

  private text(s: string | (() => string)): string { return typeof s === "function" ? s() : s; }

  private activate(e: Entry): void {
    if (e.kind === "action") e.run();
    else if (e.kind === "screen") { this.stack.push(e.screen); this.cursor = this.firstSelectable(0, 1); }
    else if (e.kind === "choice") this.step(e, 1);
    this.render();
  }
  private step(e: Entry & { kind: "choice" }, d: number): void {
    const n = e.options().length;
    if (n) e.set(((e.get() + d) % n + n) % n);
    this.onChange();
  }
  private back(): void {
    if (this.stack.length > 1) { this.stack.pop(); this.cursor = this.firstSelectable(0, 1); this.render(); }
    else if (this.current.back) this.show(this.current.back);
    else this.onEscape();
  }

  /** Returns true if the key was consumed. */
  key(code: string): boolean {
    if (!this.visible) return false;
    const es = this.shown();
    const move = (d: 1 | -1) => { this.cursor = this.firstSelectable(this.cursor + d, d); };
    const cur = es[this.cursor];
    if (cur?.kind === "input" && document.activeElement instanceof HTMLInputElement && this.root.contains(document.activeElement)) {
      // typing in the field: only these keys leave it; everything else is the browser's to type
      if (code === "Enter" || code === "NumpadEnter") { cur.submit(); return true; }
      if (code === "Escape") { this.back(); return true; }
      if (code !== "ArrowDown" && code !== "ArrowUp") return false;
    }
    switch (code) {
      case "ArrowDown": case "KeyS": move(1); break;
      case "ArrowUp": case "KeyW": move(-1); break;
      case "ArrowLeft": case "KeyA": if (cur?.kind === "choice" && !cur.disabled?.()) this.step(cur, -1); break;
      case "ArrowRight": case "KeyD": if (cur?.kind === "choice" && !cur.disabled?.()) this.step(cur, 1); break;
      case "Enter": case "Space": case "NumpadEnter": if (cur && this.selectable(cur)) this.activate(cur); return true;
      case "Escape": this.back(); break;
      default: return true; // swallow everything else while the menu is open
    }
    this.render();
    return true;
  }

  /** Esc, or the phone's Back button: go back one screen, or let the game decide at the top. */
  escape(): void { if (this.visible) this.back(); }

  private pointer(e: PointerEvent): void {
    if ((e.target as HTMLElement).closest("[data-back]")) { this.back(); return; }
    const row = (e.target as HTMLElement).closest<HTMLElement>("[data-i]");
    if (!row) return;
    const es = this.shown(), i = Number(row.dataset.i), ent = es[i];
    if (!ent || !this.selectable(ent)) return;
    this.cursor = i;
    if (ent.kind === "input") { this.render(); return; }
    if (ent.kind === "choice") {
      const r = row.getBoundingClientRect();
      this.step(ent, e.clientX < r.left + r.width / 2 ? -1 : 1);
      this.render();
    } else this.activate(ent);
  }

  render(): void {
    if (!this.visible) return;
    const s = this.current, es = this.shown();
    if (this.cursor >= es.length) this.cursor = this.firstSelectable(0, 1);
    const rows = es.map((e, i) => {
      const sel = i === this.cursor ? " sel" : "", dis = this.selectable(e) ? "" : " dis";
      if (e.kind === "choice") {
        const opts = e.options();
        return `<div class="row${sel}${dis}" data-i="${i}"><span>${esc(e.label)}</span><span class="val">&lsaquo; ${esc(opts[e.get()] ?? "")} &rsaquo;</span></div>`;
      }
      if (e.kind === "input") {
        return `<div class="row${sel}" data-i="${i}"><span>${esc(e.label)}</span><input class="code" maxlength="${e.max}" value="${esc(e.get())}" autocomplete="off" autocapitalize="characters" spellcheck="false" inputmode="text"></div>`;
      }
      if (e.kind === "text") return `<div class="row note${sel}"><span>${esc(this.text(e.label))}</span>${e.value ? `<span class="val">${esc(e.value())}</span>` : ""}</div>`;
      const arrow = e.kind === "screen" ? `<span class="val">&rsaquo;</span>` : "";
      return `<div class="row${e.kind === "action" ? " act" : ""}${sel}" data-i="${i}"><span>${esc(e.kind === "action" ? this.text(e.label) : e.label)}</span>${arrow}</div>`;
    }).join("");
    const canBack = this.stack.length > 1 || !!s.back;
    const hint = canBack ? "Esc back" : "";
    const back = this.touch && canBack ? `<div class="row" data-back="1"><span>&lsaquo; Back</span></div>` : "";
    const help = this.touch ? "" : // a phone needs no hint: the buttons are plain to see
       `&uarr;&darr; move &middot; &larr;&rarr; change &middot; Enter select ${hint ? "&middot; " + hint : ""}`;
    this.root.innerHTML = `<div class="box"><h2>${esc(typeof s.title === "function" ? s.title() : s.title)}</h2>${rows}${back}${help ? `<div class="hint">${help}</div>` : ""}${s.footer ? `<div class="hint foot">${esc(s.footer)}</div>` : ""}</div>`;
    if (es[this.cursor]?.kind === "input") this.root.querySelector<HTMLInputElement>("input")?.focus(); // the field under the cursor takes the keyboard
  }
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
