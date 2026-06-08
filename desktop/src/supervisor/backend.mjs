// Express backend sidecar. In Electron this is forked with Electron's own Node
// (node = process.execPath + ELECTRON_RUN_AS_NODE=1), so no separate node.exe
// is bundled. The dev harness forks it with the system node.

import { spawn } from "node:child_process";
import { LOOPBACK } from "../lib/constants.mjs";

export function startBackend({ entry, env, node = process.execPath, electron = false, log = () => {} }) {
  const child = spawn(node, [entry], {
    env: { ...process.env, ...(electron ? { ELECTRON_RUN_AS_NODE: "1" } : {}), ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (d) => log(`[backend] ${String(d).trimEnd()}`));
  child.stderr.on("data", (d) => log(`[backend] ${String(d).trimEnd()}`));
  return child;
}

export async function waitBackendHealthy({ host = LOOPBACK, port, timeoutMs = 30000 }) {
  const start = Date.now();
  for (;;) {
    try {
      const res = await fetch(`http://${host}:${port}/health`);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    if (Date.now() - start > timeoutMs) throw new Error("Backend did not become healthy");
    await new Promise((r) => setTimeout(r, 300));
  }
}
