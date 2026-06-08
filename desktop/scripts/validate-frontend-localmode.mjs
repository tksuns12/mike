// Validate that the LOCAL_MODE frontend build serves via the supervisor's
// next.mjs launcher. (The "boots straight into the workspace with no login"
// behavior is client-side; this confirms the build serves + key routes 200.)
//
// Prereq: frontend built with NEXT_PUBLIC_LOCAL_MODE=1 (see validate notes).
//   node desktop/scripts/validate-frontend-localmode.mjs

import path from "node:path";
import { fileURLToPath } from "node:url";
import { startNext, waitNextHealthy } from "../src/supervisor/next.mjs";
import { getFreePort } from "../src/lib/ports.mjs";
import { LOOPBACK } from "../src/lib/constants.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
const dir = path.join(ROOT, "frontend");

const log = (...a) => console.log("[frontend-test]", ...a);
function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERT FAILED: ${msg}`);
  log(`ok: ${msg}`);
}

async function main() {
  const port = await getFreePort();
  const child = startNext({ dir, port, log: () => {} });
  try {
    await waitNextHealthy({ port });
    log(`next serving on ${LOOPBACK}:${port}`);

    for (const route of ["/", "/login", "/account", "/workflows"]) {
      const res = await fetch(`http://${LOOPBACK}:${port}${route}`);
      assert(res.status === 200, `GET ${route} → 200`);
      const html = await res.text();
      assert(html.includes("<!DOCTYPE html>") || html.includes("__next") || html.includes("/_next/"), `${route} returns a Next document`);
    }

    log("");
    log("RESULT: PASS — LOCAL_MODE frontend build serves via next.mjs launcher");
  } finally {
    child.kill("SIGINT");
  }
}

main().then(() => process.exit(0)).catch((e) => { console.error("[frontend-test] FAILED:", e.message); process.exit(1); });
