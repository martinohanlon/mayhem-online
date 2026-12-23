import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { defineConfig } from "vite";

// The build id shown on the main menu: package version, git commit and build date. Docker builds have no .git, so they pass GIT_SHA.
const version = (JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string }).version;
let sha = process.env.GIT_SHA?.trim() ?? "";
if (!sha) { try { sha = execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { sha = "unknown"; } }
const build = `${version} (${sha}, ${new Date().toISOString().slice(0, 10)})`;

export default defineConfig({ define: { __BUILD__: JSON.stringify(build) } });
