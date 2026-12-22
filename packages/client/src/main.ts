import {
  BotState, Input, LevelData, LevelJson, ORIGINAL_TUNABLES, ShipMasks, Tunables, World, botInput, buildShipMasks, createBot,
  createTunables, createWorld, decodeBaseMask, parseLevel, step, SKILL_NAMES, SkillName,
} from "@mayhem/core";
import { Sfx, sound } from "./audio";
import { ClientSession, FillMode, JoinRequest, linkRng, troubledConnection } from "@mayhem/shared";
import { connectWebSocket } from "./net";
import { Menu } from "./menu";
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
  if (new URLSearchParams(location.search).has("selftest")) { await (await import("./selftest")).runSelfTest(); return; }
  const A = "/assets/";
  const [levelsIndex, shipsJson, boom] = await Promise.all([
    load<{ levels: Array<{ id: string; name: string }> }>(A + "levels.json"),
    load<{ masks: Record<string, string> }>(A + "ships/ships.json"),
    image(A + "fx/explosion.png"),
  ]);
  const levelNames = levelsIndex.levels.map((l) => l.name);

  // levels load on demand (a level is ~1 MB of art) and are cached
  interface LevelAssets { data: LevelData; map: HTMLImageElement; mini: HTMLImageElement }
  const levelCache = new Map<number, LevelAssets>();
  const loadLevel = async (n: number): Promise<LevelAssets> => {
    const hit = levelCache.get(n);
    if (hit) return hit;
    const d = `${A}level${n + 1}/`;
    const [json, bin, map, mini] = await Promise.all([
      load<LevelJson>(d + "level.json"), load<Uint8Array>(d + "collision.bin", "bin"), image(d + "map.png"), image(d + "minimap.png"),
    ]);
    const assets = { data: parseLevel(json, bin), map, mini };
    levelCache.set(n, assets);
    return assets;
  };
  const puImgs = await Promise.all([1, 2, 3, 4, 5].map((n) => image(`${A}powerups/powerup${n}.png`)));
  const shipImgs: ShipImages[] = [];
  for (let n = 1; n <= MAX_SHIPS; n++) {
    const [normal, thrust, thrust2, shield] = await Promise.all(
      ["", "_thrust", "_thrust2", "_shield"].map((sfx) => image(`${A}ships/ship${n}${sfx}.png`)));
    shipImgs.push({ normal, thrust, thrust2, shield });
  }

  const sfx = new Sfx(A + "sfx/");
  const tunables: Tunables = createTunables();
  const q = new URLSearchParams(location.search);
  let levelIdx = Math.min(levelNames.length, Math.max(1, Number(q.get("level")) || 1)) - 1;
  let lv = await loadLevel(levelIdx);
  const setup: Setup = {
    count: Math.min(MAX_SHIPS, Math.max(2, Number(q.get("players")) || 2)),
    controllers: ["human", "hunter", "hunter", "hunter"] as Controller[], // P1 human, the rest hunter bots
    spawns: (q.get("spawns") ?? "0,1,2,3").split(",").map(Number),
    level: levelIdx,
    difficulty: (SKILL_NAMES as string[]).includes(q.get("bots") ?? "") ? (q.get("bots") as SkillName) : ("normal" as SkillName),
  };
  const makeMasks = (): ShipMasks[] =>
    Array.from({ length: MAX_SHIPS }, (_, i) => buildShipMasks(decodeBaseMask(shipsJson.masks[`ship${i + 1}`]), tunables.angleStep));
  let world: World = createWorld(lv.data, makeMasks(), tunables, setup.count, setup.spawns);

  // --- view settings (client only; viewport size is a tunable to discover during dev) ---
  const view = { w: 360, h: 520, scale: 0 /* 0 = auto fit */ }; // per-view size; with 3-4 views the height is halved
  const canvas = document.getElementById("game") as HTMLCanvasElement;
  const ctx = canvas.getContext("2d")!;

  /** One view per ship, bots included: the screen always shows every player (as the original). */
  let session: ClientSession | null = null; // set in online mode (?online): the match is played on a server
  const viewShips = (): number[] => (session ? [Math.max(0, session.slot)] : world.ships.map((_, i) => i));

  interface Layout { W: number; H: number; views: Rect[]; mini: Rect }
  const layoutFor = (n: number): Layout => {
    const vw = view.w, vh = n >= 3 ? Math.floor(view.h / 2) : view.h;
    const right = vw + MAP_GAP;
    const rects: Rect[] = [{ x: 0, y: 0, w: vw, h: vh }, { x: right, y: 0, w: vw, h: vh },
      { x: 0, y: vh + ROW_GAP, w: vw, h: vh }, { x: right, y: vh + ROW_GAP, w: vw, h: vh }];
    const views = rects.slice(0, n);
    const W = n === 1 ? vw + MAP_GAP : 2 * vw + MAP_GAP;
    const H = n >= 3 ? 2 * vh + ROW_GAP : vh;
    const mw = Math.ceil(lv.data.width / MINI_SCALE), mh = Math.ceil(lv.data.height / MINI_SCALE);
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
  const resetBots = () => setup.controllers.forEach((c, i) => { bots[i] = c === "human" ? null : createBot(c, setup.difficulty); });
  let panel: { refresh: () => void };
  let loadingLevel = false;
  let counted = false; // this match's result has been added to the wins tally
  const wins = [0, 0, 0, 0]; // wins this session (reset when a match is started from the menu)
  const restart = () => {
    if (setup.level !== levelIdx) { // switch level: load it, then restart on it
      if (!loadingLevel) {
        loadingLevel = true;
        loadLevel(setup.level).then((l) => { lv = l; levelIdx = setup.level; }, () => { setup.level = levelIdx; })
          .finally(() => { loadingLevel = false; restart(); });
      }
      return;
    }
    setup.spawns = Array.from({ length: setup.count }, (_, i) => (Number.isInteger(setup.spawns[i]) ? setup.spawns[i] : i));
    world = createWorld(lv.data, makeMasks(), tunables, setup.count, setup.spawns);
    sfx.stopAll(); resetBots(); counted = false; prev = snap(); resize(); panel?.refresh();
  };
  const cycleController = (i: number) => {
    const order: Controller[] = ["human", "turret", "hunter"];
    setup.controllers[i] = order[(order.indexOf(setup.controllers[i]) + 1) % order.length];
    restart();
  };
  addEventListener("keydown", (e) => {
    const gameKey = e.code.startsWith("Arrow") || e.code === "Space" || e.code === "Enter";
    sfx.unlock(); // browsers allow audio only after a user gesture
    if (menu.visible) { menu.key(e.code); e.preventDefault(); return; }
    // online: the server runs the match, so the local match controls are off
    if (session && (e.code === "Enter" || e.code === "NumpadEnter") && session.state === "waiting") { session.startNow(); e.preventDefault(); return; }
    if (session && (["KeyR", "KeyP", "KeyT", "Backslash", "BracketRight", "BracketLeft", "Equal", "NumpadAdd", "Minus", "NumpadSubtract"].includes(e.code) || /^Digit[1-4]$/.test(e.code))) return;
    if (e.code === "Escape") { openMenu(); e.preventDefault(); return; }
    if (!session && world.over && world.overTick > 40 && (e.code === "Enter" || e.code === "NumpadEnter")) { restart(); e.preventDefault(); return; }
    if (e.repeat) { if (gameKey) e.preventDefault(); return; }
    if (e.code === "Tab") { document.getElementById("panel")!.classList.toggle("hidden"); e.preventDefault(); return; }
    if (e.code === "KeyR") restart();
    if (e.code === "BracketRight" || e.code === "BracketLeft") {
      const d = e.code === "BracketRight" ? 1 : -1;
      setup.level = (setup.level + d + levelNames.length) % levelNames.length; restart();
    }
    if (e.code === "KeyP") { state.paused = !state.paused; sfx.setPaused(state.paused); }
    if (e.code === "F9") { sound.muted = !sound.muted; sfx.applyVolume(); panel?.refresh(); e.preventDefault(); }
    if (e.code === "KeyT") state.slow = !state.slow;
    if (e.code === "Backslash") { state.paused = true; sfx.setPaused(true); state.stepOnce = true; }
    if (e.code === "Equal" || e.code === "NumpadAdd") { setup.count = Math.min(MAX_SHIPS, setup.count + 1); restart(); }
    if (e.code === "Minus" || e.code === "NumpadSubtract") { setup.count = Math.max(2, setup.count - 1); restart(); }
    if (/^Digit[1-4]$/.test(e.code) && !e.ctrlKey) { const i = Number(e.code[5]) - 1; if (i < setup.count) cycleController(i); }
    down.add(e.code);
    if (gameKey) e.preventDefault();
  });
  addEventListener("keyup", (e) => down.delete(e.code));
  addEventListener("blur", () => down.clear());
  addEventListener("pointerdown", () => sfx.unlock());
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
  const anyKeysInput = () => {
    let bits = 0;
    for (const k of KEYS) {
      bits |= (any(k.left) ? Input.LEFT : 0) | (any(k.right) ? Input.RIGHT : 0) | (any(k.thrust) ? Input.THRUST : 0) |
        (any(k.shield) ? Input.SHIELD : 0) | (any(k.fire) ? Input.FIRE : 0);
    }
    return bits;
  };
  const sampleInputs = (): number[] =>
    world.ships.map((_, i) => (setup.controllers[i] === "human" ? humanInput(i) : botInput(world, i, bots[i]!)));

  panel = buildPanel(document.getElementById("panel")!, tunables, ORIGINAL_TUNABLES, view, resize, restart, setup, MAX_SHIPS, () => sfx.applyVolume(), levelNames);

  // --- game menu (data-driven; see menu.ts) ---
  const CONTROLLERS: Array<{ id: Controller; label: string }> = [
    { id: "human", label: "Human (keyboard)" }, { id: "hunter", label: "Bot - hunter" }, { id: "turret", label: "Bot - turret" },
  ];
  const menu = new Menu(document.getElementById("menu")!);
  let dirty = false; // menu choices differ from the running match
  let started = false; // a match exists to resume
  const touch = () => { dirty = true; };
  const openMenu = () => {
    if (session) { menu.show("onlinemenu"); return; } // an online match does not pause for anyone
    state.paused = true; sfx.setPaused(true); menu.show("main");
  };
  const startMatch = () => {
    for (let i = 0; i < wins.length; i++) wins[i] = 0;
    dirty = false; started = true; menu.hide(); state.paused = false; sfx.setPaused(false); restart();
  };
  menu.onEscape = () => { if (started && !dirty) { menu.hide(); state.paused = false; sfx.setPaused(false); } };
  menu.addScreen({ id: "main", title: "MAYHEM ONLINE", entries: [
    { kind: "action", label: "Start match", run: startMatch },
    { kind: "action", label: "Resume", run: () => { menu.hide(); state.paused = false; sfx.setPaused(false); }, hidden: () => !started || dirty },
    { kind: "choice", label: "Players", options: () => ["2", "3", "4"], get: () => setup.count - 2, set: (i) => { setup.count = i + 2; touch(); } },
    ...Array.from({ length: MAX_SHIPS }, (_, p): import("./menu").Entry => ({
      kind: "choice", label: `Player ${p + 1}`, options: () => CONTROLLERS.map((c) => c.label),
      get: () => CONTROLLERS.findIndex((c) => c.id === setup.controllers[p]),
      set: (i) => { setup.controllers[p] = CONTROLLERS[i].id; touch(); }, hidden: () => p >= setup.count,
    })),
    { kind: "choice", label: "Bot difficulty", options: () => ["Easy", "Normal", "Hard"], get: () => SKILL_NAMES.indexOf(setup.difficulty),
      set: (i) => { setup.difficulty = SKILL_NAMES[i]; touch(); } },
    { kind: "choice", label: "Level", options: () => levelNames, get: () => setup.level, set: (i) => { setup.level = i; touch(); } },
    { kind: "choice", label: "Lives", options: () => Array.from({ length: 20 }, (_, i) => String(i)), get: () => tunables.startLives,
      set: (i) => { tunables.startLives = i; touch(); } },
    { kind: "choice", label: "Wall collision", options: () => ["no - bounce off", "yes - crash"], get: () => (tunables.wallCollision ? 1 : 0),
      set: (i) => { tunables.wallCollision = i === 1; touch(); } },
    { kind: "screen", label: "Play online", screen: "online" },
    { kind: "screen", label: "Settings", screen: "settings" },
    { kind: "screen", label: "Controls", screen: "controls" },
  ] });
  // online: join the always-on arena, quick-match, host a private room, or join one by its code
  const FILLS: Array<{ id: FillMode; label: string }> = [
    { id: "auto", label: "bots join after a countdown" }, { id: "host", label: "host starts it (bots fill in)" }, { id: "none", label: "never: humans only" },
  ];
  const onlineSetup = { ships: 2, level: 0, fill: 0 };
  menu.addScreen({ id: "online", title: "PLAY ONLINE", entries: [
    { kind: "action", label: "Join the arena (always on)", run: () => goOnline({ mode: "arena" }) },
    { kind: "action", label: "Quick match", run: () => goOnline({ mode: "quick", ships: onlineSetup.ships, level: onlineSetup.level + 1, fill: FILLS[onlineSetup.fill].id }) },
    { kind: "action", label: "Host a private room", run: () => goOnline({ mode: "create", ships: onlineSetup.ships, level: onlineSetup.level + 1, fill: FILLS[onlineSetup.fill].id }) },
    { kind: "action", label: "Join a room by code ...", run: () => {
      const code = (prompt("Room code (4 letters):") ?? "").trim();
      if (code) goOnline({ mode: "join", room: code });
    } },
    { kind: "choice", label: "Players", options: () => ["2", "3", "4"], get: () => onlineSetup.ships - 2, set: (i) => { onlineSetup.ships = i + 2; } },
    { kind: "choice", label: "Level", options: () => levelNames, get: () => onlineSetup.level, set: (i) => { onlineSetup.level = i; } },
    { kind: "choice", label: "Empty seats", options: () => FILLS.map((f) => f.label), get: () => onlineSetup.fill, set: (i) => { onlineSetup.fill = i; } },
    { kind: "text", label: "Players, level and empty seats apply to quick match and host." },
  ] });
  menu.addScreen({ id: "onlinemenu", title: "ONLINE GAME", entries: [
    { kind: "action", label: "Resume", run: () => menu.hide() },
    { kind: "text", label: () => (session?.room ? `Room ${session.room}` : "") },
    { kind: "action", label: "Leave online game", run: () => leaveOnline() },
    { kind: "screen", label: "Settings", screen: "settings" },
    { kind: "screen", label: "Controls", screen: "controls" },
  ] });
  menu.addScreen({ id: "settings", title: "SETTINGS", entries: [
    { kind: "choice", label: "Sound", options: () => ["on", "muted"], get: () => (sound.muted ? 1 : 0), set: (i) => { sound.muted = i === 1; sfx.applyVolume(); panel?.refresh(); } },
    { kind: "choice", label: "Volume", options: () => Array.from({ length: 11 }, (_, i) => String(i * 10) + "%"), get: () => Math.round(sound.volume * 10),
      set: (i) => { sound.volume = i / 10; sfx.applyVolume(); panel?.refresh(); } },
  ] });
  menu.addScreen({ id: "controls", title: "CONTROLS", entries: [
    { kind: "text", label: "P1  Z X C V G   (left right thrust shield fire)" },
    { kind: "text", label: "P2  arrows + Space" },
    { kind: "text", label: "P3  B N , M L" },
    { kind: "text", label: "P4  Y U O I 0" },
    { kind: "text", label: "A lone human can use any set." },
    { kind: "text", label: "Esc menu - P pause - R restart - Tab dev panel" },
  ] });
  // a match started from a URL (?level= or ?players=) skips the menu: handy for testing
  if (q.has("online") || q.has("level") || q.has("players")) { started = true; } else { openMenu(); }
  // --- fixed-timestep loop with render interpolation ---
  const snap = () => world.ships.map((s) => ({ px: s.px, py: s.py }));
  let prev = snap();
  resize();
  let acc = 0, last = performance.now(), ticksThisSec = 0, tps = 0, tpsT = last;

  // --- online play (?online[=host:port] [&lag=ms round trip] [&jitter=ms] [&loss=percent], applied by a local simulator) ---
  const lag = Number(q.get("lag")) || 0, jitter = Number(q.get("jitter")) || 0, loss = Number(q.get("loss")) || 0;
  let netUrl = "";
  const goOnline = (join: JoinRequest, host = "") => {
    session?.close();
    // dev server (Vite) and game server are different ports; a built client is served by the game server itself
    const dev = (import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV;
    const scheme = location.protocol === "https:" ? "wss" : "ws";
    netUrl = host.startsWith("ws") ? host : `${scheme}://${host || (dev ? location.hostname + ":8787" : location.host)}`;
    let conn = connectWebSocket(netUrl);
    if (lag || jitter || loss) {
      const half = () => ({ delayMs: lag / 2, jitterMs: jitter, loss: loss / 100 });
      conn = troubledConnection(conn, half, half, (fn, ms) => { setTimeout(fn, ms); }, linkRng(Date.now()));
    }
    session = new ClientSession({
      conn, clock: () => performance.now(), sampleInput: anyKeysInput, join,
      prepare: async (level) => { lv = await loadLevel(level - 1); levelIdx = level - 1; setup.level = levelIdx; resize(); },
      makeWorld: (c) => createWorld(lv.data, makeMasks(), { ...c.tunables }, c.ships, c.spawns, c.seed),
    });
    (window as unknown as { __session?: ClientSession }).__session = session; // for tests and the console
    started = true; dirty = false; menu.hide(); state.paused = false; sfx.setPaused(false); counted = false;
    for (let i = 0; i < wins.length; i++) wins[i] = 0;
    resize();
  };
  const leaveOnline = () => {
    if (!session) return;
    session.close(); session = null; sfx.stopAll();
    (window as unknown as { __session?: ClientSession }).__session = undefined;
    started = false; restart(); resize(); openMenu();
  };
  if (q.has("online")) { // ?online[=host:port] [&arena | &room=CODE | &create] [&ships= &level= &fill=auto|host|none]
    const num = (k: string) => (q.has(k) ? Number(q.get(k)) || undefined : undefined);
    const fillQ = q.get("fill");
    const fill = fillQ === "auto" || fillQ === "host" || fillQ === "none" ? fillQ : undefined;
    goOnline(q.has("room") ? { mode: "join", room: q.get("room") ?? "" }
      : q.has("arena") ? { mode: "arena" }
      : { mode: q.has("create") ? "create" : "quick", ships: num("ships"), level: num("level"), fill }, q.get("online") ?? "");
  }
  const onlineFrame = (now: number) => {
    const s = session!;
    const before = snap();
    const n = s.update();
    if (s.world && s.world !== world) { world = s.world; counted = false; sfx.stopAll(); prev = snap(); }
    else if (n > 0) prev = before;
    for (let i = 0; i < n; i++) sfx.onTick(world);
    ticksThisSec += n;
    if (world.over && !counted && s.state === "playing") { counted = true; if (world.winner >= 0) wins[world.winner]++; }
    if (now - tpsT >= 1000) { tps = ticksThisSec; ticksThisSec = 0; tpsT = now; }
    const target = s.targetTick(now);
    render(Math.min(1, Math.max(0, target - Math.floor(target))));
  };

  function frame(now: number) {
    if (session) { onlineFrame(now); requestAnimationFrame(frame); return; }
    let dt = (now - last) / 1000; last = now;
    dt = Math.min(dt, 0.25);
    if (!state.paused) acc += dt * (state.slow ? 0.25 : 1);
    let n = 0;
    const doTick = () => { prev = snap(); step(world, sampleInputs()); sfx.onTick(world); ticksThisSec++; };
    while (acc >= TICK && n < 8) { doTick(); acc -= TICK; n++; }
    if (world.over && !counted) { counted = true; if (world.winner >= 0) wins[world.winner]++; }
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
    const level = lv.data, LW = lv.map.width;
    const wrap = level.edge.wrapx; // wrapping levels: no horizontal clamp; the world repeats left and right
    const ks = wrap ? [-1, 0, 1] : [0];
    let cx = Math.round(mx + SHIP / 2 - r.w / 2), cy = Math.round(my + SHIP / 2 - r.h / 2);
    if (!wrap) cx = Math.max(0, Math.min(level.width - r.w, cx));
    cy = Math.max(0, Math.min(level.height - r.h, cy));

    ctx.save();
    ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip();
    ctx.translate(r.x, r.y);
    ctx.fillStyle = "#000"; ctx.fillRect(0, 0, r.w, r.h);
    for (const k of ks) ctx.drawImage(lv.map, 0, cy, LW, r.h, k * LW - cx, 0, LW, r.h);

    // bullets and debris: 2x2 white "big pixels", as the original
    ctx.fillStyle = "#fff";
    for (const s of world.ships) {
      for (const k of ks) {
        for (const b of s.bullets) if (!b.free) ctx.fillRect(b.x - cx + k * LW, b.y - cy - 1, 2, 2);
        for (const d of s.debris) if (d.active) ctx.fillRect(d.x - cx + k * LW, d.y - cy - 1, 2, 2);
      }
    }

    // the powerup on the map (blinks in its last second)
    const pu = world.powerup;
    if (pu.active && !(pu.tick > world.tunables.powerupLiveTicks - 40 && Math.floor(pu.tick / 4) % 2))
      for (const k of ks) ctx.drawImage(puImgs[pu.type - 1], pu.x - cx + k * LW, pu.y - cy);

    // every ship is drawn in every view
    for (let i = 0; i < world.ships.length; i++) for (const k of ks) {
      const s = world.ships[i];
      const [ix, iy] = interp(i, alpha);
      const dx = Math.round(ix) - cx + k * LW, dy = Math.round(iy) - cy;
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
    if (me.option) { // held powerup: icon + time left
      ctx.drawImage(puImgs[me.option - 1], 6, 36);
      ctx.fillStyle = "#222"; ctx.fillRect(22, 40, 54, 4);
      ctx.fillStyle = "#ccc"; ctx.fillRect(22, 40, (54 * me.optionTicks) / world.tunables.powerupHeldTicks, 4);
    }
    ctx.fillStyle = SHIP_COLORS[shipIdx];
    ctx.fillText(`P${shipIdx + 1}  lives ${me.out ? "OUT" : me.lives}`, 6, 30);
    ctx.restore();

    // border in the player's colour
    ctx.strokeStyle = SHIP_COLORS[shipIdx]; ctx.lineWidth = 2;
    ctx.strokeRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2);
  }

  function drawMinimap(r: Rect, alpha: number) {
    ctx.drawImage(lv.mini, 0, 0, lv.mini.width, lv.mini.height, r.x, r.y, r.w, r.h);
    if (world.powerup.active) {
      ctx.fillStyle = "#fff";
      ctx.fillRect(r.x + Math.round((world.powerup.x + 6) / MINI_SCALE) - 1, r.y + Math.round((world.powerup.y + 6) / MINI_SCALE) - 1, 2, 2);
    }
    for (let i = 0; i < world.ships.length; i++) {
      const s = world.ships[i];
      if (s.out) continue;
      const [ix, iy] = interp(i, alpha);
      const x = r.x + Math.round((ix + SHIP / 2) / MINI_SCALE), y = r.y + Math.round((iy + SHIP / 2) / MINI_SCALE);
      if (s.explode && Math.floor(world.tick / 6) % 2) continue; // blink while exploding
      ctx.fillStyle = SHIP_COLORS[i]; ctx.fillRect(x - 1, y - 1, 3, 3);
    }
  }

  function drawStatus() {
    const s = session!;
    const lines: string[] = [];
    if (s.error) lines.push(`Could not play: ${s.error}`, "Reload the page to try again.");
    else if (s.state === "connecting") lines.push(`Connecting to ${netUrl} ...`);
    else if (s.state === "preparing") lines.push("Loading level ...");
    else if (s.state === "syncing") lines.push("Measuring connection ...");
    else if (s.state === "waiting") {
      const w = s.waiting;
      lines.push(s.room === "ARENA" ? "The arena" : `Room ${s.room}`, `${w.have} of ${w.ships} players here`);
      if (w.fill === "auto" && w.fillAt !== null) lines.push(`Bots join in ${Math.max(0, Math.ceil((w.fillAt - performance.now()) / 1000))} s`);
      else if (w.fill === "auto") lines.push("Bots join a few seconds after the first player is ready");
      else if (w.fill === "none") lines.push("Waiting for every seat to be filled by a person (no bots)");
      if (w.fill !== "none" && s.slot === w.host) lines.push("Enter: start now (bots fill the rest)");
      const link = `${location.origin}${location.pathname}?online&room=${s.room}`;
      lines.push("", "Invite others:", link, "", "Esc: menu");
    } else lines.push("Disconnected. Reload to reconnect.");
    ctx.fillStyle = "#8cf"; ctx.font = "10px monospace"; ctx.textAlign = "center";
    lines.forEach((l, i) => ctx.fillText(l, layout.W / 2, layout.H / 2 - (lines.length * 7) + i * 14));
    ctx.textAlign = "left";
  }

  function render(alpha: number) {
    ctx.fillStyle = "#000"; ctx.fillRect(0, 0, layout.W, layout.H);
    if (session && !(session.state === "playing" && session.world)) { drawStatus(); return; }
    const vs = viewShips();
    vs.forEach((shipIdx, k) => drawView(layout.views[k], shipIdx, alpha));
    drawMinimap(layout.mini, alpha);

    ctx.fillStyle = "#ccc"; ctx.font = "8px monospace";
    if (session) {
      const p = session.predictor!;
      ctx.fillText(`P${session.slot + 1}  ping ${Math.round(session.rtt)}ms (+-${Math.round(session.jitter)})  ahead ${session.ahead}  fix ${p.lastCorrection.toFixed(1)}px/${p.lastReplay}t  snaps ${session.snapshots}${lag || loss ? `  SIM lag ${lag} loss ${loss}%` : ""}`, 4, layout.H - 4);
    } else {
      const ctrl = world.ships.map((_, i) => `P${i + 1}:${setup.controllers[i]}`).join(" ");
      ctx.fillText(`${ctrl}  tick ${world.tick}  ${tps}tps${state.paused ? "  PAUSED" : ""}${state.slow ? "  SLOW" : ""}`, 4, layout.H - 4);
    }
    if (world.over) {
      ctx.fillStyle = "#000b"; ctx.fillRect(layout.W / 2 - 100, 8, 200, 56 + world.ships.length * 10);
      ctx.fillStyle = "#f44"; ctx.font = "12px monospace"; ctx.textAlign = "center";
      const msg = world.winner < 0 ? "Game over. Draw!" : `Game over. Player ${world.winner + 1} wins!`;
      ctx.fillText(msg, layout.W / 2, 24);
      ctx.font = "8px monospace"; ctx.fillStyle = "#ccc";
      ctx.fillText(session ? "Next match starts shortly" : "Enter / R: rematch    Esc: menu", layout.W / 2, 38);
      world.ships.forEach((s, i) => {
        ctx.fillStyle = SHIP_COLORS[i];
        ctx.fillText(`P${i + 1}${session?.bots[i] ? " (bot)" : ""}  lives left ${Math.max(0, s.lives)}   wins ${wins[i]}`, layout.W / 2, 52 + i * 10);
      });
      ctx.textAlign = "left";
    }
  }

  requestAnimationFrame(frame);
}

main().catch((e) => { document.body.innerHTML = `<pre style="color:#f88">${e.stack ?? e}</pre>`; });
