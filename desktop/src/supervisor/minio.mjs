// MinIO sidecar: local S3-compatible storage so the backend's storage.ts stays
// unchanged (it just talks S3 at R2_ENDPOINT_URL). In MinIO's single-drive FS
// backend a top-level directory IS a bucket, so bucket init is just a mkdir —
// no `mc` client binary needed.

import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { LOOPBACK, STORAGE_BUCKET } from "../lib/constants.mjs";

export function ensureBucket(minioData, bucket = STORAGE_BUCKET) {
  fs.mkdirSync(path.join(minioData, bucket), { recursive: true });
}

export function startMinio({ bin, dataDir, apiPort, consolePort, rootUser, rootPassword, log = () => {} }) {
  const child = spawn(
    bin,
    ["server", dataDir, "--address", `${LOOPBACK}:${apiPort}`, "--console-address", `${LOOPBACK}:${consolePort}`],
    {
      env: { ...process.env, MINIO_ROOT_USER: rootUser, MINIO_ROOT_PASSWORD: rootPassword },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  child.stdout.on("data", (d) => log(`[minio] ${String(d).trimEnd()}`));
  child.stderr.on("data", (d) => log(`[minio] ${String(d).trimEnd()}`));
  return child;
}

export async function waitMinioHealthy({ host = LOOPBACK, port, timeoutMs = 30000 }) {
  const start = Date.now();
  for (;;) {
    try {
      const res = await fetch(`http://${host}:${port}/minio/health/ready`);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    if (Date.now() - start > timeoutMs) throw new Error("MinIO did not become healthy");
    await new Promise((r) => setTimeout(r, 300));
  }
}
