// Small process helpers shared by the provisioner and supervisor.

import { spawn } from "node:child_process";

/** Run a one-shot command to completion, capturing stdout/stderr. */
export function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], ...opts });
    let out = "";
    let err = "";
    child.stdout?.on("data", (d) => (out += d));
    child.stderr?.on("data", (d) => (err += d));
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0
        ? resolve({ out, err })
        : reject(new Error(`${cmd} exited ${code}: ${(err || out).trim()}`)),
    );
  });
}

/** Poll fn() until it resolves truthy or the timeout elapses. */
export async function waitFor(fn, { timeoutMs = 30000, intervalMs = 300, label = "condition" } = {}) {
  const start = Date.now();
  for (;;) {
    try {
      if (await fn()) return;
    } catch {
      // keep polling
    }
    if (Date.now() - start > timeoutMs) {
      throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label}`);
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

/** Platform-aware executable path inside a bin directory. */
export function exe(binDir, name) {
  const file = process.platform === "win32" ? `${name}.exe` : name;
  return binDir ? `${binDir}/${file}` : file;
}
