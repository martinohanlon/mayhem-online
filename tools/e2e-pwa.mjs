import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

// PWA end-to-end test (4.4): the built game registers its service worker, caches itself and opens with no network.
//   pnpm build && pnpm --filter @mayhem/client exec vite preview --port 5198 &      (E2E_PWA_PORT; serves packages/client/dist)
//   node tools/e2e-pwa.mjs                                                           (env: EDGE=<path to msedge.exe or chrome>)
// A service worker only runs on a built page (not under `vite dev`), and only on localhost or https.
try { process.loadEnvFile(new URL("../.env", import.meta.url)); } catch { /* no .env: the defaults apply */ }
const PORT = process.env.E2E_PWA_PORT ?? "5198", DEBUG_PORT = Number(process.env.E2E_DEBUG_PORT ?? 9334);
const EDGE = process.env.EDGE ?? "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { (ok ? pass++ : fail++); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : "   " + extra}`); };

const edge = spawn(EDGE, ["--headless=new", `--remote-debugging-port=${DEBUG_PORT}`, `--user-data-dir=${join(tmpdir(), "mayhem-e2e-pwa-profile")}`, "--no-first-run", "--mute-audio", "--window-size=900,700", "about:blank"], { stdio: "ignore" });
for (let i = 0; i < 40; i++) { try { await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`); break; } catch { await wait(250); } }

try {
  const list = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`)).json();
  const ws = new WebSocket(list.find((x) => x.type === "page").webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  let id = 0; const pending = new Map();
  ws.addEventListener("message", (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } });
  const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => (await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true })).result?.result?.value;
  await send("Page.enable"); await send("Runtime.enable"); await send("Network.enable");
  const url = `http://localhost:${PORT}/`;

  await send("Page.navigate", { url }); await wait(2500);
  check("the page has a web app manifest, a favicon and an Apple touch icon", await ev(`!!document.querySelector('link[rel=manifest]') && !!document.querySelector('link[rel=icon]') && !!document.querySelector('link[rel=apple-touch-icon]')`));
  const man = JSON.parse(await ev(`fetch("manifest.webmanifest").then((r) => r.text())`));
  check("the manifest names the game, and has 192, 512 and maskable icons", man.name === "Mayhem Online" && ["192x192", "512x512"].every((s) => man.icons.some((i) => i.sizes === s)) && man.icons.some((i) => i.purpose === "maskable"), JSON.stringify(man));
  check("the icons are real images", await ev(`Promise.all(${JSON.stringify(man.icons.map((i) => i.src))}.map((s) => fetch(s).then((r) => r.ok && r.headers.get("content-type").startsWith("image/")))).then((a) => a.every(Boolean))`));

  const active = await ev(`navigator.serviceWorker.ready.then((r) => !!r.active)`);
  check("the service worker registers and activates", active === true);
  await wait(2500); // precaching the assets
  const keys = JSON.parse(await ev(`caches.keys().then(async (ks) => JSON.stringify((await Promise.all(ks.map(async (k) => (await (await caches.open(k)).keys()).map((r) => new URL(r.url).pathname)))).flat()))`));
  check("it precaches the page, the code, a level and a sound", keys.some((k) => k === "/index.html" || k === "/") && keys.some((k) => k.endsWith(".js")) && keys.some((k) => k.includes("level1")) && keys.some((k) => k.endsWith(".wav")), String(keys.length));
  check("it does not cache the determinism logs", !keys.some((k) => k.includes("/golden/")));

  // reload so the worker controls the page, then go offline: the game must still open
  await send("Page.navigate", { url }); await wait(2000);
  await send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await send("Page.navigate", { url }); await wait(2500);
  const menu = await ev(`document.getElementById("menu") ? document.getElementById("menu").innerText : ""`);
  check("offline, the game still opens to its main menu", typeof menu === "string" && menu.includes("MAYHEM ONLINE"), String(menu));
  await send("Page.navigate", { url: `http://localhost:${PORT}/?room=ABCD` }); await wait(2000);
  check("offline, an invite link still opens the game (any address loads the cached page)", await ev(`!!document.getElementById("game") && document.title === "Mayhem Online"`));
} catch (e) {
  fail++; console.log("EXCEPTION", e);
}
console.log(`\n${pass} passed, ${fail} failed`);
edge.kill();
process.exit(0);
