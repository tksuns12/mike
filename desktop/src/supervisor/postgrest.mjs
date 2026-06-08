// PostgREST sidecar: write a config file and launch it as a supervised child.
//
// PostgREST connects as `authenticator` and SET ROLEs to the JWT `role` claim
// per request. The backend's service token carries { role: service_role }, so
// it bypasses the anon/authenticated revokes and gets full table access.

import fs from "node:fs";
import { spawn } from "node:child_process";
import { LOOPBACK, DB_NAME } from "../lib/constants.mjs";

export function writePostgrestConfig({
  confPath,
  dbHost = LOOPBACK,
  dbPort,
  dbName = DB_NAME,
  dbUser = "authenticator",
  jwtSecret,
  serverHost = LOOPBACK,
  serverPort,
}) {
  // Loopback trust auth → no password in the URI.
  const conf = [
    `db-uri = "postgres://${dbUser}@${dbHost}:${dbPort}/${dbName}"`,
    `db-schemas = "public"`,
    `db-anon-role = "anon"`,
    `jwt-secret = "${jwtSecret}"`,
    `server-host = "${serverHost}"`,
    `server-port = ${serverPort}`,
    ``,
  ].join("\n");
  fs.writeFileSync(confPath, conf, { mode: 0o600 });
  return confPath;
}

export function startPostgrest({ bin, confPath, log = () => {} }) {
  const child = spawn(bin, [confPath], { stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.on("data", (d) => log(`[postgrest] ${String(d).trimEnd()}`));
  child.stderr.on("data", (d) => log(`[postgrest] ${String(d).trimEnd()}`));
  return child;
}

/** Poll PostgREST's root endpoint until it answers (it serves OpenAPI at /). */
export async function waitPostgrestHealthy({ host = LOOPBACK, port, timeoutMs = 30000 }) {
  const start = Date.now();
  for (;;) {
    try {
      const res = await fetch(`http://${host}:${port}/`);
      if (res.status < 500) return;
    } catch {
      // not up yet
    }
    if (Date.now() - start > timeoutMs) throw new Error("PostgREST did not become healthy");
    await new Promise((r) => setTimeout(r, 300));
  }
}
