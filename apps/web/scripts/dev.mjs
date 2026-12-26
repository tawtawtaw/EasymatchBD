import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.join(__dirname, "..");
const nextDevDir = path.join(webRoot, ".next", "dev");
const repairPage = path.join(
  webRoot,
  "src",
  "app",
  "[locale]",
  "admin",
  "home",
  "page.tsx",
);
const nestedProbeUrl = "http://127.0.0.1:4100/en/admin/home";
const readyProbeUrl = "http://127.0.0.1:4100/en";

/**
 * Turbopack on Windows intermittently drops nested App Router routes
 * (e.g. /admin/home) from app-paths-manifest. A fresh `.next/dev` each start
 * avoids carrying that corruption across sessions. A file event under `app/`
 * rebuilds the route tree when the same drop happens mid-session.
 * See: https://github.com/vercel/next.js/issues/96470
 */
function resetStaleDevCache() {
  if (!fs.existsSync(nextDevDir)) return;
  fs.rmSync(nextDevDir, { recursive: true, force: true });
  console.log("[web] Cleared stale .next/dev route cache");
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchStatus(url, timeoutMs) {
  try {
    const response = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
    return response.status;
  } catch {
    return null;
  }
}

function touchRepairPage() {
  const now = new Date();
  fs.utimesSync(repairPage, now, now);
}

async function waitForDevServer() {
  for (let attempt = 0; attempt < 180; attempt += 1) {
    const status = await fetchStatus(readyProbeUrl, 5000);
    if (status != null) return true;
    await sleep(1000);
  }
  return false;
}

async function nestedRoutesMissing() {
  const status = await fetchStatus(nestedProbeUrl, 45000);
  return status === 404;
}

async function repairNestedRoutes(reason) {
  if (!(await nestedRoutesMissing())) return false;
  touchRepairPage();
  await sleep(2000);
  if (await nestedRoutesMissing()) {
    console.warn(`[web] Nested routes still 404 after ${reason}`);
    return false;
  }
  console.log(`[web] Restored nested routes after ${reason}`);
  return true;
}

async function watchNestedRoutes(child) {
  const ready = await waitForDevServer();
  if (!ready || child.exitCode != null) return;

  // A touch shortly after Ready can be swallowed; later checks repair the tree.
  for (const delayMs of [8000, 20000, 45000]) {
    await sleep(delayMs);
    if (child.exitCode != null) return;
    await repairNestedRoutes("dev-server route check");
  }

  while (child.exitCode == null) {
    await sleep(15000);
    if (child.exitCode != null) return;
    await repairNestedRoutes("nested route 404");
  }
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
void watchNestedRoutes(child);
child.on("exit", (code) => process.exit(code ?? 0));
