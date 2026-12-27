import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";

// The build id shown on the main menu: package version, git commit and build date. Docker builds have no .git, so they pass GIT_SHA.
const version = (JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string }).version;
let sha = process.env.GIT_SHA?.trim() ?? "";
if (!sha) { try { sha = execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { sha = "unknown"; } }
const build = `${version} (${sha}, ${new Date().toISOString().slice(0, 10)})`;

// Settings come from the environment or the .env file in the repository root (see .env.example); each has a default.
// CLIENT_PORT is the dev server's port; PORT is the game server's, which the dev client connects to.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, fileURLToPath(new URL("../..", import.meta.url)), ""); // all names, not just VITE_ ones
  const num = (name: string, def: number) => { const n = Number(env[name]); return env[name]?.trim() && Number.isInteger(n) && n > 0 && n < 65536 ? n : def; };
  return { server: { port: num("CLIENT_PORT", 5173) }, define: { __BUILD__: JSON.stringify(build), __SERVER_PORT__: num("PORT", 8787) } };
});
