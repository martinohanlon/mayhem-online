import { spawn } from "node:child_process";

// Menu and lobby end-to-end test: drives the real client in headless Edge over the DevTools protocol.
//   pnpm --filter @mayhem/client exec vite --port 5199 &      (client; E2E_CLIENT_PORT)
//   PORT=8799 pnpm dev:server &                                (game server; E2E_SERVER_PORT)
// The ports have the defaults shown and can be changed in .env (see .env.example).
//   node tools/e2e-menu.mjs                                    (env: EDGE=<path to msedge.exe or chrome>)
// The ?testing option is used for the server address; the last checks cover the developer options.
// It opens each client in its own window (a background tab gets no animation frames) and is muted.
import { tmpdir } from "node:os";
import { join } from "node:path";
try { process.loadEnvFile(new URL("../.env", import.meta.url)); } catch { /* no .env: the defaults apply (see .env.example) */ }
const CLIENT_PORT = process.env.E2E_CLIENT_PORT ?? "5199", SERVER_PORT = process.env.E2E_SERVER_PORT ?? "8799", DEBUG_PORT = Number(process.env.E2E_DEBUG_PORT ?? 9333);
const EDGE = process.env.EDGE ?? "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const PROF = join(tmpdir(), "mayhem-e2e-profile");
const BASE = `http://localhost:${CLIENT_PORT}/?testing&server=localhost:${SERVER_PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { (ok ? pass++ : fail++); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : "   " + extra}`); };

const edge = spawn(EDGE, ["--headless=new", `--remote-debugging-port=${DEBUG_PORT}`, `--user-data-dir=${PROF}`, "--no-first-run", "--mute-audio", "--window-size=900,700", "about:blank"], { stdio: "ignore" });
for (let i = 0; i < 40; i++) { try { await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`); break; } catch { await wait(250); } }

async function tab(url) {
  // each client gets its own window: a background tab gets no animation frames, so its game would not run
  const ver = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`)).json();
  const bws = new WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((r) => bws.addEventListener("open", r));
  const targetId = await new Promise((res) => {
    bws.addEventListener("message", (m) => { const d = JSON.parse(m.data); if (d.id === 1) res(d.result.targetId); });
    bws.send(JSON.stringify({ id: 1, method: "Target.createTarget", params: { url, newWindow: true, width: 900, height: 700 } }));
  });
  const t = (await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`)).json()).find((x) => x.id === targetId);
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  let id = 0; const pending = new Map();
  ws.addEventListener("message", (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } });
  const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => (await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true })).result?.result?.value;
  const key = async (code, key = code, text) => {
    const vk = { Enter: 13, Escape: 27, ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39, Backspace: 8 }[code] ?? 0;
    await send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", code, key, windowsVirtualKeyCode: vk, text });
    await send("Input.dispatchKeyEvent", { type: "keyUp", code, key, windowsVirtualKeyCode: vk });
    await wait(60);
  };
  /** hold a key long enough for the game's 40 Hz input sampling to see it */
  const hold = async (code, key, ms = 150) => {
    await send("Input.dispatchKeyEvent", { type: "rawKeyDown", code, key, windowsVirtualKeyCode: 32 });
    await wait(ms);
    await send("Input.dispatchKeyEvent", { type: "keyUp", code, key, windowsVirtualKeyCode: 32 });
  };
  const type = async (s) => { for (const ch of s) await key("Key" + ch.toUpperCase(), ch, ch); };
  const menu = () => ev(`document.getElementById("menu").classList.contains("hidden") ? "(hidden)" : document.getElementById("menu").innerText`);
  const sess = () => ev(`(() => { const s = window.__session; return s ? JSON.stringify({ state: s.state, room: s.room, slot: s.slot, error: s.error, loading: s.loading }) : "null"; })()`);
  await send("Page.enable"); await send("Runtime.enable");
  await wait(1500);
  return { send, ev, key, hold, type, menu, sess, close: () => fetch(`http://127.0.0.1:${DEBUG_PORT}/json/close/${t.id}`) };
}

