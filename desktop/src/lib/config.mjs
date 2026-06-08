// Deployment config for the desktop app. Lets a deployer set the Cloudflare AI
// Worker URL without rebuilding — via a config.json (bundled in resources or
// dropped in userData) or the MIKE_CF_AIG_BASE_URL env var. config.json wins,
// then env.

import fs from "node:fs";

function normalize(cfg, env) {
  return {
    cfAigBaseUrl: cfg.cfAigBaseUrl || env.MIKE_CF_AIG_BASE_URL || undefined,
  };
}

export function loadDesktopConfig({ searchPaths = [], env = process.env } = {}) {
  for (const p of searchPaths) {
    try {
      const cfg = JSON.parse(fs.readFileSync(p, "utf8"));
      if (cfg && typeof cfg === "object") return normalize(cfg, env);
    } catch {
      // not present / unreadable — try the next path
    }
  }
  return normalize({}, env);
}
