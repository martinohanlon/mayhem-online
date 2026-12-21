import {
  BotState, Input, LevelJson, ORIGINAL_TUNABLES, ShipMasks, Tunables, World, botInput, buildShipMasks, createBot,
  createTunables, createWorld, decodeBaseMask, parseLevel, step,
} from "@mayhem/core";
import { Controller, Setup, buildPanel } from "./panel";

const TICK = 1 / 40; // the sim's fixed step: the original's 0.025 s time base
const SHIP = 32;
const MAX_SHIPS = 4;
const MAP_GAP = 110; // centre column holding the shared minimap (the original used 10% of screen width)
const ROW_GAP = 6;
const MINI_SCALE = 8; // minimap = level / 8 (99x150 for level 1)
const SHIP_COLORS = ["#e44", "#4d4", "#58f", "#fd3"];

const load = async <T>(url: string, kind: "json" | "bin" = "json"): Promise<T> => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return (kind === "json" ? r.json() : new Uint8Array(await r.arrayBuffer())) as T;
};
const image = (url: string) => new Promise<HTMLImageElement>((res, rej) => {
  const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error(url)); i.src = url;
});

interface ShipImages { normal: HTMLImageElement; thrust: HTMLImageElement; thrust2: HTMLImageElement; shield: HTMLImageElement }

// Keyboard sets, from the original README (set 2's numpad keys are also accepted; arrows + Space/Enter for laptops)
const KEYS: Array<{ left: string[]; right: string[]; thrust: string[]; shield: string[]; fire: string[] }> = [
  { left: ["KeyZ"], right: ["KeyX"], thrust: ["KeyV"], shield: ["KeyC"], fire: ["KeyG"] },
  { left: ["ArrowLeft"], right: ["ArrowRight"], thrust: ["ArrowUp", "Numpad0"], shield: ["ArrowDown", "NumpadDecimal"], fire: ["Space", "Enter", "NumpadEnter"] },
  { left: ["KeyB"], right: ["KeyN"], thrust: ["KeyM"], shield: ["Comma"], fire: ["KeyL"] },
  { left: ["KeyY"], right: ["KeyU"], thrust: ["KeyI"], shield: ["KeyO"], fire: ["Digit0"] },
];

interface Rect { x: number; y: number; w: number; h: number }

