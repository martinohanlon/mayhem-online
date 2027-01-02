import {
  BotState, Input, LevelData, LevelJson, ORIGINAL_TUNABLES, ShipMasks, Tunables, World, botInput, buildShipMasks, createBot,
  createTunables, createWorld, decodeBaseMask, parseLevel, step, SKILL_NAMES, SkillName,
} from "@mayhem/core";
import { Sfx, sound } from "./audio";
import { ClientSession, JoinRequest, NetMeter, SeatType, TIMED_MINUTES, linkRng, troubledConnection } from "@mayhem/shared";
import { connectWebSocket } from "./net";
import { registerSW } from "virtual:pwa-register";
import { Menu } from "./menu";
import { TouchControls, createTouchControls } from "./touch";
import { createGamepads } from "./gamepad";
import { Controller, Setup, buildPanel } from "./panel";

const TICK = 1 / 40; // the sim's fixed step: the original's 0.025 s time base
const SHIP = 32;
const MAX_SHIPS = 4;
const MAP_GAP = 110; // centre column holding the shared minimap (the original used 10% of screen width)
const ROW_GAP = 6;
const MINI_SCALE = 8; // minimap = level / 8 (99x150 for level 1)
const NOTICE_MS = 3500; // how long the "Player 3 joined" banner stays on the scoreboard
const SCORE_H = 22; // online: height of the scoreboard strip across the top of the one view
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
  // ?testing turns on the developer options below (the Tab panel, ?level= ?players= ?bots= ?spawns= ?smart=0 ?server= and the touch tuning); without it they are ignored
  const testing = q.has("testing");
  const tq = (k: string) => (testing ? q.get(k) : null); // a testing-only option
  if (tq("smart") === "0") tunables.smartRespawn = false; // ?smart=0: the original respawn rule (a ship always returns to its own base) in local play
  let levelIdx = Math.min(levelNames.length, Math.max(1, Number(tq("level")) || 1)) - 1;
  let lv = await loadLevel(levelIdx);
  const setup: Setup = {
    count: Math.min(MAX_SHIPS, Math.max(2, Number(tq("players")) || 2)),
    controllers: ["human", "hunter", "hunter", "hunter"] as Controller[], // P1 human, the rest hunter bots
    spawns: (tq("spawns") ?? "0,1,2,3").split(",").map(Number),
    level: levelIdx,
    difficulty: (SKILL_NAMES as string[]).includes(tq("bots") ?? "") ? (tq("bots") as SkillName) : ("normal" as SkillName),
  };
  // behind the main menu runs a demo match: four bots, so the screen shows the full four-player view
  const urlStart = q.has("room") || (testing && (q.has("level") || q.has("players"))); // an invite link, or a ?testing match, skips the menu
  const demoMode = !urlStart;
  const demoSetup = () => { setup.count = MAX_SHIPS; setup.controllers = ["hunter", "hunter", "hunter", "hunter"]; };
  if (demoMode) demoSetup();
  const makeMasks = (): ShipMasks[] =>
    Array.from({ length: MAX_SHIPS }, (_, i) => buildShipMasks(decodeBaseMask(shipsJson.masks[`ship${i + 1}`]), tunables.angleStep));
  let world: World = createWorld(lv.data, makeMasks(), tunables, setup.count, setup.spawns);

  // a phone (or ?touch on a desktop, to try it): one view, the controls on screen under it (DESIGN §14)
  const coarse = matchMedia("(pointer: coarse)").matches; // a phone or tablet: no split-screen (ADR 0006)
  const touchMode = coarse || q.has("touch");
  let touchUi: TouchControls | null = null;
  const BAND_MIN = 150, BAND_MAX = 260, TOUCH_MAX_W = 480; // control band height limits; widest phone-shaped view (px)

  // --- view settings (client only; viewport size is a tunable to discover during dev) ---
  const view = { w: 360, h: 520, scale: 0 /* 0 = auto fit */ }; // per-view size; with 3-4 views the height is halved
  const canvas = document.getElementById("game") as HTMLCanvasElement;
  const ctx = canvas.getContext("2d")!;

  /** One view per ship, bots included: the screen always shows every player (as the original). */
  let session: ClientSession | null = null; // set in online mode (?online): the match is played on a server
  const viewShips = (): number[] => (session ? [Math.max(0, session.slot)] : touchMode ? [0] : world.ships.map((_, i) => i));

  interface Layout { W: number; H: number; views: Rect[]; mini: Rect }
  // Local play: every ship has a view and the middle column holds the minimap with the clock above it and the scores below it.
  // Online play (one view, phone-sized): no minimap, and the scoreboard is one strip across the top of the view.
  const layoutFor = (n: number): Layout => {
    const online = n === 1;
    const vw = view.w, vh = n >= 3 ? Math.floor(view.h / 2) : view.h;
    const right = vw + MAP_GAP;
    const T = online ? SCORE_H : 0;
    const rects: Rect[] = [{ x: 0, y: T, w: vw, h: vh }, { x: right, y: T, w: vw, h: vh },
      { x: 0, y: T + vh + ROW_GAP, w: vw, h: vh }, { x: right, y: T + vh + ROW_GAP, w: vw, h: vh }];
    const views = rects.slice(0, n);
    const W = online ? vw : 2 * vw + MAP_GAP;
    const H = T + (n >= 3 ? 2 * vh + ROW_GAP : vh);
    const mw = Math.ceil(lv.data.width / MINI_SCALE), mh = Math.ceil(lv.data.height / MINI_SCALE);
    const mini: Rect = online ? { x: 0, y: 0, w: 0, h: 0 } : { x: vw + Math.floor((MAP_GAP - mw) / 2), y: Math.floor((H - mh) / 2), w: mw, h: mh };
    return { W, H, views, mini };
  };
  let layout = layoutFor(viewShips().length);
  const resize = () => {
    let band = 0;
    if (touchMode) { // the view takes the width of the screen and the height above the control band, drawn 1:1
      band = Math.max(BAND_MIN, Math.min(BAND_MAX, Math.round(innerHeight * 0.25)));
      view.w = Math.min(innerWidth, TOUCH_MAX_W); view.h = Math.max(200, innerHeight - band - SCORE_H);
    }
    layout = layoutFor(viewShips().length);
    canvas.width = layout.W; canvas.height = layout.H;
    const fit = Math.min(innerWidth / layout.W, innerHeight / layout.H);
    const s = touchMode ? 1 : view.scale || (fit >= 1 ? Math.floor(fit) : fit);
    canvas.style.width = layout.W * s + "px"; canvas.style.height = layout.H * s + "px";
    ctx.imageSmoothingEnabled = false;
    touchUi?.layout(layout.W * s, band);
  };
  addEventListener("resize", resize);
  addEventListener("orientationchange", resize);

  // --- input ---
  const down = new Set<string>();
  const state = { paused: false, slow: false, stepOnce: false, stepHeldSince: 0 }; // stepHeldSince: when the step key went down (0 = not held)
  const bots: Array<BotState | null> = [];
  const resetBots = () => setup.controllers.forEach((c, i) => { bots[i] = c === "human" ? null : createBot(c, setup.difficulty); });
  (window as unknown as { __game?: { world: () => World } }).__game = { world: () => world }; // for tests and the console
  resetBots(); // the first world (the demo behind the menu) needs its bots too, not only after a restart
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
  const isStepKey = (e: KeyboardEvent) => e.code === "Backslash" || e.code === "IntlBackslash" || e.key === "\\";
  addEventListener("keydown", (e) => {
    const gameKey = e.code.startsWith("Arrow") || e.code === "Space" || e.code === "Enter";
    sfx.unlock(); // browsers allow audio only after a user gesture
    if (menu.visible) { if (menu.key(e.code)) e.preventDefault(); return; } // false: a text field is taking the key
    // online: the server runs the match, so the local match controls are off
    if (session && (e.code === "Enter" || e.code === "NumpadEnter") && session.state === "waiting") { if (session.waiting.canStart) session.startNow(); e.preventDefault(); return; }
    if (session && (["KeyR", "KeyP", "KeyT", "Backslash", "IntlBackslash", "BracketRight", "BracketLeft", "Equal", "NumpadAdd", "Minus", "NumpadSubtract"].includes(e.code) || /^Digit[1-4]$/.test(e.code))) return;
    if (e.code === "Escape") { openMenu(); e.preventDefault(); return; }
    if (!session && world.over && world.overTick > 40 && (e.code === "Enter" || e.code === "NumpadEnter")) { restart(); e.preventDefault(); return; }
    if (e.repeat) { if (gameKey) e.preventDefault(); return; }
    if (e.code === "Tab" && testing && !session) { document.getElementById("panel")!.classList.toggle("hidden"); e.preventDefault(); return; } // the tunables panel: local play with ?testing only
    if (e.code === "KeyR") restart();
    if (testing && (e.code === "BracketRight" || e.code === "BracketLeft")) { // ?testing: change level
      const d = e.code === "BracketRight" ? 1 : -1;
      setup.level = (setup.level + d + levelNames.length) % levelNames.length; restart();
    }
    if (e.code === "KeyP") { state.paused = !state.paused; sfx.setPaused(state.paused); }
    if (e.code === "F9") { sound.muted = !sound.muted; sfx.applyVolume(); panel?.refresh(); e.preventDefault(); }
    if (e.code === "KeyT") state.slow = !state.slow;
    if (isStepKey(e)) { state.paused = true; sfx.setPaused(true); state.stepOnce = true; state.stepHeldSince = performance.now(); }
    if (testing && (e.code === "Equal" || e.code === "NumpadAdd")) { setup.count = Math.min(MAX_SHIPS, setup.count + 1); restart(); }
    if (testing && (e.code === "Minus" || e.code === "NumpadSubtract")) { setup.count = Math.max(2, setup.count - 1); restart(); }
    if (testing && /^Digit[1-4]$/.test(e.code) && !e.ctrlKey) { const i = Number(e.code[5]) - 1; if (i < setup.count) cycleController(i); }
    down.add(e.code);
    if (gameKey) e.preventDefault();
  });
  addEventListener("keyup", (e) => { down.delete(e.code); if (isStepKey(e)) state.stepHeldSince = 0; });
  addEventListener("blur", () => down.clear());
  addEventListener("pointerdown", () => sfx.unlock());
  addEventListener("touchend", () => sfx.unlock()); // older iOS only accepts a touchend as the gesture that unlocks sound
  const any = (c: string[]) => c.some((k) => down.has(k));
  const touchBits = () => touchUi?.bits() ?? 0;
  const pads = createGamepads(); // an Xbox (or any standard) pad: stick or D-pad turns, A or LT thrust, X or RT fire, B or LB shield, Start menu
  const padsFor = (i: number | null) => (menu.visible ? 0 : i === null ? pads.anyBits() : pads.bits(i)); // keys are ignored while a menu is up, and so are pads
  const humanInput = (i: number) => {
    const humans = setup.controllers.slice(0, setup.count).filter((c) => c === "human").length;
    // a lone human can use any key set; with several humans, ship i uses key set i
    const sets = humans === 1 ? KEYS : [KEYS[i]];
    let bits = 0;
    for (const k of sets) {
      bits |= (any(k.left) ? Input.LEFT : 0) | (any(k.right) ? Input.RIGHT : 0) | (any(k.thrust) ? Input.THRUST : 0) |
        (any(k.shield) ? Input.SHIELD : 0) | (any(k.fire) ? Input.FIRE : 0);
    }
    return humans === 1 ? bits | touchBits() | padsFor(null) : bits | padsFor(i);
  };
  const anyKeysInput = () => {
    let bits = touchBits() | padsFor(null);
    for (const k of KEYS) {
      bits |= (any(k.left) ? Input.LEFT : 0) | (any(k.right) ? Input.RIGHT : 0) | (any(k.thrust) ? Input.THRUST : 0) |
        (any(k.shield) ? Input.SHIELD : 0) | (any(k.fire) ? Input.FIRE : 0);
    }
    return bits;
  };
  const sampleInputs = (): number[] =>
    world.ships.map((_, i) => (setup.controllers[i] === "human" ? humanInput(i) : botInput(world, i, bots[i]!)));

  panel = buildPanel(document.getElementById("panel")!, tunables, ORIGINAL_TUNABLES, view, resize, restart, setup, MAX_SHIPS, () => sfx.applyVolume(), levelNames);

  // --- game menu (data-driven; see menu.ts). The flow and its tables are DESIGN §13.2 ---
  const menu = new Menu(document.getElementById("menu")!);
  const backKey = touchMode ? "Back" : "Esc"; // a phone has no Esc key; its Back button does the same
  let started = false; // a game is on screen (local or online): Esc then opens the game menu instead of the main menu
  const resume = () => { menu.hide(); state.paused = false; sfx.setPaused(false); };
  const openMenu = () => {
    if (session && (session.error || session.state === "closed")) { leaveOnline(); return; } // a failed join: back to the menu
    if (!started) { sfx.setPaused(true); menu.show("main"); return; } // the demo match behind the main menu runs silent
    if (session && world.over) { menu.show("confirmleave"); return; } // between matches: Leave is the first row, Esc goes back to the countdown
    if (!session) { state.paused = true; sfx.setPaused(true); } // an online match does not pause for anyone
    menu.show("gamemenu");
  };
  const leaveLocal = () => { started = false; state.paused = false; sfx.stopAll(); sfx.setPaused(true); demoSetup(); restart(); menu.show("main"); };
  menu.touch = touchMode;
  if (touchMode) {
    touchUi = createTouchControls(document.getElementById("touch")!, openMenu);
    touchUi.show(true);
    const t = touchUi.state.tuning; // ?dead=0.3 &autofire=12 (ticks between automatic shots) to try other feels
    if (testing && q.has("dead")) { t.deadZone = Math.max(0, Math.min(1, Number(q.get("dead")) || t.deadZone)); touchUi.keepDeadZone = true; }
    if (testing && q.has("tap")) t.tapMs = Math.max(0, Number(q.get("tap")) || 0); // ?tap=0: the ship turns as long as the finger is down (no one-step taps)
    if (testing && q.has("autofire")) t.autoFireTicks = Math.max(3, Math.round(Number(q.get("autofire")) || t.autoFireTicks));
    (window as unknown as { __touch?: TouchControls }).__touch = touchUi; // for tests and the console
    // The phone's Back button (or back swipe) is Esc: close or step back in the menu, or open the game menu in a game.
    // A browser only honours history entries that a touch added, so one is added at the next touch after each Back.
    let armed = false;
    addEventListener("pointerdown", () => { if (!armed) { history.pushState({ mayhem: 1 }, ""); armed = true; } });
    addEventListener("popstate", () => { armed = false; if (menu.visible) menu.escape(); else openMenu(); });
  }
  menu.onEscape = () => {
    const id = menu.current.id;
    if (id === "gamemenu") resume();
    else if (id === "lobby") leaveOnline();
  };

  // the Start game menu is shared by local play and hosting
  type StartMode = "local" | "host";
  let startMode: StartMode = "local";
  const LOCAL_TYPES: Array<{ id: SeatType; label: string }> = [{ id: "human", label: "Human" }, { id: "bot", label: "Bot" }];
  const HOST_TYPES: Array<{ id: SeatType; label: string }> = [
    { id: "human", label: "Human" }, { id: "bot", label: "Bot" }, { id: "any", label: "Any (human or bot)" },
  ];
  const GAME_TYPES = ["Lives", "Time"];
  const cfg = {
    count: Math.min(MAX_SHIPS, Math.max(2, Number(tq("players")) || 2)), // local play starts with you against one bot
    local: ["human", "bot", "bot", "bot"] as SeatType[],
    hosted: ["human", "any", "any", "any"] as SeatType[],
    skill: Math.max(0, SKILL_NAMES.indexOf(setup.difficulty)), level: 0 /* 0 = random */, game: 1 /* 0 lives, 1 time (the default) */, time: 0 /* index into TIMED_MINUTES: 2 minutes */, lives: tunables.startLives, wall: false /* Hardcore: Off (bounce) is the default; Crash! = wall collision on */,
  };
  const seatTypes = () => (startMode === "local" ? cfg.local : cfg.hosted);
  const seatOptions = () => (startMode === "local" ? LOCAL_TYPES : HOST_TYPES);
  const gameMinutes = () => (cfg.game === 0 ? 0 : TIMED_MINUTES[cfg.time]);
  const startGame = () => {
    if (startMode === "host") {
      goOnline({ mode: "create", settings: {
        seats: ["human", ...cfg.hosted.slice(1, cfg.count)], skill: SKILL_NAMES[cfg.skill], level: cfg.level, minutes: gameMinutes(), lives: cfg.lives, wallCollision: cfg.wall,
      } });
      return;
    }
    setup.count = cfg.count;
    for (let i = 0; i < MAX_SHIPS; i++) setup.controllers[i] = cfg.local[i] === "human" ? "human" : "hunter";
    setup.difficulty = SKILL_NAMES[cfg.skill];
    setup.level = cfg.level === 0 ? Math.floor(Math.random() * levelNames.length) : cfg.level - 1;
    tunables.startLives = cfg.lives; tunables.wallCollision = cfg.wall; tunables.timeLimitTicks = gameMinutes() * 60 * 40;
    for (let i = 0; i < wins.length; i++) wins[i] = 0;
    started = true; resume(); restart();
  };
  let codeEntry = "", codeNote = "";
  const joinByCode = () => {
    if (codeEntry.length !== 4) { codeNote = "A game code has 4 letters."; menu.render(); return; }
    goOnline({ mode: "join", room: codeEntry });
  };
  let copied = false;
  // the installed-app side (4.4): a new version waits in the service worker until the player taps Update; Android offers Install
  let updateReady = false, updateSW: ((reload?: boolean) => Promise<void>) | null = null;
  let installPrompt: (Event & { prompt: () => Promise<unknown> }) | null = null;
  if (import.meta.env.PROD && "serviceWorker" in navigator) updateSW = registerSW({ onNeedRefresh() { updateReady = true; menu.render(); } });
  addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installPrompt = e as typeof installPrompt; menu.render(); });
  addEventListener("appinstalled", () => { installPrompt = null; menu.render(); });
  const netMeter = new NetMeter(); // the signal bars on the game screen
  let showPing = false; // Settings > Ping: the online connection line at the foot of the screen (off by default)
  const inviteLink = () => `${location.origin}${location.pathname}?room=${session?.room ?? ""}`;
  const copyLink = () => {
    navigator.clipboard?.writeText(inviteLink()).then(() => { copied = true; menu.render(); setTimeout(() => { copied = false; menu.render(); }, 1500); }, () => {});
  };

  menu.addScreen({ id: "main", title: "MAYHEM ONLINE", footer: `version ${__BUILD__}`, entries: [
    { kind: "action", label: "Update ready - tap to reload", run: () => { void updateSW?.(true); }, hidden: () => !updateReady },
    { kind: "action", label: "Quick play - online arena", run: () => goOnline({ mode: "arena" }) },
    { kind: "action", label: "Local play - split screen", run: () => { startMode = "local"; menu.push("start"); }, hidden: () => touchMode },
    { kind: "screen", label: "Online play", screen: "online" },
    { kind: "screen", label: "Settings", screen: "settings" },
    { kind: "screen", label: "Credits", screen: "credits" },
  ] });
  menu.addScreen({ id: "online", title: "ONLINE PLAY", entries: [
    { kind: "action", label: "Host a game", run: () => { startMode = "host"; menu.push("start"); } },
    { kind: "action", label: "Join a game", run: () => { codeEntry = ""; codeNote = ""; menu.push("join"); } },
  ] });
  menu.addScreen({ id: "start", title: () => (startMode === "local" ? "LOCAL PLAY" : "HOST A GAME"), entries: [
    { kind: "action", label: () => (startMode === "local" ? "Start game" : "Open the lobby"), run: startGame },
    { kind: "choice", label: "Players", options: () => ["2", "3", "4"], get: () => cfg.count - 2, set: (i) => { cfg.count = i + 2; } },
    { kind: "text", label: "Player 1: you (the host)", hidden: () => startMode !== "host" },
    ...[0, 1, 2, 3].map((p): import("./menu").Entry => ({
      kind: "choice", label: `Player ${p + 1}`, options: () => seatOptions().map((t) => t.label),
      get: () => Math.max(0, seatOptions().findIndex((t) => t.id === seatTypes()[p])),
      set: (i) => { seatTypes()[p] = seatOptions()[i].id; }, hidden: () => p >= cfg.count || (startMode === "host" && p === 0),
    })),
    { kind: "choice", label: "Bot difficulty", options: () => ["Easy", "Normal", "Hard"], get: () => cfg.skill, set: (i) => { cfg.skill = i; } },
    { kind: "choice", label: "Level", options: () => ["Random", ...levelNames], get: () => cfg.level, set: (i) => { cfg.level = i; } },
    { kind: "choice", label: "Game type", options: () => GAME_TYPES, get: () => cfg.game, set: (i) => { cfg.game = i; } },
    { kind: "choice", label: "Lives", options: () => Array.from({ length: 20 }, (_, i) => String(i)), get: () => cfg.lives, set: (i) => { cfg.lives = i; }, hidden: () => cfg.game !== 0 },
    { kind: "choice", label: "Time", options: () => TIMED_MINUTES.map((m) => `${m} minutes`), get: () => cfg.time, set: (i) => { cfg.time = i; }, hidden: () => cfg.game !== 1 },
    { kind: "choice", label: "Hardcore", options: () => ["Off", "Crash!"], get: () => (cfg.wall ? 1 : 0), set: (i) => { cfg.wall = i === 1; } },
  ] });
  menu.addScreen({ id: "join", title: "JOIN A GAME", entries: [
    { kind: "text", label: () => codeNote || "Ask the host for the 4 letter code." },
    { kind: "input", label: "Game code", get: () => codeEntry, set: (v) => { codeEntry = v; codeNote = ""; }, max: 4, submit: joinByCode },
    { kind: "action", label: "Join", run: joinByCode },
  ] });
  menu.addScreen({ id: "lobby", title: "LOBBY", entries: [
    { kind: "text", label: "Code", value: () => session?.room ?? "" },
    { kind: "text", label: "Waiting for players", value: () => `${session?.waiting.have ?? 0}/${session?.waiting.need ?? 0}` },
    ...[0, 1, 2, 3].map((i): import("./menu").Entry => ({
      kind: "text", hidden: () => i >= (session?.waiting.seats.length ?? 0), label: () => {
        const w = session!.waiting;
        const who = w.filled[i] ? (i === session!.slot ? "you" : "player") + (i === w.host ? " (host)" : "") : w.seats[i] === "bot" ? "bot" : w.seats[i] === "human" ? "waiting for a person" : "open: a person, else a bot";
        return `P${i + 1}  ${who}`;
      },
    })),
    { kind: "text", label: () => (session && session.slot === session.waiting.host ? "Start once every human seat is filled" : "Waiting for the host to start"),
      hidden: () => !!session && session.slot === session.waiting.host && session.waiting.canStart },
    { kind: "action", label: "Start game", run: () => session?.startNow(), hidden: () => !session || session.slot !== session.waiting.host || !session.waiting.canStart },
    { kind: "action", label: () => (copied ? "Copied!" : "Copy invite link"), run: copyLink },
    { kind: "action", label: "Leave", run: () => leaveOnline() },
  ] });
  menu.addScreen({ id: "gamemenu", title: "GAME MENU", entries: [
    { kind: "text", label: () => (session?.room && session.room !== "ARENA" ? `Game ${session.room}` : session ? "The arena" : "Local game"), },
    { kind: "action", label: "Resume", run: resume },
    { kind: "screen", label: "Leave game", screen: "confirmleave" },
    { kind: "screen", label: "Settings", screen: "settings" },
  ] });
  // leaving ends your match, so it asks first; Yes, leave is the first row (you chose Leave game on purpose, so Enter confirms it), and Esc / Back returns to the game menu
  menu.addScreen({ id: "confirmleave", title: "LEAVE THE GAME?", entries: [
    { kind: "action", label: "Yes, leave", run: () => (session ? leaveOnline() : leaveLocal()) },
    { kind: "action", label: "No, keep playing", run: resume },
  ] });
  menu.addScreen({ id: "settings", title: "SETTINGS", entries: [
    { kind: "action", label: "Install app", run: () => { void installPrompt?.prompt(); installPrompt = null; menu.render(); }, hidden: () => !installPrompt },
    { kind: "choice", label: "Sound", options: () => ["on", "muted"], get: () => (sound.muted ? 1 : 0), set: (i) => { sound.muted = i === 1; sfx.applyVolume(); panel?.refresh(); } },
    { kind: "choice", label: "Volume", options: () => Array.from({ length: 11 }, (_, i) => String(i * 10) + "%"), get: () => Math.round(sound.volume * 10),
      set: (i) => { sound.volume = i / 10; sfx.applyVolume(); panel?.refresh(); } },
    { kind: "choice", label: "Ping", options: () => ["Off", "On"], get: () => (showPing ? 1 : 0), set: (i) => { showPing = i === 1; } },
    { kind: "screen", label: "Controls", screen: "controls" },
  ] });
  const keys = () => touchMode;
  menu.addScreen({ id: "controls", title: "CONTROLS", entries: [
    { kind: "text", label: "Left thumb: slide left or right to turn", hidden: () => !touchMode },
    { kind: "text", label: "Right thumb: Fire, Thrust, Shield", hidden: () => !touchMode },
    { kind: "text", label: "Between Fire and Thrust: both at once", hidden: () => !touchMode },
    { kind: "text", label: "Hold Fire to keep shooting", hidden: () => !touchMode },
    { kind: "text", label: "P1  Z X C V G   (left right thrust shield fire)", hidden: keys },
    { kind: "text", label: "P2  arrows + Space", hidden: keys },
    { kind: "text", label: "P3  B N , M L", hidden: keys },
    { kind: "text", label: "P4  Y U O I 0", hidden: keys },
    { kind: "text", label: "A lone human can use any set.", hidden: keys },
    { kind: "text", label: `Esc menu - P pause - R restart${testing ? " - Tab dev panel" : ""}`, hidden: keys },
    { kind: "text", label: "Xbox pad: stick or D-pad turns, A or LT thrust," },
    { kind: "text", label: "X or RT fire, B or LB shield, Start menu." },
  ] });
  menu.addScreen({ id: "credits", title: "CREDITS", entries: [
    { kind: "text", label: "Mayhem Online: a rebuild of Mayhem 2, a rebuild of Mayhem, the Amiga shareware game." },
    { kind: "action", label: "github.com/martinohanlon/mayhem-online", run: () => { window.open("https://github.com/martinohanlon/mayhem-online", "_blank", "noopener"); } },
  ] });
  // a match started from a URL (an invite link, or ?testing with ?level= or ?players=) skips the menu
  if (urlStart) { started = true; } else { openMenu(); }
  // --- fixed-timestep loop with render interpolation ---
  const snap = () => world.ships.map((s) => ({ px: s.px, py: s.py }));
  let prev = snap();
  resize();
  let acc = 0, last = performance.now(), ticksThisSec = 0, tps = 0, tpsT = last;

  // --- online play ([?lag=ms round trip] [&jitter=ms] [&loss=percent], applied by a local simulator) ---
  const lag = Number(q.get("lag")) || 0, jitter = Number(q.get("jitter")) || 0, loss = Number(q.get("loss")) || 0;
  let netUrl = "";
  // declared before goOnline runs (an invite link calls it during setup)
  let notice: { text: string; slot: number; until: number } | null = null;
  let lobbyOpen = false, lobbySig = ""; // the lobby menu is up while a hosted game waits for its host
  const goOnline = (join: JoinRequest, host = tq("server") ?? "") => { // ?testing&server=host:port picks another game server
    session?.close();
    // dev server (Vite) and game server are different ports; a built client is served by the game server itself
    const dev = (import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV;
    const scheme = location.protocol === "https:" ? "wss" : "ws";
    netUrl = host.startsWith("ws") ? host : `${scheme}://${host || (dev ? location.hostname + ":" + __SERVER_PORT__ : location.host)}`;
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
    session.onPresence = (slot, joined) => { notice = { text: joined ? `Player ${slot + 1} joined` : `Player ${slot + 1} left, a bot takes over`, slot, until: performance.now() + NOTICE_MS }; };
    notice = null;
    (window as unknown as { __session?: ClientSession; __sfx?: Sfx }).__session = session; // for tests and the console
    (window as unknown as { __sfx?: Sfx }).__sfx = sfx;
    started = true; lobbyOpen = false; menu.hide(); state.paused = false; sfx.setPaused(false); counted = false;
    for (let i = 0; i < wins.length; i++) wins[i] = 0;
    resize();
  };
  const leaveOnline = () => {
    if (!session) return;
    session.close(); session = null; sfx.stopAll(); sfx.listener = null;
    (window as unknown as { __session?: ClientSession }).__session = undefined;
    lobbyOpen = false; started = false; demoSetup(); restart(); resize(); openMenu();
  };
  if (q.has("room")) goOnline({ mode: "join", room: q.get("room") ?? "" }); // an invite link: ?room=CODE
  const onlineFrame = (now: number) => {
    const s = session!;
    const before = snap();
    const n = s.update();
    // the lobby is a menu screen while a hosted game waits; it closes when the game starts and redraws when who is here changes
    if (s.state === "waiting" && s.room !== "ARENA" && !lobbyOpen && !menu.visible) { lobbyOpen = true; lobbySig = ""; menu.show("lobby"); }
    else if (lobbyOpen && s.state === "playing") { lobbyOpen = false; menu.hide(); }
    if (lobbyOpen) { const sig = JSON.stringify([s.state, s.waiting]); if (sig !== lobbySig) { lobbySig = sig; menu.home(); } }
    sfx.listener = s.slot >= 0 ? s.slot : null; // online: you hear the others by distance
    if (s.world && s.world !== world) { world = s.world; counted = false; sfx.stopAll(); prev = snap(); }
    else if (n > 0) prev = before;
    for (let i = 0; i < n; i++) sfx.onTick(world);
    ticksThisSec += n;
    if (world.over && !counted && s.state === "playing") { counted = true; if (world.winner >= 0) wins[world.winner]++; }
    if (now - tpsT >= 1000) { tps = ticksThisSec; ticksThisSec = 0; tpsT = now; }
    const target = s.targetTick(now);
    render(Math.min(1, Math.max(0, target - Math.floor(target))));
  };

  // Pads in menus: the stick or D-pad moves, A chooses, B goes back, Start opens or closes the game menu. In a game only A's
  // "Enter" jobs remain (restart a finished match, start a waiting online one); B is the shield there, so it never opens a menu.
  const pollPads = (now: number) => {
    if (pads.startPressed()) { if (!menu.visible) openMenu(); else if (menu.current.id === "gamemenu") menu.escape(); }
    for (const code of pads.menuKeys(now)) {
      if (menu.visible) { sfx.unlock(); menu.key(code); continue; }
      if (code !== "Enter") continue;
      if (session) { if (session.state === "waiting" && session.waiting.canStart) session.startNow(); }
      else if (world.over && world.overTick > 40) restart();
    }
  };

  const STEP_HOLD_MS = 300;
  function frame(now: number) {
    pollPads(now);
    if (session) { onlineFrame(now); requestAnimationFrame(frame); return; }
    let dt = (now - last) / 1000; last = now;
    dt = Math.min(dt, 0.25);
    // paused: the step key advances one tick per press, and runs the game while it stays held (after STEP_HOLD_MS)
    const stepRunning = state.stepHeldSince > 0 && now - state.stepHeldSince > STEP_HOLD_MS;
    if (!state.paused || stepRunning) acc += dt * (state.slow ? 0.25 : 1);
    let n = 0;
    const doTick = () => { prev = snap(); step(world, sampleInputs()); sfx.onTick(world); ticksThisSec++; };
    while (acc >= TICK && n < 8) { doTick(); acc -= TICK; n++; }
    if (world.over && !counted) { counted = true; if (world.winner >= 0) wins[world.winner]++; }
    if (n === 8) acc = 0;
    if (state.stepOnce) { doTick(); state.stepOnce = false; }
    if (now - tpsT >= 1000) { tps = ticksThisSec; ticksThisSec = 0; tpsT = now; }
    render(state.paused && !stepRunning ? 1 : acc / TICK);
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
        const img = (s.shield || s.wallTouch || s.wallFlash > 0) && s.shieldForce > 0 ? im.shield : s.thrust > 0 ? (s.thrustMax > 0.4 ? im.thrust2 : im.thrust) : im.normal;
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
    bar(6, me.fuel, world.tunables.maxFuel, "#4c4"); bar(13, me.shieldForce, world.tunables.maxShield, me.wallFlash > 0 && me.wallFlash % 4 < 2 ? "#f33" : "#48f");
    ctx.fillStyle = SHIP_COLORS[shipIdx]; ctx.font = "8px monospace";
    if (me.option) { // held powerup: icon + time left
      ctx.drawImage(puImgs[me.option - 1], 6, 36);
      ctx.fillStyle = "#222"; ctx.fillRect(22, 40, 54, 4);
      ctx.fillStyle = "#ccc"; ctx.fillRect(22, 40, (54 * me.optionTicks) / world.tunables.powerupHeldTicks, 4);
    }
    if (session && session.state === "playing" && shipIdx === session.slot) drawSignal(r.w - 22, 6);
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
    if (s.error === "Removed for inactivity") lines.push(s.error, `${backKey}: back to the menu`);
    else if (s.error) lines.push(`Could not play: ${s.error}`, `${backKey}: back to the menu`);
    else if (s.state === "connecting") lines.push(`Connecting to ${netUrl} ...`);
    else if (s.state === "preparing") lines.push("Loading level ...");
    else if (s.state === "syncing") lines.push("Measuring connection ...");
    else if (s.state === "waiting") lines.push(s.room === "ARENA" ? "Joining the arena ..." : "Waiting in the lobby ...");
    else lines.push(`Disconnected. ${backKey}: back to the menu.`);
    ctx.fillStyle = "#8cf"; ctx.font = "10px monospace"; ctx.textAlign = "center";
    lines.forEach((l, i) => ctx.fillText(l, layout.W / 2, layout.H / 2 - (lines.length * 7) + i * 14));
    ctx.textAlign = "left";
  }

  /**
   * The scoreboard. A lives game shows lives left per ship; a timed game shows kills and deaths and the time left.
   * Online: one strip across the top of your view. Local: the middle column, clock above the minimap, scores below it.
   */
  function drawNotice(x: number, y: number, w: number, h: number) {
    if (!notice || performance.now() > notice.until) return;
    ctx.fillStyle = "#000"; ctx.fillRect(x, y, w, h);
    ctx.fillStyle = SHIP_COLORS[notice.slot]; ctx.globalAlpha = 0.25; ctx.fillRect(x, y, w, h); ctx.globalAlpha = 1;
    ctx.fillStyle = SHIP_COLORS[notice.slot]; ctx.font = "bold 12px monospace"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(notice.text, x + w / 2, y + h / 2 - 0.5);
  }
  /** A 12 px head in the ship's colour: a person (round head, shoulders) or a bot (square head, eyes, antenna). Drawn, not a font glyph, so it takes the colour. */
  function drawHead(x: number, cy: number, bot: boolean, col: string) {
    ctx.fillStyle = col;
    if (bot) {
      ctx.fillRect(x + 5, cy - 6, 2, 2); ctx.fillRect(x + 5.5, cy - 5, 1, 2); // antenna
      ctx.fillRect(x + 1, cy - 3, 10, 8); // head
      ctx.fillRect(x - 1, cy, 2, 3); ctx.fillRect(x + 11, cy, 2, 3); // ears
      ctx.fillStyle = "#000"; ctx.fillRect(x + 3, cy - 1, 2, 2); ctx.fillRect(x + 7, cy - 1, 2, 2); ctx.fillRect(x + 3, cy + 3, 6, 1); // eyes, mouth
      ctx.fillStyle = col; // the caller draws the score text next, in the ship colour
    } else {
      ctx.beginPath(); ctx.arc(x + 6, cy - 2.5, 3.2, 0, Math.PI * 2); ctx.fill(); // head (the person spans the same cy-6 .. cy+5 as the bot)
      ctx.beginPath(); ctx.ellipse(x + 6, cy + 5, 5.5, 4.2, 0, Math.PI, 0); ctx.fill(); // shoulders
    }
  }
  const isBot = (i: number) => (session ? !!session.bots[i] : setup.controllers[i] !== "human");
  function drawScoreboard() {
    const w = world, timed = w.tunables.timeLimitTicks > 0, online = layout.mini.w === 0; // one view, no minimap: the strip across the top
    const stats = (s: (typeof w.ships)[number]) => (timed ? `K${s.kills} D${s.deaths}` : s.out ? "OUT" : `lives ${s.lives}`);
    const left = Math.max(0, w.tunables.timeLimitTicks - w.tick), secs = Math.ceil(left / 40);
    const clock = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`, clockCol = left < 40 * 30 ? "#f66" : "#ddd";
    ctx.font = "bold 12px monospace"; ctx.textBaseline = "middle";
    if (online) {
      ctx.fillStyle = "#000"; ctx.fillRect(0, 0, layout.W, SCORE_H);
      ctx.fillStyle = "#333"; ctx.fillRect(0, SCORE_H - 1, layout.W, 1);
      const edge = touchMode ? 50 : 6; // on a phone the menu button sits in the top right corner
      const clockW = timed ? 44 : 0, seg = (layout.W - clockW - edge - 2) / w.ships.length, y = SCORE_H / 2 - 0.5;
      w.ships.forEach((s, i) => {
        ctx.fillStyle = SHIP_COLORS[i];
        const x = 6 + i * seg;
        if (i === (session ? session.slot : 0)) ctx.fillText(">", x, y); // you
        drawHead(x + 11, SCORE_H / 2 - 0.5, isBot(i), SHIP_COLORS[i]);
        ctx.fillText(stats(s), x + 27, y);
      });
      if (timed) { ctx.fillStyle = clockCol; ctx.textAlign = "right"; ctx.fillText(clock, layout.W - edge, y); }
      drawNotice(0, 0, layout.W - (touchMode ? 44 : 0), SCORE_H - 1); // a joiner or leaver replaces the scores for a few seconds
    } else {
      const cx = layout.views[0].w + MAP_GAP / 2, m = layout.mini;
      ctx.textAlign = "center";
      if (timed) { ctx.font = "bold 16px monospace"; ctx.fillStyle = clockCol; ctx.fillText(clock, cx, m.y - 12); ctx.font = "bold 12px monospace"; }
      w.ships.forEach((s, i) => {
        ctx.fillStyle = SHIP_COLORS[i];
        const y = m.y + m.h + 16 + i * 16, tw = ctx.measureText(stats(s)).width, x0 = Math.round(cx - (15 + tw) / 2);
        drawHead(x0, y, isBot(i), SHIP_COLORS[i]);
        ctx.textAlign = "left"; ctx.fillText(stats(s), x0 + 16, y); ctx.textAlign = "center";
      });
    }
    ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
  }

  function render(alpha: number) {
    ctx.fillStyle = "#000"; ctx.fillRect(0, 0, layout.W, layout.H);
    if (session && !(session.state === "playing" && session.world)) { if (!menu.visible) drawStatus(); return; } // the lobby menu says it all
    const vs = viewShips();
    vs.forEach((shipIdx, k) => drawView(layout.views[k], shipIdx, alpha));
    if (layout.mini.w > 0) drawMinimap(layout.mini, alpha);
    drawScoreboard();
    if (session && session.idleUntil > 0) drawIdleWarning(session.idleUntil);

    ctx.fillStyle = "#ccc"; ctx.font = "10px monospace";
    if (session) {
      const p = session.predictor!;
      if (showPing) ctx.fillText(`P${session.slot + 1}  ping ${Math.round(session.rtt)}ms (+-${Math.round(session.jitter)})  ahead ${session.ahead}  fix ${p.lastCorrection.toFixed(1)}px/${p.lastReplay}t${lag || loss ? `  SIM lag ${lag} loss ${loss}%` : ""}`, 4, layout.H - 4);
    } else if (!touchMode && (!document.getElementById("panel")!.classList.contains("hidden") || state.paused)) { // dev info: with the Tab panel open, or paused
      const ctrl = world.ships.map((_, i) => `P${i + 1}:${setup.controllers[i]}`).join(" ");
      ctx.fillText(`${ctrl}  tick ${world.tick}  ${tps}tps${state.paused ? "  PAUSED" : ""}${state.slow ? "  SLOW" : ""}`, 4, layout.H - 4);
    }
    if (world.over) drawGameOver();
  }

  /** The end-of-match panel: big and centred, in the winner's colour. */
  /** Three signal bars at (x, y), only when the connection is not good: amber for slow, flashing red for bad, crossed for lost. */
  function drawSignal(x: number, y: number) {
    const s = session!, now = performance.now();
    const q = netMeter.update({ rtt: s.rtt, jitter: s.jitter, ahead: s.ahead, sinceSnapshotMs: s.lastSnapshotAt < 0 ? 0 : now - s.lastSnapshotAt }, now);
    if (q === 0) return;
    if (q === 2 && Math.floor(now / 500) % 2 === 1) return; // flashes
    const lit = q === 1 ? 2 : 1, col = q === 1 ? "#fb3" : "#f44";
    ctx.fillStyle = "#0008"; ctx.fillRect(x - 3, y - 3, 22, 18);
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = i < lit && q !== 3 ? col : "#555";
      ctx.fillRect(x + i * 6, y + 10 - (i + 1) * 3, 4, (i + 1) * 3 + 2);
    }
    if (q === 3) { ctx.strokeStyle = "#f44"; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x - 1, y + 1); ctx.lineTo(x + 17, y + 12); ctx.moveTo(x + 17, y + 1); ctx.lineTo(x - 1, y + 12); ctx.stroke(); }
  }

  /** The server is about to remove you for pressing nothing: a red banner across the middle with the seconds left. */
  function drawIdleWarning(until: number) {
    const secs = Math.max(0, Math.ceil((until - performance.now()) / 1000));
    const w = Math.min(layout.W - 16, 300), h = 44, x = Math.round((layout.W - w) / 2), y = Math.round(layout.H / 2 - h / 2);
    ctx.fillStyle = "#300e"; ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = "#f44"; ctx.lineWidth = 2; ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
    ctx.textAlign = "center"; ctx.fillStyle = "#fff"; ctx.font = "bold 14px monospace";
    ctx.fillText(`Still there? Removed in ${secs}`, layout.W / 2, y + 19);
    ctx.fillStyle = "#fbb"; ctx.font = "11px monospace";
    ctx.fillText(touchMode ? "Touch the controls to stay" : "Press any game key to stay", layout.W / 2, y + 35);
    ctx.textAlign = "left";
  }

  function drawGameOver() {
    const n = world.ships.length, timed = world.tunables.timeLimitTicks > 0;
    const pw = Math.min(layout.W - 16, 340), ph = 112 + n * 20, px = Math.round((layout.W - pw) / 2), py = Math.round((layout.H - ph) / 2);
    const col = world.winner < 0 ? "#fff" : SHIP_COLORS[world.winner];
    ctx.fillStyle = "#000e"; ctx.fillRect(px, py, pw, ph);
    ctx.strokeStyle = col; ctx.lineWidth = 3; ctx.strokeRect(px + 1.5, py + 1.5, pw - 3, ph - 3);
    ctx.textAlign = "center";
    ctx.fillStyle = col; ctx.font = "bold 26px monospace";
    ctx.fillText(world.winner < 0 ? "DRAW" : `PLAYER ${world.winner + 1} WINS`, layout.W / 2, py + 40);
    ctx.fillStyle = "#ddd"; ctx.font = "13px monospace";
    ctx.fillText(session ? (session.rematchTicks > 0 ? `Next match in ${Math.max(1, Math.ceil((session.rematchTicks - world.overTick) / 40))} - ${touchMode ? "tap menu to leave" : "Esc to leave"}` : "Next match starts shortly") : touchMode ? "Back: menu" : "Enter or R: rematch     Esc: menu", layout.W / 2, py + 64);
    ctx.font = "bold 14px monospace";
    // finishing order: the winner first, then the rest on the match score (a timed game: kills, then fewer deaths; a lives game: lives left, then kills)
    const order = world.ships.map((_, i) => i).sort((a, b) => {
      if (a === world.winner || b === world.winner) return a === world.winner ? -1 : 1;
      const x = world.ships[a], y = world.ships[b];
      return (timed ? y.kills - x.kills || x.deaths - y.deaths : Math.max(0, y.lives) - Math.max(0, x.lives) || y.kills - x.kills) || a - b;
    });
    order.forEach((i, row) => {
      const s = world.ships[i];
      ctx.fillStyle = SHIP_COLORS[i];
      const score = timed ? `kills ${s.kills}  deaths ${s.deaths}` : `lives ${Math.max(0, s.lives)}  kills ${s.kills}`;
      ctx.fillText(`${row + 1}. P${i + 1}${session?.bots[i] ? " (bot)" : ""}  ${score}  wins ${wins[i]}`, layout.W / 2, py + 94 + row * 20);
    });
    ctx.textAlign = "left";
  }

  requestAnimationFrame(frame);
}

main().catch((e) => { document.body.innerHTML = `<pre style="color:#f88">${e.stack ?? e}</pre>`; });
