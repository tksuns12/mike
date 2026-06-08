// Shared data-tier bring-up for the dev harnesses (Linux).
// Starts vanilla Postgres -> provision -> PostgREST -> rest-proxy and returns
// the live ports + per-run secrets + a stop() that tears everything down.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

import { generateSecrets } from "../src/lib/secrets.mjs";
import { getFreePorts } from "../src/lib/ports.mjs";
import { run, waitFor, exe } from "../src/lib/proc.mjs";
import { initCluster, applySchema } from "../src/provision/provision.mjs";
import { writePostgrestConfig, startPostgrest, waitPostgrestHealthy } from "../src/supervisor/postgrest.mjs";
import { createRestProxy } from "../src/gateway/restProxy.mjs";
import { LOOPBACK } from "../src/lib/constants.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");

export async function bringUpStack({
  pgBin = process.env.PG_BIN || "/usr/bin",
  postgrestBin = process.env.POSTGREST_BIN || path.join(ROOT, "desktop/.devbin/postgrest"),
  schemaSql = path.join(ROOT, "backend/schema.sql"),
  log = () => {},
} = {}) {
  const runDir = fs.mkdtempSync(path.join(os.tmpdir(), "mike-stack-"));
  const dataDir = path.join(runDir, "pgdata");
  const secrets = generateSecrets();
  const [pgPort, pgrstPort, proxyPort] = await getFreePorts(3);
  const stoppers = [];
  const stop = async () => {
    for (const fn of stoppers.reverse()) { try { await fn(); } catch {} }
    await new Promise((r) => setTimeout(r, 800));
    fs.rmSync(runDir, { recursive: true, force: true });
  };

  try {
    log(`ports: pg=${pgPort} postgrest=${pgrstPort} proxy=${proxyPort}`);
    await initCluster({ pgBin, dataDir, log });
    const pg = spawn(exe(pgBin, "postgres"), ["-D", dataDir, "-h", LOOPBACK, "-p", String(pgPort), "-k", dataDir], {
      stdio: ["ignore", "ignore", "pipe"],
    });
    stoppers.push(() => pg.kill("SIGINT"));
    await waitFor(
      async () => { await run(exe(pgBin, "psql"), ["-h", LOOPBACK, "-p", String(pgPort), "-U", "postgres", "-d", "postgres", "-tAc", "select 1"]); return true; },
      { label: "postgres ready" },
    );

    await applySchema({ pgBin, port: pgPort, schemaSqlPath: schemaSql, secrets, log });

    const confPath = path.join(runDir, "postgrest.conf");
    writePostgrestConfig({ confPath, dbPort: pgPort, jwtSecret: secrets.jwtSecret, serverPort: pgrstPort });
    const pgrst = startPostgrest({ bin: postgrestBin, confPath, log });
    stoppers.push(() => pgrst.kill("SIGINT"));
    await waitPostgrestHealthy({ port: pgrstPort });

    const proxy = await createRestProxy({ postgrestPort: pgrstPort, listenPort: proxyPort, log });
    stoppers.push(() => proxy.close());

    return { secrets, pgPort, pgrstPort, proxyPort, runDir, stop };
  } catch (err) {
    await stop();
    throw err;
  }
}