try {
  // --- main menu ---
  const a = await tab(BASE);
  let m = await a.menu();
  check("main menu lists the five entries", ["MAYHEM ONLINE", "Quick play", "Local play", "Online play", "Settings", "Credits"].every((x) => m.includes(x)), m);

  // --- the demo behind the main menu is a four-bot, four-view match (a 4 view layout is taller than a 2 view one) ---
  check("the demo behind the menu shows four views", (await a.ev(`document.getElementById("game").height`)) > 520);

  const pos = () => a.ev(`JSON.stringify(window.__game.world().ships.map((s) => [Math.round(s.px), Math.round(s.py)]))`);
  const p0 = JSON.parse(await pos()); await wait(7000); const p1 = JSON.parse(await pos());
  const moved = p0.filter((p, i) => Math.hypot(p[0] - p1[i][0], p[1] - p1[i][1]) > 20).length;
  check("the demo bots really fly (at least 3 of 4 ships moved)", moved >= 3, JSON.stringify([p0, p1]));

  // --- credits and back ---
  for (let i = 0; i < 4; i++) await a.key("ArrowDown");
  await a.key("Enter");
  check("credits screen opens", (await a.menu()).includes("CREDITS"));
  await a.key("Escape");
  check("Esc returns to the main menu", (await a.menu()).includes("MAYHEM ONLINE"));

  // --- host a game: Online play > Host a game > Start game menu ---
  await a.key("Home"); // swallowed
  for (let i = 0; i < 4; i++) await a.key("ArrowUp"); // wrap to top entry area
  m = await a.menu();
  // go to Online play (3rd entry): cursor position is unknown after wrapping, so use a fresh page
  await a.close();
  const h = await tab(BASE);
  await h.key("ArrowDown"); await h.key("ArrowDown"); await h.key("Enter"); // Online play
  m = await h.menu();
  check("online play menu: Host a game / Join a game", m.includes("ONLINE PLAY") && m.includes("Host a game") && m.includes("Join a game"), m);
  await h.key("Enter"); // Host a game
  m = await h.menu();
  check("start game menu (host) has the table's entries", ["HOST A GAME", "Open the lobby", "Players", "Player 1: you", "Bot difficulty", "Level", "Game type", "Hardcore"].every((x) => m.includes(x)), m);
  check("game type is Time by default: Time row (2 minutes), no Lives row", /Game type\s+.*Time/.test(m) && /\nTime\s+.*2 minutes/.test(m) && !/\nLives\s/.test(m), m);
  // Players=2 default. Player 2 is the 3rd selectable row (after Open the lobby, Players): set it to Human
  await h.key("ArrowDown"); await h.key("ArrowDown"); await h.key("ArrowRight");
  m = await h.menu();
  check("player 2 can be set to Human", /Player 2\s+.*Human/.test(m), m);
  // Game type: Time 2 minutes
  for (let i = 0; i < 3; i++) await h.key("ArrowDown"); // Bot difficulty, Level, Game type
  await h.key("ArrowLeft");
  m = await h.menu();
  check("game type Lives swaps the Time row for a Lives row", /Game type\s+.*Lives/.test(m) && /\nLives\s/.test(m) && !/\nTime\s/.test(m), m);
  await h.key("ArrowRight"); // back to Time
  m = await h.menu();
  check("and back to Time, 2 minutes", /\nTime\s+.*2 minutes/.test(m) && !/\nLives\s/.test(m), m);
  for (let i = 0; i < 5; i++) await h.key("ArrowUp");
  await h.key("Enter"); // Open the lobby
  await wait(1800);
  m = await h.menu();
  check("lobby shows the code and 1/2", /Code\s+[A-Z]{4}/.test(m) && /Waiting for players\s+1\/2/.test(m), m);
  check("lobby says start needs the human seat", m.includes("Start once every human seat is filled") && !m.includes("Start game"), m);
  const code = /Code\s+([A-Z]{4})/.exec(m)[1];
  check("lobby has the copy invite link button and no URL text", m.includes("Copy invite link") && !m.includes("room="), m);

  // --- guest joins by typing the code in the Join screen ---
  const g = await tab(BASE);
  for (let i = 0; i < 2; i++) await g.key("ArrowDown");
  await g.key("Enter"); await g.key("ArrowDown"); await g.key("Enter"); // Online play > Join a game
  m = await g.menu();
  check("join screen has a code field", m.includes("JOIN A GAME") && m.includes("Game code"), m);
  check("the code field is a real input and has the keyboard", await g.ev(`document.activeElement && document.activeElement.tagName === "INPUT"`));
  await g.type("zz1"); // junk first: digits are dropped, lower case is upcased
  check("only letters are accepted, upper-cased", (await g.ev(`document.querySelector("#menu input").value`)) === "ZZ", await g.ev(`document.querySelector("#menu input").value`));
  await g.key("Enter"); // too short
  check("a short code is refused with a hint", (await g.menu()).includes("4 letters"));
  await g.ev(`document.querySelector("#menu input").value = ""; document.querySelector("#menu input").dispatchEvent(new Event("input", { bubbles: true })); 0`);
  await g.type(code.toLowerCase());
  await g.key("Enter");
  await wait(2500);
  m = await g.menu();
  check("guest lands in the lobby, sees 2/2 and waits for the host", m.includes("LOBBY") && /Waiting for players\s+2\/2/.test(m) && m.includes("Waiting for the host to start"), m);
  m = await h.menu();
  check("host lobby now offers Start game", /Waiting for players\s+2\/2/.test(m) && m.includes("Start game"), m);
  await h.key("Enter"); // cursor was homed onto Start game
  await wait(3000);
  const hs = JSON.parse(await h.sess()), gs = JSON.parse(await g.sess());
  check("both are playing after the host starts", hs.state === "playing" && gs.state === "playing", JSON.stringify([hs, gs]));
  check("lobby menu is gone in play", (await h.menu()) === "(hidden)" && (await g.menu()) === "(hidden)");
  const lim = await h.ev(`window.__session.world.tunables.timeLimitTicks`);
  check("the Time: 2 minutes setting reached the match", lim === 2 * 60 * 40, String(lim));

  // --- the other player's shots are heard: the host fires, the guest's audio must trigger a shot sound ---
  await g.key("ShiftLeft"); // any key press unlocks the guest's audio
  await wait(2500);
  const before = JSON.parse(await g.ev(`JSON.stringify(window.__sfx.triggered)`)).shoot ?? 0;
  for (let i = 0; i < 4; i++) { await h.hold("Space", " "); await wait(500); }
  await wait(800);
  const after = JSON.parse(await g.ev(`JSON.stringify(window.__sfx.triggered)`)).shoot ?? 0;
  const dbg = async (t) => t.ev(`JSON.stringify({ trig: window.__sfx.triggered, ctx: !!window.__sfx.ctx, ready: window.__sfx.ready, listener: window.__sfx.listener, bullets: window.__session.world.ships.map((s) => s.bullets.filter((b) => !b.free).length) })`);
  check("a shot fired by the other player is heard", after > before, `before ${before} after ${after}  host ${await dbg(h)}  guest ${await dbg(g)}`);

  // --- in-game menu and leaving ---
  await g.key("Escape");
  m = await g.menu();
  check("Esc opens the game menu (Resume / Leave game / Settings)", m.includes("GAME MENU") && m.includes("Resume") && m.includes("Leave game") && m.includes("Settings"), m);
  await g.key("Escape");
  check("Esc closes it again", (await g.menu()) === "(hidden)");
  await g.key("Escape"); await g.key("ArrowDown"); await g.key("Enter"); // Leave game
  m = await g.menu();
  check("Leave game asks first: Yes, leave / No, keep playing", m.includes("LEAVE THE GAME?") && m.includes("No, keep playing") && m.includes("Yes, leave"), m);
  await g.key("Escape");
  check("Esc on the question goes back to the game menu", (await g.menu()).includes("GAME MENU"));
  await g.key("ArrowDown"); await g.key("Enter"); await g.key("ArrowDown"); await g.key("Enter"); // Leave game, then No (the second row)
  check("No keeps you in the game", (await g.menu()) === "(hidden)" && JSON.parse(await g.sess()).state === "playing");
  await g.key("Escape"); await g.key("ArrowDown"); await g.key("Enter"); await g.key("Enter"); // Leave game, then Yes (the first row)
  m = await g.menu();
  check("Yes goes to the main menu", m.includes("MAYHEM ONLINE"), m);

  // --- failed join comes back to the menu ---
  await g.key("ArrowDown"); await g.key("ArrowDown"); await g.key("Enter"); await g.key("ArrowDown"); await g.key("Enter");
  await g.type("qqqq"); await g.key("Enter"); await wait(1500);
  const es = JSON.parse(await g.sess());
  check("joining a missing game reports an error", es.error === "room not found", JSON.stringify(es));
  await g.key("Escape");
  check("Esc after the error returns to the main menu", (await g.menu()).includes("MAYHEM ONLINE"));

  // --- quick play: straight into the arena ---
  await g.key("ArrowDown"); await g.key("ArrowUp"); await g.key("Enter"); // top entry
  // cursor lands wherever; navigate explicitly: main menu cursor starts on Quick play after show()
  await wait(3500);
  const qs = JSON.parse(await g.sess());
  check("Quick play joins the arena and plays", qs.room === "ARENA" && qs.state === "playing", JSON.stringify(qs));
  await g.key("ArrowRight"); await wait(1500); // a key press unlocks audio; give the sounds a moment to decode and play
  const mix = JSON.parse(await g.ev(`JSON.stringify({ mix: window.__sfx.mix, slot: window.__session.slot })`));
  check("in the arena you hear yourself at full volume and the others by distance",
    mix.mix.length === 4 && mix.mix[mix.slot] === 1 && mix.mix.every((v, i) => i === mix.slot || (v >= 0 && v < 1)), JSON.stringify(mix));
  await h.close(); await g.close();

  // --- an Xbox pad (faked: headless Edge has none): menus, then flying ---
  const x = await tab(BASE);
  await x.ev(`window.__pad = { axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
    navigator.getGamepads = () => [{ connected: true, mapping: "standard", axes: window.__pad.axes, buttons: window.__pad.buttons }]; true`);
  const press = async (i, ms = 150) => { await x.ev(`window.__pad.buttons[${i}].pressed = true`); await wait(ms); await x.ev(`window.__pad.buttons[${i}].pressed = false`); await wait(150); };
  const D_DOWN = 13, BTN_A = 0, BTN_B = 1, START = 9;
  await press(D_DOWN); await press(BTN_A); // Local play
  check("pad: D-pad down and A open Local play", (await x.menu()).includes("LOCAL PLAY"), await x.menu());
  await press(BTN_B);
  check("pad: B goes back to the main menu", (await x.menu()).includes("MAYHEM ONLINE"), await x.menu());
  await press(D_DOWN); await press(BTN_A); await press(BTN_A); // Local play > Start game
  await wait(1200);
  check("pad: A on Start game begins the game", (await x.menu()) === "(hidden)", await x.menu());
  const py = async () => JSON.parse(await x.ev(`JSON.stringify(window.__game.world().ships[0].py)`));
  const y0 = await py();
  await x.ev(`window.__pad.buttons[0].pressed = true`); await wait(1500); await x.ev(`window.__pad.buttons[0].pressed = false`);
  const y1 = await py();
  check("pad: holding A thrusts ship 1 off its base", Math.abs(y1 - y0) > 10, JSON.stringify([y0, y1]));
  await press(START);
  check("pad: Start opens the game menu", (await x.menu()).includes("GAME MENU"), await x.menu());
  await press(START);
  check("pad: Start again closes it", (await x.menu()) === "(hidden)", await x.menu());
  await x.close();

  // --- local play ---
  const l = await tab(BASE);
  await l.key("ArrowDown"); await l.key("Enter"); // Local play
  m = await l.menu();
  check("local start menu: no Any option and a plain Start game", m.includes("LOCAL PLAY") && m.includes("Start game") && !m.includes("Open the lobby") && m.includes("Player 1") && !m.includes("you (the host)"), m);
  await l.key("Enter"); await wait(1200);
  check("Start game begins the local game", (await l.menu()) === "(hidden)");
  await l.key("Escape");
  m = await l.menu();
  check("Esc in a local game opens the game menu", m.includes("GAME MENU") && m.includes("Local game"), m);
  await l.key("ArrowDown"); await l.key("Enter"); // Leave game
  check("Leave game asks first in a local game too", (await l.menu()).includes("LEAVE THE GAME?"));
  await l.key("Enter"); // Yes, leave (the first row)
  check("Yes returns to the main menu", (await l.menu()).includes("MAYHEM ONLINE"));
  await l.close();

  // --- developer options: ignored without ?testing, and the Tab panel only opens with it ---
  const panelOpen = (t) => t.ev(`!document.getElementById("panel").classList.contains("hidden")`);
  const plain = await tab(`http://localhost:${CLIENT_PORT}/?level=3&players=3&bots=hard`);
  check("without ?testing, ?level and ?players do not skip the menu", (await plain.menu()).includes("MAYHEM ONLINE"), await plain.menu());
  await plain.key("Escape"); await plain.key("Tab");
  check("without ?testing, Tab does not open the tunables panel", !(await panelOpen(plain)));
  await plain.close();
  // an invite link (?room=CODE) goes online while the page starts up (0.2.1: it threw a ReferenceError)
  const inv = await tab(`${BASE}&room=ZZZZ`);
  check("an invite link ?room=CODE starts an online session", (await inv.sess()) !== "null", await inv.sess());
  await inv.close();
  const dev = await tab(`http://localhost:${CLIENT_PORT}/?testing&level=3&players=3`);
  check("with ?testing, ?level and ?players start a local match", (await dev.menu()) === "(hidden)", await dev.menu());
  await dev.key("Tab");
  check("with ?testing, Tab opens the tunables panel in local play", await panelOpen(dev));
  await dev.close();
} catch (e) {
  fail++; console.log("EXCEPTION", e);
}
console.log(`\n${pass} passed, ${fail} failed`);
edge.kill();
process.exit(0);
