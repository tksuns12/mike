// Phase 1/4 validation (Linux dev harness): bring up the FULL local stack via
// the real supervisor (Postgres + PostgREST + rest-proxy + MinIO + backend) and
// prove (a) orchestration + unauthenticated CRUD and (b) the MinIO storage path
// by exercising the backend's real storage.ts module against live MinIO.
//
//   node desktop/scripts/validate-supervisor.mjs

import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import { mikePaths } from "../src/lib/paths.mjs";
import { generateSecrets } from "../src/lib/secrets.mjs";
import { startStack } from "../src/supervisor/index.mjs";
import { LOCAL_USER_ID, LOOPBACK } from "../src/lib/constants.mjs";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
const exe = (n) => (process.platform === "win32" ? `${n}.exe` : n);

const log = (...a) => console.log("[supervisor-test]", ...a);
function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERT FAILED: ${msg}`);
  log(`ok: ${msg}`);
}

async function main() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "mike-sup-"));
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
    startNextSvc: false, // frontend isn't built for local mode in this harness
    log,
  });

  try {
    // (a) Orchestration + unauthenticated CRUD through the supervised backend.
    const api = stack.urls.api;
    const list0 = await fetch(`${api}/projects`).then((r) => r.json());
    assert(Array.isArray(list0) && list0.length === 0, "supervised backend: GET /projects empty");
    const created = await fetch(`${api}/projects`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Supervisor project" }),
    }).then((r) => r.json());
    assert(created?.user_id === LOCAL_USER_ID, "supervised backend: created project tagged LOCAL_USER_ID");

    // (b) MinIO storage via the backend's real storage.ts (no PDF parsing).
    process.env.R2_ENDPOINT_URL = `http://${LOOPBACK}:${stack.ports.minioApiPort}`;
    process.env.R2_ACCESS_KEY_ID = secrets.minioRootUser;
    process.env.R2_SECRET_ACCESS_KEY = secrets.minioRootPassword;
    process.env.R2_BUCKET_NAME = "mike";
    const storage = require(path.join(ROOT, "backend/dist/lib/storage.js"));
    assert(storage.storageEnabled === true, "storage.ts sees MinIO config as enabled");

    const payload = Buffer.from("hello mike storage round-trip");
    const key = "documents/00000000-0000-4000-8000-000000000001/test/source.pdf";
    await storage.uploadFile(
      key,
      payload.buffer.slice(payload.byteOffset, payload.byteOffset + payload.byteLength),
      "application/pdf",
    );
    log("ok: uploadFile() to MinIO succeeded");

    const url = await storage.getSignedUrl(key, 300, "result.pdf");
    assert(typeof url === "string" && url.includes(`${LOOPBACK}:${stack.ports.minioApiPort}`), "presigned URL points at local MinIO");
    const fetched = await fetch(url);
    assert(fetched.ok, `presigned GET returns 200 (got ${fetched.status})`);
    const body = Buffer.from(await fetched.arrayBuffer());
    assert(body.equals(payload), "downloaded bytes match what was uploaded");

    await storage.deleteFile(key);
    log("");
    log("RESULT: PASS — supervisor brings up the full stack; CRUD + MinIO storage round-trip work");
  } finally {
    await stack.stop();
    fs.rmSync(base, { recursive: true, force: true });
  }
}

main().then(() => process.exit(0)).catch((err) => { console.error("[supervisor-test] FAILED:", err.message); process.exit(1); });
