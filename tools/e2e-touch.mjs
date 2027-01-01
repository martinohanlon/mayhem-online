import { spawn } from "node:child_process";

// Phone layout and touch controls end-to-end test: the real client in headless Edge as a 390x844 phone with touch emulation.
//   pnpm --filter @mayhem/client exec vite --port 5199 &      (client; E2E_CLIENT_PORT, and the browser's debugging port is E2E_DEBUG_PORT + 1: see .env.example)
//   node tools/e2e-touch.mjs                                   (env: EDGE=<path to msedge.exe or chrome>, SHOTS=<dir> to save screenshots)
// A local one-human game (?testing&players=2&level=1) is used so no game server is needed; the controls work the same online.
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
try { process.loadEnvFile(new URL("../.env", import.meta.url)); } catch { /* no .env: the defaults apply (see .env.example) */ }
const CLIENT_PORT = process.env.E2E_CLIENT_PORT ?? "5199", SERVER_PORT = process.env.E2E_SERVER_PORT ?? "8799", DEBUG_PORT = Number(process.env.E2E_DEBUG_PORT ?? 9333);
const EDGE = process.env.EDGE ?? "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const PROF = join(tmpdir(), "mayhem-e2e-touch-profile");
const PORT = DEBUG_PORT + 1;
const URL_ = `http://localhost:${CLIENT_PORT}/?testing&touch=1&players=2&level=1&bots=easy`;
const W = 390, H = 844;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { (ok ? pass++ : fail++); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : "   " + extra}`); };

const edge = spawn(EDGE, ["--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROF}`, "--no-first-run", "--mute-audio", "about:blank"], { stdio: "ignore" });
for (let i = 0; i < 40; i++) { try { await fetch(`http://127.0.0.1:${PORT}/json/version`); break; } catch { await wait(250); } }

const ver = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
const bws = new WebSocket(ver.webSocketDebuggerUrl);
await new Promise((r) => bws.addEventListener("open", r));
const targetId = await new Promise((res) => {
  bws.addEventListener("message", (m) => { const d = JSON.parse(m.data); if (d.id === 1) res(d.result.targetId); });
  bws.send(JSON.stringify({ id: 1, method: "Target.createTarget", params: { url: "about:blank", newWindow: true, width: W, height: H } }));
});
const tinfo = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((x) => x.id === targetId);
const ws = new WebSocket(tinfo.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let id = 0; const pending = new Map();
ws.addEventListener("message", (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } });
const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expr) => (await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true })).result?.result?.value;

await send("Page.enable"); await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: true });
await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
await send("Page.navigate", { url: URL_ });
await wait(2500);

