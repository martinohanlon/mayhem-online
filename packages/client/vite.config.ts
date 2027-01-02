import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";
import { VitePWA } from "vite-plugin-pwa";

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
  return {
    server: { port: num("CLIENT_PORT", 5173) },
    define: { __BUILD__: JSON.stringify(build), __SERVER_PORT__: num("PORT", 8787) },
    plugins: [
      // The service worker caches the game (page, code, levels, ships, sounds) so it opens fast, installs to the home screen and
      // loads without a connection (the game itself still needs the server). "prompt": a new version waits until the player
      // taps Update in the menu, so an update never reloads the page in the middle of a match. The manifest is public/manifest.webmanifest.
      VitePWA({
        registerType: "prompt",
        injectRegister: false,
        manifest: false,
        strategies: "injectManifest", // our own small worker (src/sw.ts): the generated one writes absolute file paths into its code, which breaks on a folder name with an apostrophe
        srcDir: "src",
        filename: "sw.ts",
        injectManifest: {
          globPatterns: ["**/*.{js,css,html,png,wav,json,bin,ico,webmanifest}"],
          globIgnores: ["golden/**"], // the determinism logs are for /?selftest only
          maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        },
      }),
    ],
  };
});
