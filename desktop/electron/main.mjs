// Electron main process: provision secrets (DPAPI), bring up the local stack,
// then load the Next.js UI. Requires Electron + a display, so it is not run by
// the headless Linux harnesses — those exercise the same supervisor directly.

import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, safeStorage, dialog } from "electron";
import { mikePaths } from "../src/lib/paths.mjs";
import { safeStorageSecretStore, loadOrCreateSecrets } from "../src/lib/secretStore.mjs";
import { startStack } from "../src/supervisor/index.mjs";
import { FIXED_API_PORT, FIXED_REST_PROXY_PORT } from "../src/lib/constants.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const exe = (n) => (process.platform === "win32" ? `${n}.exe` : n);

// Bundled binaries live under process.resourcesPath when packaged; in dev we
// fall back to the system Postgres + the downloaded .devbin sidecars + repo src.
function resolveResources() {
  if (app.isPackaged) {
    const res = process.resourcesPath; // <install>/resources
    return {
      pgBin: path.join(res, "bin", "pgsql", "bin"),
      postgrestBin: path.join(res, "bin", exe("postgrest")),
      minioBin: path.join(res, "bin", exe("minio")),
      backendEntry: path.join(res, "payload", "backend", "dist", "index.js"),
      nextDir: path.join(res, "payload", "frontend"),
      schemaSqlPath: path.join(res, "payload", "backend", "schema.sql"),
      libreOfficeDir: path.join(res, "bin", "libreoffice", "program"),
    };
  }
  const repo = path.join(__dirname, "..", "..");
  return {
    pgBin: process.env.PG_BIN || "/usr/bin",
    postgrestBin: process.env.POSTGREST_BIN || path.join(__dirname, "..", ".devbin", exe("postgrest")),
    minioBin: process.env.MINIO_BIN || path.join(__dirname, "..", ".devbin", exe("minio")),
    backendEntry: path.join(repo, "backend", "dist", "index.js"),
    nextDir: path.join(repo, "frontend"),
    schemaSqlPath: path.join(repo, "backend", "schema.sql"),
    libreOfficeDir: process.env.MIKE_LIBREOFFICE_DIR, // dev: undefined → system soffice on PATH
  };
}

const SPLASH = `<!doctype html><meta charset=utf8><body style="font-family:system-ui;display:flex;height:100vh;margin:0;align-items:center;justify-content:center;flex-direction:column;background:#fff;color:#111"><div style="font-size:20px;font-weight:600">Starting Mike…</div><div style="margin-top:8px;color:#888;font-size:13px">First launch initializes the local database; this can take a minute. AI features require the corporate network.</div></body>`;

let stack = null;
let win = null;
let quitting = false;

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, show: false, title: "Mike", backgroundColor: "#ffffff",
    webPreferences: { contextIsolation: true, sandbox: true },
  });
  win.once("ready-to-show", () => win.show());
}

async function boot() {
  createWindow();
  await win.loadURL("data:text/html," + encodeURIComponent(SPLASH));

  const paths = mikePaths(app.getPath("userData"));
  const secrets = loadOrCreateSecrets(safeStorageSecretStore(paths.secretsFile, safeStorage));

  stack = await startStack({
    paths,
    secrets,
    ...resolveResources(),
    apiPort: FIXED_API_PORT,
    restProxyPort: FIXED_REST_PROXY_PORT,
    electron: true,
    cfAigBaseUrl: process.env.MIKE_CF_AIG_BASE_URL, // Worker URL, set by installer/config
    log: (m) => console.log(`[supervisor] ${m}`),
  });

  await win.loadURL(stack.urls.frontend);
}

function fail(err) {
  console.error("Mike failed to start:", err);
  try { dialog.showErrorBox("Mike failed to start", String(err?.stack || err)); } catch {}
  app.quit();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });
  app.whenReady().then(boot).catch(fail);
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", async (e) => {
    if (quitting || !stack) return;
    e.preventDefault();
    quitting = true;
    try { await stack.stop(); } finally { stack = null; app.quit(); }
  });
}
