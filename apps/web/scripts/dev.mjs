import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.join(__dirname, "..");
const nextDevDir = path.join(webRoot, ".next", "dev");

/**
 * Turbopack on Windows intermittently drops nested App Router routes
 * (e.g. /admin/home) from app-paths-manifest. A fresh `.next/dev` each start
 * avoids carrying that corruption across sessions.
 * See: https://github.com/vercel/next.js/issues/96470
 */
function resetStaleDevCache() {
  if (!fs.existsSync(nextDevDir)) return;
  fs.rmSync(nextDevDir, { recursive: true, force: true });
  console.log("[web] Cleared stale .next/dev route cache");
}

const env = { ...process.env };
if (!env.NODE_OPTIONS?.includes("max-old-space-size")) {
  env.NODE_OPTIONS = [env.NODE_OPTIONS, "--max-old-space-size=4096"]
    .filter(Boolean)
    .join(" ");
}

resetStaleDevCache();

const nextBin = createRequire(import.meta.url).resolve("next/dist/bin/next");
const child = spawn(
  process.execPath,
  [nextBin, "dev", "-p", "4100", "-H", "0.0.0.0"],
  { stdio: "inherit", env, cwd: webRoot },
);
child.on("exit", (code) => process.exit(code ?? 0));
