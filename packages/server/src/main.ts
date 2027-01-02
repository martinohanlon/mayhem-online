import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import type { Connection } from "@mayhem/shared";
import { loadEnvFile, readConfig } from "./config";
import { worldFactory } from "./assets";
import { Lobby } from "./lobby";

// Run: pnpm dev:server
// Settings come from the environment, or from a .env file in the repository root (copy .env.example): every one has a default, so
// a .env is only needed to change a value. See config.ts for the list.
const here = dirname(fileURLToPath(import.meta.url));
loadEnvFile(join(here, "../../../.env")); // variables already set (Docker, compose, the shell) win over the file
let cfg: ReturnType<typeof readConfig>;
try { cfg = readConfig(process.env, here); } catch (e) { console.error(`Bad setting: ${(e as Error).message}`); process.exit(1); }
const { port, host, assets, staticDir } = cfg;

// ARENA_LEVEL=0 turns the always-on arena off
const lobby = new Lobby({
  makeWorld: worldFactory(assets), maxRooms: cfg.maxRooms, botSkill: cfg.arenaSkill,
  arena: cfg.arenaLevel > 0 ? { level: cfg.arenaLevel, minutes: cfg.arenaMinutes, seats: cfg.arenaSeats } : null,
  rematchAfterTicks: cfg.rematchDelaySeconds * 40,
  idleKickTicks: { arena: cfg.idleKickArenaSeconds * 40, hosted: cfg.idleKickHostedSeconds * 40 },
});

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png",
  ".wav": "audio/wav", ".ogg": "audio/ogg", ".bin": "application/octet-stream", ".svg": "image/svg+xml", ".ico": "image/x-icon",
};

// the same port serves the built client (if present) and the game sockets, so one container hosts everything
const http = createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  if (url.pathname === "/health") { res.writeHead(200, { "content-type": "text/plain" }); res.end(`ok rooms=${lobby.rooms.size}\n`); return; }
  if (!existsSync(staticDir)) { res.writeHead(404, { "content-type": "text/plain" }); res.end("Mayhem game server. Client not built here: run the Vite dev server.\n"); return; }
  let file = normalize(join(staticDir, decodeURIComponent(url.pathname)));
  if (file !== staticDir && !file.startsWith(staticDir + sep)) { res.writeHead(403); res.end(); return; }
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
  if (!existsSync(file)) { res.writeHead(404, { "content-type": "text/plain" }); res.end("not found\n"); return; }
  res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream", "cache-control": "no-cache" });
  res.end(readFileSync(file));
});

const wss = new WebSocketServer({ server: http, perMessageDeflate: false, maxPayload: 4096 });
wss.on("connection", (ws) => {
  ws.binaryType = "nodebuffer";
  const conn: Connection = {
    send: (d) => { if (ws.readyState === ws.OPEN) ws.send(d); },
    close: () => ws.close(),
    onMessage: null, onClose: null,
  };
  ws.on("message", (data, isBinary) => {
    if (isBinary) { const b = data as Buffer; conn.onMessage?.(new Uint8Array(b.buffer, b.byteOffset, b.byteLength)); }
    else conn.onMessage?.(data.toString());
  });
  // keepalive: a client that stops answering pings (closed laptop, dead network) is dropped so its seat frees up
  let alive = true;
  ws.on("pong", () => { alive = true; });
  const beat = setInterval(() => { if (!alive) { ws.terminate(); return; } alive = false; ws.ping(); }, cfg.heartbeatMs);
  ws.on("close", () => { clearInterval(beat); conn.onClose?.(); });
  ws.on("error", () => ws.close());
  lobby.connect(conn);
});

// 40 Hz loop that keeps real time: catches up after a late timer, never runs away
const TICK_MS = 25;
let next = performance.now();
setInterval(() => {
  const now = performance.now();
  let n = 0;
  while (next <= now && n < 5) { lobby.tick(); next += TICK_MS; n++; }
  if (next <= now) next = now + TICK_MS;
}, 5);

http.listen(port, host, () => console.log(`Mayhem server on ${host}:${port} (ws and http), assets ${assets}, client ${existsSync(staticDir) ? staticDir : "not built"}`));