async function main() {
  const A = "/assets/";
  const [levelJson, bin, shipsJson, map, mini, boom] = await Promise.all([
    load<LevelJson>(A + "level1/level.json"),
    load<Uint8Array>(A + "level1/collision.bin", "bin"),
    load<{ masks: Record<string, string> }>(A + "ships/ships.json"),
    image(A + "level1/map.png"),
    image(A + "level1/minimap.png"),
    image(A + "fx/explosion.png"),
  ]);
  const shipImgs: ShipImages[] = [];
  for (let n = 1; n <= MAX_SHIPS; n++) {
    const [normal, thrust, thrust2, shield] = await Promise.all(
      ["", "_thrust", "_thrust2", "_shield"].map((sfx) => image(`${A}ships/ship${n}${sfx}.png`)));
    shipImgs.push({ normal, thrust, thrust2, shield });
  }

  const tunables: Tunables = createTunables();
  const level = parseLevel(levelJson, bin);
  const q = new URLSearchParams(location.search);
  const setup: Setup = {
    count: Math.min(MAX_SHIPS, Math.max(2, Number(q.get("players")) || 2)),
    controllers: ["human", "hunter", "hunter", "hunter"] as Controller[], // P1 human, the rest hunter bots
    spawns: (q.get("spawns") ?? "0,1,2,3").split(",").map(Number),
  };
  const makeMasks = (): ShipMasks[] =>
    Array.from({ length: MAX_SHIPS }, (_, i) => buildShipMasks(decodeBaseMask(shipsJson.masks[`ship${i + 1}`]), tunables.angleStep));
  let world: World = createWorld(level, makeMasks(), tunables, setup.count, setup.spawns);

  // --- view settings (client only; viewport size is a tunable to discover during dev) ---
  const view = { w: 360, h: 520, scale: 0 /* 0 = auto fit */ }; // per-view size; with 3-4 views the height is halved
  const canvas = document.getElementById("game") as HTMLCanvasElement;
  const ctx = canvas.getContext("2d")!;

  /** One view per ship, bots included: the screen always shows every player (as the original). */
  const viewShips = (): number[] => world.ships.map((_, i) => i);

  interface Layout { W: number; H: number; views: Rect[]; mini: Rect }
  const layoutFor = (n: number): Layout => {
    const vw = view.w, vh = n >= 3 ? Math.floor(view.h / 2) : view.h;
    const right = vw + MAP_GAP;
    const rects: Rect[] = [{ x: 0, y: 0, w: vw, h: vh }, { x: right, y: 0, w: vw, h: vh },
      { x: 0, y: vh + ROW_GAP, w: vw, h: vh }, { x: right, y: vh + ROW_GAP, w: vw, h: vh }];
    const views = rects.slice(0, n);
    const W = n === 1 ? vw + MAP_GAP : 2 * vw + MAP_GAP;
    const H = n >= 3 ? 2 * vh + ROW_GAP : vh;
    const mw = Math.ceil(level.width / MINI_SCALE), mh = Math.ceil(level.height / MINI_SCALE);
    return { W, H, views, mini: { x: vw + Math.floor((MAP_GAP - mw) / 2), y: Math.floor((H - mh) / 2), w: mw, h: mh } };
  };
  let layout = layoutFor(viewShips().length);
  const resize = () => {
    layout = layoutFor(viewShips().length);
    canvas.width = layout.W; canvas.height = layout.H;
    const fit = Math.min(innerWidth / layout.W, innerHeight / layout.H);
    const s = view.scale || (fit >= 1 ? Math.floor(fit) : fit);
    canvas.style.width = layout.W * s + "px"; canvas.style.height = layout.H * s + "px";
    ctx.imageSmoothingEnabled = false;
  };
  addEventListener("resize", resize);

  // --- input ---
  const down = new Set<string>();
  const state = { paused: false, slow: false, stepOnce: false };
  const bots: Array<BotState | null> = [];
  const resetBots = () => setup.controllers.forEach((c, i) => { bots[i] = c === "human" ? null : createBot(c); });
  let panel: { refresh: () => void };
  const restart = () => {
    setup.spawns = Array.from({ length: setup.count }, (_, i) => (Number.isInteger(setup.spawns[i]) ? setup.spawns[i] : i));
    world = createWorld(level, makeMasks(), tunables, setup.count, setup.spawns);
    resetBots(); prev = snap(); resize(); panel?.refresh();
  };
  const cycleController = (i: number) => {
    const order: Controller[] = ["human", "turret", "hunter"];
    setup.controllers[i] = order[(order.indexOf(setup.controllers[i]) + 1) % order.length];
    restart();
  };
  addEventListener("keydown", (e) => {
    const gameKey = e.code.startsWith("Arrow") || e.code === "Space" || e.code === "Enter";
    if (e.repeat) { if (gameKey) e.preventDefault(); return; }
    if (e.code === "Tab") { document.getElementById("panel")!.classList.toggle("hidden"); e.preventDefault(); return; }
    if (e.code === "KeyR") restart();
    if (e.code === "KeyP") state.paused = !state.paused;
    if (e.code === "KeyT") state.slow = !state.slow;
    if (e.code === "Backslash") { state.paused = true; state.stepOnce = true; }
    if (e.code === "Equal" || e.code === "NumpadAdd") { setup.count = Math.min(MAX_SHIPS, setup.count + 1); restart(); }
    if (e.code === "Minus" || e.code === "NumpadSubtract") { setup.count = Math.max(2, setup.count - 1); restart(); }
    if (/^Digit[1-4]$/.test(e.code) && !e.ctrlKey) { const i = Number(e.code[5]) - 1; if (i < setup.count) cycleController(i); }
    down.add(e.code);
    if (gameKey) e.preventDefault();
  });
  addEventListener("keyup", (e) => down.delete(e.code));
  addEventListener("blur", () => down.clear());
  const any = (c: string[]) => c.some((k) => down.has(k));
  const humanInput = (i: number) => {
    const humans = setup.controllers.slice(0, setup.count).filter((c) => c === "human").length;
    // a lone human can use any key set; with several humans, ship i uses key set i
    const sets = humans === 1 ? KEYS : [KEYS[i]];
    let bits = 0;
    for (const k of sets) {
      bits |= (any(k.left) ? Input.LEFT : 0) | (any(k.right) ? Input.RIGHT : 0) | (any(k.thrust) ? Input.THRUST : 0) |
        (any(k.shield) ? Input.SHIELD : 0) | (any(k.fire) ? Input.FIRE : 0);
    }
    return bits;
  };
  const sampleInputs = (): number[] =>
    world.ships.map((_, i) => (setup.controllers[i] === "human" ? humanInput(i) : botInput(world, i, bots[i]!)));

  panel = buildPanel(document.getElementById("panel")!, tunables, ORIGINAL_TUNABLES, view, resize, restart, setup, MAX_SHIPS);

  // --- fixed-timestep loop with render interpolation ---
  const snap = () => world.ships.map((s) => ({ px: s.px, py: s.py }));
  let prev = snap();
  resize();
  let acc = 0, last = performance.now(), ticksThisSec = 0, tps = 0, tpsT = last;

  function frame(now: number) {
    let dt = (now - last) / 1000; last = now;
    dt = Math.min(dt, 0.25);
    if (!state.paused) acc += dt * (state.slow ? 0.25 : 1);
    let n = 0;
    const doTick = () => { prev = snap(); step(world, sampleInputs()); ticksThisSec++; };
    while (acc >= TICK && n < 8) { doTick(); acc -= TICK; n++; }
    if (n === 8) acc = 0;
    if (state.stepOnce) { doTick(); state.stepOnce = false; }
    if (now - tpsT >= 1000) { tps = ticksThisSec; ticksThisSec = 0; tpsT = now; }
    render(state.paused ? 1 : acc / TICK);
    requestAnimationFrame(frame);
  }

  function interp(i: number, alpha: number): [number, number] {
    const s = world.ships[i], p = prev[i];
    // interpolate between previous and current tick, but not across respawn teleports
    if (p && Math.abs(s.px - p.px) < 40 && Math.abs(s.py - p.py) < 40) return [p.px + (s.px - p.px) * alpha, p.py + (s.py - p.py) * alpha];
    return [s.px, s.py];
  }

  function drawView(r: Rect, shipIdx: number, alpha: number) {
    const me = world.ships[shipIdx];
    const [mx, my] = interp(shipIdx, alpha);
    // camera follows the ship, clamped to the level (as the original)
    let cx = Math.round(mx + SHIP / 2 - r.w / 2), cy = Math.round(my + SHIP / 2 - r.h / 2);
    cx = Math.max(0, Math.min(level.width - r.w, cx));
    cy = Math.max(0, Math.min(level.height - r.h, cy));

    ctx.save();
    ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip();
    ctx.translate(r.x, r.y);
    ctx.fillStyle = "#000"; ctx.fillRect(0, 0, r.w, r.h);
    ctx.drawImage(map, cx, cy, r.w, r.h, 0, 0, r.w, r.h);

    // bullets and debris: 2x2 white "big pixels", as the original
    ctx.fillStyle = "#fff";
    for (const s of world.ships) {
      for (const b of s.bullets) if (!b.free) ctx.fillRect(b.x - cx, b.y - cy - 1, 2, 2);
      for (const d of s.debris) if (d.active) ctx.fillRect(d.x - cx, d.y - cy - 1, 2, 2);
    }

    // every ship is drawn in every view
    for (let i = 0; i < world.ships.length; i++) {
      const s = world.ships[i];
      const [ix, iy] = interp(i, alpha);
      const dx = Math.round(ix) - cx, dy = Math.round(iy) - cy;
      if (dx < -SHIP || dy < -SHIP || dx > r.w || dy > r.h) continue; // off-screen
      if (s.explode) {
        if (s.explodeTick < world.tunables.explosionTicks) {
          const f = Math.min(23, Math.floor(s.explodeTick / 2));
          ctx.drawImage(boom, f * 32, 0, 32, 32, dx, dy, 32, 32);
        }
      } else {
        const im = shipImgs[i];
        const img = s.shield && s.shieldForce > 0 ? im.shield : s.thrust > 0 ? (s.thrustMax > 0.4 ? im.thrust2 : im.thrust) : im.normal;
        ctx.save();
        ctx.translate(dx + SHIP / 2, dy + SHIP / 2);
        ctx.rotate((s.angle * Math.PI) / 180);
        ctx.drawImage(img, -SHIP / 2, -SHIP / 2);
        ctx.restore();
      }
    }

    // HUD (per view)
    const bar = (y: number, v: number, max: number, col: string) => {
      ctx.fillStyle = "#222"; ctx.fillRect(6, y, 70, 5);
      ctx.fillStyle = col; ctx.fillRect(6, y, (70 * v) / max, 5);
    };
    bar(6, me.fuel, world.tunables.maxFuel, "#4c4"); bar(13, me.shieldForce, world.tunables.maxShield, "#48f");
    ctx.fillStyle = SHIP_COLORS[shipIdx]; ctx.font = "8px monospace";
    ctx.fillText(`P${shipIdx + 1}  lives ${me.out ? "OUT" : me.lives}`, 6, 30);
    ctx.restore();

    // border in the player's colour
    ctx.strokeStyle = SHIP_COLORS[shipIdx]; ctx.lineWidth = 2;
    ctx.strokeRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2);
  }

  function drawMinimap(r: Rect, alpha: number) {
    ctx.drawImage(mini, 0, 0, mini.width, mini.height, r.x, r.y, r.w, r.h);
    for (let i = 0; i < world.ships.length; i++) {
      const s = world.ships[i];
      if (s.out) continue;
      const [ix, iy] = interp(i, alpha);
      const x = r.x + Math.round((ix + SHIP / 2) / MINI_SCALE), y = r.y + Math.round((iy + SHIP / 2) / MINI_SCALE);
      if (s.explode && Math.floor(world.tick / 6) % 2) continue; // blink while exploding
      ctx.fillStyle = SHIP_COLORS[i]; ctx.fillRect(x - 1, y - 1, 3, 3);
    }
  }

  function render(alpha: number) {
    ctx.fillStyle = "#000"; ctx.fillRect(0, 0, layout.W, layout.H);
    const vs = viewShips();
    vs.forEach((shipIdx, k) => drawView(layout.views[k], shipIdx, alpha));
    drawMinimap(layout.mini, alpha);

    ctx.fillStyle = "#ccc"; ctx.font = "8px monospace";
    const ctrl = world.ships.map((_, i) => `P${i + 1}:${setup.controllers[i]}`).join(" ");
    ctx.fillText(`${ctrl}  tick ${world.tick}  ${tps}tps${state.paused ? "  PAUSED" : ""}${state.slow ? "  SLOW" : ""}`, 4, layout.H - 4);
    if (world.over) {
      ctx.fillStyle = "#f44"; ctx.font = "12px monospace";
      const msg = world.winner < 0 ? "Game over. Draw!" : `Game over. Player ${world.winner + 1} wins!`;
      ctx.fillText(msg, layout.W / 2 - 70, 24);
      ctx.font = "8px monospace"; ctx.fillText("press R to restart", layout.W / 2 - 40, 38);
    }
  }

  requestAnimationFrame(frame);
}

main().catch((e) => { document.body.innerHTML = `<pre style="color:#f88">${e.stack ?? e}</pre>`; });
