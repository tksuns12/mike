// Bring up the FULL local stack on fixed ports and keep it running, so an
// external (headless) browser can drive the real UI end-to-end.
//   frontend → http://127.0.0.1:47820   (matches the LOCAL_MODE build's baked
//   API 47821 / supabase 47822). Ctrl-C / SIGTERM tears everything down.
//
//   node desktop/scripts/serve-stack.mjs

import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { mikePaths } from "../src/lib/paths.mjs";
import { generateSecrets } from "../src/lib/secrets.mjs";
import { startStack } from "../src/supervisor/index.mjs";
import { FIXED_API_PORT, FIXED_REST_PROXY_PORT } from "../src/lib/constants.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
const exe = (n) => (process.platform === "win32" ? `${n}.exe` : n);
const NEXT_PORT = Number(process.env.MIKE_NEXT_PORT || 47820);

async function main() {
  const base = process.env.MIKE_DATA_DIR || fs.mkdtempSync(path.join(os.tmpdir(), "mike-serve-"));
  const paths = mikePaths(base);
  const secrets = generateSecrets();

  const stack = await startStack({
    paths,
    secrets,
    pgBin: process.env.PG_BIN || "/usr/bin",
    postgrestBin: process.env.POSTGREST_BIN || path.join(ROOT, "desktop/.devbin", exe("postgrest")),
    minioBin: process.env.MINIO_BIN || path.join(ROOT, "desktop/.devbin", exe("minio")),
    schemaSqlPath: path.join(ROOT, "backend/schema.sql"),
    backendEntry: path.join(ROOT, "backend/dist/index.js"),
    nextDir: path.join(ROOT, "frontend"),
    apiPort: FIXED_API_PORT,
    restProxyPort: FIXED_REST_PROXY_PORT,
    nextPort: NEXT_PORT,
    startBackendSvc: true,
    startNextSvc: true,
    log: (m) => console.log("[serve]", m),
  });

  console.log(`READY frontend=${stack.urls.frontend} api=${stack.urls.api} data=${base}`);

  const shutdown = async () => {
    console.log("[serve] shutting down…");
    try { await stack.stop(); } catch {}
    if (!process.env.MIKE_DATA_DIR) fs.rmSync(base, { recursive: true, force: true });
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  setInterval(() => {}, 1 << 30); // keep alive
}

main().catch((e) => { console.error("[serve] FAILED:", e.message); process.exit(1); });