/** the fingers currently down: [{id, x, y}] (an empty list lifts them all) */
const touch = (type, pts) => send("Input.dispatchTouchEvent", { type, touchPoints: pts.map((p) => ({ x: p.x, y: p.y, id: p.id })) });
const rect = async (sel) => JSON.parse(await ev(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return JSON.stringify({ x: r.x, y: r.y, w: r.width, h: r.height }); })()`));
const at = (r, f) => ({ x: Math.round(r.x + r.w * f), y: Math.round(r.y + r.h / 2) });
const bits = () => ev(`window.__touch.bits()`);
const shipNow = async () => JSON.parse(await ev(`JSON.stringify((() => { const s = window.__game.world().ships[0]; return { angle: s.angle, thrust: s.thrust, shots: s.bullets.filter((b) => !b.free).length }; })())`));
const shot = async (name) => { if (!process.env.SHOTS) return; const r = await send("Page.captureScreenshot", { format: "png" }); writeFileSync(join(process.env.SHOTS, name), Buffer.from(r.result.data, "base64")); };

try {
  // --- layout ---
  const canvas = await rect("#game"), pad = await rect("#touch-pad"), cluster = await rect("#touch-cluster"), band = await rect("#touch-band"), pause = await rect("#touch-pause");
  check("the controls show", (await ev(`!document.getElementById("touch").classList.contains("hidden")`)) === true);
  check("the view is as wide as the phone", Math.abs(canvas.w - W) <= 1, JSON.stringify(canvas));
  check("the game view sits above the control band without overlap", canvas.y + canvas.h <= band.y + 1, JSON.stringify({ canvas, band }));
  check("the band is about a quarter of the screen", band.h >= 150 && band.h <= 260, String(band.h));
  check("slide pad on the left, cluster on the right", pad.x < cluster.x && pad.x + pad.w <= cluster.x + 1, JSON.stringify({ pad, cluster }));
  check("the controls are big enough for a thumb (at least 44 px tall)", pad.h >= 44 && cluster.h >= 44, JSON.stringify({ pad, cluster }));
  check("a menu button is in the top right corner", pause.x + pause.w <= W + 1 && pause.x > W / 2 && pause.y < 10, JSON.stringify(pause));
  check("menu is closed in a game started from a URL", (await ev(`document.getElementById("menu").classList.contains("hidden")`)) === true);

  // --- slide pad: the finger's position is the state ---
  await touch("touchStart", [{ id: 1, ...at(pad, 0.08) }]); await wait(250); // past the tap time, so the turn is held
  const L = await bits();
  await touch("touchMove", [{ id: 1, ...at(pad, 0.5) }]); await wait(120);
  const C = await bits();
  await touch("touchMove", [{ id: 1, ...at(pad, 0.92) }]); await wait(250);
  const R = await bits();
  await touch("touchMove", [{ id: 1, x: Math.round(pad.x + pad.w + 150), y: at(pad, 0.5).y }]); await wait(250); // past the edge of the pad
  const past = await bits();
  await touch("touchEnd", []); await wait(60);
  const none = await bits();
  check("slide pad: left, dead zone and right are three different states", L !== 0 && C === 0 && R !== 0 && L !== R, JSON.stringify([L, C, R]));
  check("sliding past the edge of the pad stays at right", past === R, JSON.stringify([past, R]));
  check("lifting the thumb lets go", none === 0, String(none));

  // the ship really turns, each way
  // (a ship sitting on its base cannot turn, so lift off first: thrust with the right thumb while turning with the left)
  await touch("touchStart", [{ id: 2, ...at(cluster, 0.6) }]); await wait(700);
  const a0 = (await shipNow()).angle;
  await touch("touchStart", [{ id: 2, ...at(cluster, 0.6) }, { id: 1, ...at(pad, 0.08) }]); await wait(400);
  const a1 = (await shipNow()).angle;
  await touch("touchMove", [{ id: 2, ...at(cluster, 0.6) }, { id: 1, ...at(pad, 0.92) }]); await wait(400); // under half a turn each way, or the angle difference wraps
  const a2 = (await shipNow()).angle;
  await touch("touchEnd", []);
  const d1 = (((a1 - a0) % 360) + 540) % 360 - 180, d2 = (((a2 - a1) % 360) + 540) % 360 - 180;
  check("the left side turns the ship one way and the right side the other", Math.abs(d1) > 5 && Math.abs(d2) > 5 && Math.sign(d1) !== Math.sign(d2), JSON.stringify([a0, a1, a2]));

  // --- cluster targets ---
  // Fire pulses, so a target's bits are everything seen over a moment, not one sample
  const tgt = async (f) => { await touch("touchStart", [{ id: 2, ...at(cluster, f) }]); let b = 0; for (let i = 0; i < 25; i++) { b |= await bits(); await wait(10); } await touch("touchEnd", []); await wait(60); return b; };
  const fireOnly = await tgt(0.1), both = await tgt(0.38), thrustOnly = await tgt(0.6), shield = await tgt(0.88);
  check("Fire, Fire + Thrust, Thrust and Shield are four different targets", new Set([fireOnly, both, thrustOnly, shield]).size === 4, JSON.stringify([fireOnly, both, thrustOnly, shield]));
  check("Fire + Thrust is the other two together", (fireOnly | thrustOnly) === both, JSON.stringify([fireOnly, thrustOnly, both]));

  // --- each button lights by itself ---
  const litNow = () => ev(`JSON.stringify([".left", ".right", ".fire", ".thrust", ".both", ".shield"].filter((c) => document.querySelector(c).classList.contains("lit")))`).then(JSON.parse);
  const litAt = async (r, f, hold = 80) => { await touch("touchStart", [{ id: 2, ...at(r, f) }]); await wait(hold); const l = await litNow(); await touch("touchEnd", []); await wait(40); return l; };
  check("nothing is lit with no finger down", (await litNow()).length === 0);
  check("the left pad button lights alone", JSON.stringify(await litAt(pad, 0.08)) === '[".left"]');
  check("the right pad button lights alone", JSON.stringify(await litAt(pad, 0.92)) === '[".right"]');
  check("no pad button is lit in the dead zone", (await litAt(pad, 0.5)).length === 0);
  check("Fire lights alone", JSON.stringify(await litAt(cluster, 0.1)) === '[".fire"]');
  check("Thrust lights alone", JSON.stringify(await litAt(cluster, 0.6)) === '[".thrust"]');
  check("Shield lights alone", JSON.stringify(await litAt(cluster, 0.9)) === '[".shield"]');
  check("the overlap lights Fire, Thrust and itself", JSON.stringify((await litAt(cluster, 0.38)).sort()) === JSON.stringify([".both", ".fire", ".thrust"]));
  await touch("touchStart", [{ id: 2, ...at(cluster, 0.1) }]); await wait(600); // between automatic shots the input is off but the button stays lit
  check("Fire stays lit while it is held, between its automatic shots", JSON.stringify(await litNow()) === '[".fire"]');
  await touch("touchMove", [{ id: 2, ...at(cluster, 0.6) }]); await wait(60);
  check("sliding from Fire to Thrust moves the light", JSON.stringify(await litNow()) === '[".thrust"]');
  await touch("touchEnd", []); await wait(60);
  check("lifting the thumb puts the lights out", (await litNow()).length === 0);
  await touch("touchStart", [{ id: 1, ...at(pad, 0.08) }, { id: 2, ...at(cluster, 0.9) }]); await wait(80);
  check("two thumbs light their own buttons", JSON.stringify((await litNow()).sort()) === JSON.stringify([".left", ".shield"]));
  await shot("phone-lit.png");
  await touch("touchEnd", []); await wait(60);
  check("the zones have no outer box of their own", (await ev(`["touch-pad", "touch-cluster"].every((i) => getComputedStyle(document.getElementById(i)).borderTopWidth === "0px")`)) === true);

  // thrust moves the ship (a fresh game: the turn test above may have flown into a wall)
  await send("Page.navigate", { url: URL_ }); await wait(2500);
  const s0 = await shipNow();
  await touch("touchStart", [{ id: 2, ...at(cluster, 0.6) }]); await wait(600);
  const s1 = await shipNow(); await touch("touchEnd", []);
  check("holding Thrust fires the engine", s1.thrust > 0 && s0.thrust === 0, JSON.stringify([s0, s1]));

  // --- two thumbs at once ---
  await touch("touchStart", [{ id: 1, ...at(pad, 0.08) }, { id: 2, ...at(cluster, 0.6) }]); await wait(250); // past the tap time (tapMs 50), so the turn is held
  const two = await bits();
  await shot("phone-game.png");
  await touch("touchEnd", []);
  check("both thumbs at once: turn and thrust together", two === (L | thrustOnly), JSON.stringify([two, L, thrustOnly]));

  // --- fire: auto-fire while held, and slower than tapping by hand ---
  // count the fire bit's rising edges inside the page (every 4 ms), while this script holds or taps; Node's own polling is too slow to see a 50 ms pulse
  const FIRE = fireOnly;
  const edgesWhile = async (ms, act) => {
    await ev(`window.__e = 0; window.__w = false; window.__iv = setInterval(() => { const f = (window.__touch.bits() & ${FIRE}) !== 0; if (f && !window.__w) window.__e++; window.__w = f; }, 4); 0`);
    await act(ms);
    await ev(`clearInterval(window.__iv); 0`);
    return ev(`window.__e`);
  };
  await send("Page.navigate", { url: URL_ }); await wait(2500); // a fresh game again: the ship above was flown about
  await touch("touchStart", [{ id: 2, ...at(cluster, 0.1) }]);
  const held = await edgesWhile(2000, wait);
  const heldShots = (await shipNow()).shots;
  await touch("touchEnd", []); await wait(100);
  check("holding Fire auto-fires about 4 times a second", held >= 6 && held <= 10, String(held));
  check("and those are real shots in the game", heldShots >= 2, String(heldShots));
  const taps = await edgesWhile(2000, async (ms) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) { await touch("touchStart", [{ id: 2, ...at(cluster, 0.1) }]); await wait(20); await touch("touchEnd", []); await wait(110); } // about 7 taps a second
  });
  check("tapping by hand is faster than holding", taps > held, JSON.stringify({ taps, held }));
  await wait(1500); // let the bullets go
  const before = (await shipNow()).shots;
  await touch("touchStart", [{ id: 2, ...at(cluster, 0.1) }]); await wait(20); await touch("touchEnd", []); await wait(200);
  check("a very short tap still fires a real shot", (await shipNow()).shots > before, String(before));

  // --- menu button and the Back button ---
  await touch("touchStart", [{ id: 3, x: Math.round(pause.x + 20), y: Math.round(pause.y + 20) }]); await touch("touchEnd", []); await wait(150);
  const menuText = () => ev(`document.getElementById("menu").classList.contains("hidden") ? "(hidden)" : document.getElementById("menu").innerText`);
  let m = await menuText();
  check("the menu button opens the game menu", m.includes("GAME MENU") && m.includes("Resume"), m);
  check("on a phone the menu shows no key hints", !m.includes("Tap to choose") && !m.includes("Enter select"), m);
  await shot("phone-menu.png");
  const row = async (text) => JSON.parse(await ev(`(() => { const e = [...document.querySelectorAll("#menu .row")].find((r) => r.innerText.includes(${JSON.stringify(text)})); if (!e) return "null"; const r = e.getBoundingClientRect(); return JSON.stringify({ x: r.x + r.width / 2, y: r.y + r.height / 2 }); })()`));
  const tap = async (p) => { await touch("touchStart", [{ id: 4, x: Math.round(p.x), y: Math.round(p.y) }]); await touch("touchEnd", []); await wait(150); };
  await tap(await row("Settings"));
  m = await menuText();
  check("tapping Settings opens it, with a Back row", m.includes("SETTINGS") && m.includes("Back"), m);
  await tap(await row("Back"));
  m = await menuText();
  check("tapping Back returns to the game menu", m.includes("GAME MENU"), m);
  // the phone's own Back button: a touch arms the history entry, then Back acts as Esc
  await tap(await row("Settings"));
  await ev(`history.back(); 0`); await wait(300);
  m = await menuText();
  check("the phone's Back button steps back in the menu", m.includes("GAME MENU"), m);
  await tap(await row("Resume"));
  check("Resume closes the menu", (await menuText()) === "(hidden)");
  await touch("touchStart", [{ id: 5, ...at(pad, 0.5) }]); await touch("touchEnd", []); await wait(100); // a touch re-arms the Back button
  await ev(`history.back(); 0`); await wait(300);
  m = await menuText();
  check("in a game, the phone's Back button opens the game menu", m.includes("GAME MENU"), m);
  await tap(await row("Leave game"));
  m = await menuText();
  check("Leave game asks first, with a Back row and Yes / No", m.includes("LEAVE THE GAME?") && m.includes("Yes, leave") && m.includes("No, keep playing") && m.includes("Back"), m);
  await tap(await row("No, keep playing"));
  check("No, keep playing closes the menu and the game goes on", (await menuText()) === "(hidden)" && (await ev(`window.__game.world().tick`)) > 0);
  await touch("touchStart", [{ id: 5, ...at(pad, 0.5) }]); await touch("touchEnd", []); await wait(100);
  await ev(`history.back(); 0`); await wait(300);
  await tap(await row("Resume"));
  check("the page did not leave the game", (await ev(`location.search`)).includes("touch=1"));
  const scroll = await ev(`window.scrollY + window.scrollX`);
  check("the page never scrolls", scroll === 0, String(scroll));
} finally {
  console.log(`\n${pass} passed, ${fail} failed`);
  await send("Browser.close").catch(() => {});
  edge.kill();
  process.exit(fail ? 1 : 0);
}
