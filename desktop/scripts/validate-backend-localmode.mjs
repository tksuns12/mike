// Phase 2 validation (Linux dev harness): boot the REAL Express backend in
// LOCAL_MODE against the local data tier and prove an UNAUTHENTICATED CRUD
// round-trip — no GoTrue, no token from the client.
//
//   node desktop/scripts/validate-backend-localmode.mjs
//
// Requires: backend built (cd backend && npm run build) + PostgREST binary.

import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

import { bringUpStack } from "./_stack.mjs";
import { getFreePort } from "../src/lib/ports.mjs";
import { waitFor } from "../src/lib/proc.mjs";
import { LOOPBACK, LOCAL_USER_ID } from "../src/lib/constants.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
const BACKEND_ENTRY = path.join(ROOT, "backend/dist/index.js");

const log = (...a) => console.log("[backend-local]", ...a);
function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERT FAILED: ${msg}`);
  log(`ok: ${msg}`);
}

async function main() {
  const stack = await bringUpStack({ log });
  let backend;
  try {
    const backendPort = await getFreePort();
    const env = {
      ...process.env,
      PORT: String(backendPort),
      NODE_ENV: "development",
      LOCAL_MODE: "1",
      LOCAL_USER_ID,
      SUPABASE_URL: `http://${LOOPBACK}:${stack.proxyPort}`,
      SUPABASE_SECRET_KEY: stack.secrets.serviceJwt,
      USER_API_KEYS_ENCRYPTION_SECRET: stack.secrets.apiKeysEncryptionSecret,
      DOWNLOAD_SIGNING_SECRET: stack.secrets.downloadSigningSecret,
      FRONTEND_URL: `http://${LOOPBACK}:65000`,
    };
    backend = spawn(process.execPath, [BACKEND_ENTRY], { env, stdio: ["ignore", "pipe", "pipe"] });
    backend.stdout.on("data", (d) => log(`[be] ${String(d).trimEnd()}`));
    backend.stderr.on("data", (d) => log(`[be] ${String(d).trimEnd()}`));

    const api = `http://${LOOPBACK}:${backendPort}`;
    await waitFor(async () => (await fetch(`${api}/health`)).ok, { label: "backend /health" });
    log("backend healthy");

    // No Authorization header anywhere below — LOCAL_MODE must accept it.
    const list0 = await fetch(`${api}/projects`).then((r) => r.json());
    assert(Array.isArray(list0) && list0.length === 0, "GET /projects (no auth) returns empty list");

    const createRes = await fetch(`${api}/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Local mode project" }),
    });
    assert(createRes.ok, `POST /projects (no auth) succeeds (got ${createRes.status})`);
    const created = await createRes.json();
    assert(created?.name === "Local mode project", "created project round-trips its name");
    assert(created?.user_id === LOCAL_USER_ID, "backend tagged the project with LOCAL_USER_ID");

    const list1 = await fetch(`${api}/projects`).then((r) => r.json());
    assert(list1.length === 1, "GET /projects now returns 1 row");

    const profile = await fetch(`${api}/user/profile`).then((r) => r.json());
    assert(typeof profile?.tier === "string", "GET /user/profile returns the seeded local profile");

    log("");
    log("RESULT: PASS — backend runs in LOCAL_MODE with no auth, full CRUD via local PostgREST");
  } finally {
    if (backend) backend.kill("SIGINT");
    await stack.stop();
  }
}

main().then(() => process.exit(0)).catch((err) => { console.error("[backend-local] FAILED:", err.message); process.exit(1); });
