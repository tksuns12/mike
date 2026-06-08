// Unit checks for the logger + deployment-config loader (headless).
//   node desktop/scripts/validate-logger-config.mjs

import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { createLogger } from "../src/lib/logger.mjs";
import { loadDesktopConfig } from "../src/lib/config.mjs";

const log = (...a) => console.log("[logger-config-test]", ...a);
function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERT FAILED: ${msg}`);
  log(`ok: ${msg}`);
}

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mike-lc-"));
  try {
    // logger writes both levels to the file
    const logsDir = path.join(dir, "logs");
    const logger = createLogger(logsDir, { console: false });
    logger.log("hello world");
    logger.error("boom");
    await logger.close();
    const content = fs.readFileSync(logger.file, "utf8");
    assert(content.includes("[info] hello world"), "logger writes info lines");
    assert(content.includes("[error] boom"), "logger writes error lines");

    // config: file value wins
    const cfgPath = path.join(dir, "config.json");
    fs.writeFileSync(cfgPath, JSON.stringify({ cfAigBaseUrl: "https://from-file/" }));
    assert(loadDesktopConfig({ searchPaths: [cfgPath], env: {} }).cfAigBaseUrl === "https://from-file/", "config.json value used");

    // env fallback when no file
    const c2 = loadDesktopConfig({ searchPaths: [path.join(dir, "missing.json")], env: { MIKE_CF_AIG_BASE_URL: "https://from-env/" } });
    assert(c2.cfAigBaseUrl === "https://from-env/", "env fallback used when no config.json");

    // nothing configured
    assert(loadDesktopConfig({ searchPaths: [], env: {} }).cfAigBaseUrl === undefined, "undefined when nothing configured");

    log("");
    log("RESULT: PASS — logger + config loader work");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

main().then(() => process.exit(0)).catch((e) => { console.error("[logger-config-test] FAILED:", e.message); process.exit(1); });
