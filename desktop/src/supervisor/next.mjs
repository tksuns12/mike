// Next.js sidecar (`next start`). The frontend is built ahead of time with the
// LOCAL_MODE NEXT_PUBLIC_* values baked in (fixed loopback ports); here we just
// serve it. In Electron this runs under Electron's Node (ELECTRON_RUN_AS_NODE).

import path from "node:path";
import { spawn } from "node:child_process";
import { LOOPBACK } from "../lib/constants.mjs";

export function startNext({ dir, port, env = {}, node = process.execPath, electron = false, log = () => {} }) {
  const nextBin = path.join(dir, "node_modules", "next", "dist", "bin", "next");
  const child = spawn(node, [nextBin, "start", "-p", String(port), "-H", LOOPBACK], {
    cwd: dir,
    env: { ...process.env, ...(electron ? { ELECTRON_RUN_AS_NODE: "1" } : {}), ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (d) => log(`[next] ${String(d).trimEnd()}`));
  child.stderr.on("data", (d) => log(`[next] ${String(d).trimEnd()}`));
  return child;
}

export async function waitNextHealthy({ host = LOOPBACK, port, timeoutMs = 60000 }) {
  const start = Date.now();
  for (;;) {
    try {
      const res = await fetch(`http://${host}:${port}/`);
      if (res.status < 500) return;
    } catch {
      // not up yet
    }
    if (Date.now() - start > timeoutMs) throw new Error("Next.js did not become healthy");
    await new Promise((r) => setTimeout(r, 400));
  }
}
