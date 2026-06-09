// Electron main process: provision secrets (DPAPI), bring up the local stack,
// then load the Next.js UI. Requires Electron + a display, so it is not run by
// the headless Linux harnesses — those exercise the same supervisor directly.

import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, Menu, dialog, shell, safeStorage } from "electron";
import { mikePaths } from "../src/lib/paths.mjs";
import { safeStorageSecretStore, loadOrCreateSecrets } from "../src/lib/secretStore.mjs";
import { startStack } from "../src/supervisor/index.mjs";
import { createLogger } from "../src/lib/logger.mjs";
import { loadDesktopConfig } from "../src/lib/config.mjs";
import { FIXED_API_PORT, FIXED_REST_PROXY_PORT } from "../src/lib/constants.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const exe = (n) => (process.platform === "win32" ? `${n}.exe` : n);

// Bundled binaries live under process.resourcesPath when packaged; in dev we
// fall back to the system Postgres + the downloaded .devbin sidecars + repo src.
// MIKE_DEV=1 forces dev paths even under a distro `electron` that reports
// app.isPackaged=true (e.g. running `electron .` from system Electron).
const PACKAGED = () => app.isPackaged && process.env.MIKE_DEV !== "1";

function resolveResources() {
  if (PACKAGED()) {
    const res = process.resourcesPath;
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

function configSearchPaths() {
  const base = PACKAGED() ? process.resourcesPath : path.join(__dirname, "..");
  return [path.join(base, "config.json"), path.join(app.getPath("userData"), "config.json")];
}

const SPLASH = `<!doctype html><meta charset=utf8><body style="font-family:system-ui;display:flex;height:100vh;margin:0;align-items:center;justify-content:center;flex-direction:column;background:#fff;color:#111"><div style="font-size:20px;font-weight:600">Starting Mike…</div><div style="margin-top:8px;color:#888;font-size:13px">First launch initializes the local database; this can take a minute. AI features require the corporate network.</div></body>`;

let stack = null;
let win = null;
let log = null;
let paths = null;
let quitting = false;

function buildMenu() {
  const template = [
    {
      label: "Mike",
      submenu: [
        { label: "About Mike", click: showAbout },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    {
      label: "View",
      submenu: [
        { label: "Open Data Folder", click: () => paths && shell.openPath(paths.base) },
        { label: "Open Logs Folder", click: () => paths && shell.openPath(paths.logsDir) },
        { type: "separator" },
        { role: "reload" },
        { role: "toggleDevTools" },
      ],
    },
    { role: "editMenu" },
    { role: "windowMenu" },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function showAbout() {
  dialog.showMessageBox(win ?? undefined, {
    type: "info",
    title: "About Mike",
    message: `Mike ${app.getVersion()}`,
    detail: "Local desktop build — your data and documents stay on this PC.\nAI features route through the corporate AI gateway and require the corporate network.",
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, show: false, title: "Mike", backgroundColor: "#ffffff",
    webPreferences: { contextIsolation: true, sandbox: true },
  });
  win.once("ready-to-show", () => win.show());
}

function onSidecarCrash({ name, code, signal }) {
  log?.error(`sidecar ${name} crashed (code=${code} signal=${signal ?? "none"}); shutting down`);
  if (quitting) return;
  dialog.showErrorBox(
    "Mike — a background service stopped",
    `The ${name} service exited unexpectedly. Mike will now close.\n\nLogs: ${paths?.logsDir ?? "(unknown)"}`,
  );
  app.quit();
}

async function boot() {
  paths = mikePaths(app.getPath("userData"));
  log = createLogger(paths.logsDir);
  log.log(`Mike ${app.getVersion()} starting; data=${paths.base}`);
  buildMenu();
  createWindow();
  await win.loadURL("data:text/html," + encodeURIComponent(SPLASH));

  const secrets = loadOrCreateSecrets(safeStorageSecretStore(paths.secretsFile, safeStorage));
  const config = loadDesktopConfig({ searchPaths: configSearchPaths() });
  if (!config.cfAigBaseUrl) {
    log.log("WARN: no AI Worker URL configured (config.json cfAigBaseUrl / MIKE_CF_AIG_BASE_URL); AI features disabled");
  }

  stack = await startStack({
    paths,
    secrets,
    ...resolveResources(),
    apiPort: FIXED_API_PORT,
    restProxyPort: FIXED_REST_PROXY_PORT,
    electron: true,
    cfAigBaseUrl: config.cfAigBaseUrl,
    onCrash: onSidecarCrash,
    log: (m) => log.log(m),
  });

  await win.loadURL(stack.urls.frontend);
  log.log("UI loaded");
}

function fail(err) {
  log?.error(`failed to start: ${err?.stack || err}`);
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
    log?.log("shutting down…");
    try { await stack.stop(); } finally { stack = null; await log?.close(); app.quit(); }
  });
}
