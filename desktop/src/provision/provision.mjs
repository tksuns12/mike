// First-run database provisioning for the local stack.
//
// Turns a freshly-initdb'd vanilla Postgres into a Mike-ready database WITHOUT
// GoTrue / the supabase-postgres image:
//   1. initCluster()  — initdb (once) into the data dir.
//   2. applySchema()  — create db, then apply 00-pre-schema.sql -> backend's
//                       schema.sql (unchanged) -> 02-post-schema.sql, seeding
//                       the single local user. Idempotent.
//
// Connections use loopback TCP with trust auth (single-user local machine), so
// no password handling is needed at runtime. Verified against vanilla PG 18.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { run, exe } from "../lib/proc.mjs";
import { DB_NAME, PG_SUPERUSER, LOOPBACK, LOCAL_USER_ID } from "../lib/constants.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_SQL_DIR = path.resolve(__dirname, "../../provision/sql");

export function isClusterInitialized(dataDir) {
  return fs.existsSync(path.join(dataDir, "PG_VERSION"));
}

export async function initCluster({ pgBin, dataDir, superuser = PG_SUPERUSER, log = () => {} }) {
  if (isClusterInitialized(dataDir)) {
    log("cluster already initialized");
    return;
  }
  fs.mkdirSync(dataDir, { recursive: true });
  // Trust auth: the cluster only ever listens on loopback for a single local
  // user, whose data dir is already as exposed as the DB itself.
  await run(exe(pgBin, "initdb"), [
    "-D", dataDir,
    "-U", superuser,
    "-A", "trust",
    "--encoding=UTF8",
  ]);
  log("initdb complete");
}

async function dbExists(psql, base, dbName) {
  const { out } = await run(psql, [
    ...base, "-d", "postgres", "-tAc",
    `select 1 from pg_database where datname = '${dbName}'`,
  ]);
  return out.trim() === "1";
}

async function alreadyProvisioned(psql, base, dbName) {
  try {
    const { out } = await run(psql, [
      ...base, "-d", dbName, "-tAc",
      "select 1 from information_schema.tables where table_schema='public' and table_name='user_profiles'",
    ]);
    return out.trim() === "1";
  } catch {
    return false;
  }
}

export async function applySchema({
  pgBin,
  host = LOOPBACK,
  port,
  superuser = PG_SUPERUSER,
  dbName = DB_NAME,
  schemaSqlPath,
  sqlDir = DEFAULT_SQL_DIR,
  secrets,
  localUserId = LOCAL_USER_ID,
  log = () => {},
}) {
  const psql = exe(pgBin, "psql");
  const base = ["-h", host, "-p", String(port), "-U", superuser, "-v", "ON_ERROR_STOP=1", "-X", "-q"];

  if (!(await dbExists(psql, base, dbName))) {
    await run(psql, [...base, "-d", "postgres", "-c", `create database ${dbName}`]);
    log(`created database ${dbName}`);
  }

  if (await alreadyProvisioned(psql, base, dbName)) {
    log("schema already provisioned; skipping");
    return;
  }

  await run(psql, [
    ...base, "-d", dbName,
    "-v", `authenticator_password=${secrets.postgresPassword}`,
    "-f", path.join(sqlDir, "00-pre-schema.sql"),
  ]);
  await run(psql, [...base, "-d", dbName, "-f", schemaSqlPath]);
  await run(psql, [
    ...base, "-d", dbName,
    "-v", `local_user_id=${localUserId}`,
    "-f", path.join(sqlDir, "02-post-schema.sql"),
  ]);
  log("schema applied + local user seeded");
}
