// Stage the backend + frontend + sidecar binaries into build-resources/ so
// electron-builder can package them as extraResources.
//
//   node scripts/stage-payload.mjs            # copy current builds, install prod deps
//   node scripts/stage-payload.mjs --build    # also build backend + frontend (LOCAL_MODE) first
//   node scripts/stage-payload.mjs --skip-deps# copy only (layout check; no node_modules) — used on Linux/CI dry-run
//
// On the WINDOWS build host: run with --build (no --skip-deps) so prod deps are
// installed with Windows-native binaries. Then `electron-builder --win`.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "../src/lib/proc.mjs";
import { FIXED_API_PORT, FIXED_REST_PROXY_PORT } from "../src/lib/constants.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP = path.resolve(__dirname, "..");
const ROOT = path.resolve(DESKTOP, "..");
const OUT = path.join(DESKTOP, "build-resources");
const PAYLOAD = path.join(OUT, "payload");
const BIN = path.join(OUT, "bin");

const args = new Set(process.argv.slice(2));
const doBuild = args.has("--build");
const skipDeps = args.has("--skip-deps");
const isWin = process.platform === "win32";
const npm = isWin ? "npm.cmd" : "npm";
const log = (...a) => console.log("[stage]", ...a);

const exists = (p) => fs.existsSync(p);
function copy(src, dest) {
  if (!exists(src)) throw new Error(`missing source: ${src}`);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(src, dest, { recursive: true });
}
const copyIfExists = (src, dest) => exists(src) && copy(src, dest);

async function buildAll() {
  log("building backend (tsc)…");
  await run(npm, ["run", "build"], { cwd: path.join(ROOT, "backend") });
  log("building frontend (next build, LOCAL_MODE baked)…");
  const nextBin = path.join(ROOT, "frontend", "node_modules", "next", "dist", "bin", "next");
  await run(process.execPath, [nextBin, "build"], {
    cwd: path.join(ROOT, "frontend"),
    env: {
      ...process.env,
      NEXT_PUBLIC_LOCAL_MODE: "1",
      NEXT_PUBLIC_API_BASE_URL: `http://127.0.0.1:${FIXED_API_PORT}`,
      NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${FIXED_REST_PROXY_PORT}`,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY: "local-anon-unused",
    },
  });
}

function stageBackend() {
  const dst = path.join(PAYLOAD, "backend");
  fs.rmSync(dst, { recursive: true, force: true });
  copy(path.join(ROOT, "backend", "dist"), path.join(dst, "dist"));
  copy(path.join(ROOT, "backend", "schema.sql"), path.join(dst, "schema.sql"));
  copyIfExists(path.join(ROOT, "backend", "migrations"), path.join(dst, "migrations"));
  copy(path.join(ROOT, "backend", "package.json"), path.join(dst, "package.json"));
  copyIfExists(path.join(ROOT, "backend", "package-lock.json"), path.join(dst, "package-lock.json"));
  log("staged payload/backend");
}

function stageFrontend() {
  const dst = path.join(PAYLOAD, "frontend");
  fs.rmSync(dst, { recursive: true, force: true });
  copy(path.join(ROOT, "frontend", ".next"), path.join(dst, ".next"));
  copyIfExists(path.join(ROOT, "frontend", "public"), path.join(dst, "public"));
  copy(path.join(ROOT, "frontend", "next.config.ts"), path.join(dst, "next.config.ts"));
  copyIfExists(path.join(ROOT, "frontend", "messages"), path.join(dst, "messages"));
  copy(path.join(ROOT, "frontend", "package.json"), path.join(dst, "package.json"));
  copyIfExists(path.join(ROOT, "frontend", "package-lock.json"), path.join(dst, "package-lock.json"));
  log("staged payload/frontend");
}

async function installProdDeps() {
  for (const name of ["backend", "frontend"]) {
    const dir = path.join(PAYLOAD, name);
    log(`installing prod deps in payload/${name} (platform-native)…`);
    await run(npm, ["ci", "--omit=dev", "--no-audit", "--no-fund"], { cwd: dir });
  }
}

function checkBin() {
  fs.mkdirSync(BIN, { recursive: true });
  const want = [
    ["pgsql/bin", "Windows PostgreSQL binaries (extract zip so bin/pgsql/bin/{initdb,postgres,psql}.exe exist)"],
    [isWin ? "postgrest.exe" : "postgrest", "PostgREST binary"],
    [isWin ? "minio.exe" : "minio", "MinIO binary"],
    ["libreoffice", "LibreOffice portable (optional; enables DOC/DOCX→PDF)"],
  ];
  const missing = want.filter(([rel]) => !exists(path.join(BIN, rel)));
  if (missing.length) {
    log(`WARNING: ${missing.length}/${want.length} sidecar binaries not yet in build-resources/bin:`);
    for (const [rel, desc] of missing) console.log(`  - bin/${rel}  — ${desc}`);
    log("Drop them in per desktop/PACKAGING.md before running electron-builder.");
  } else {
    log("all sidecar binaries present in build-resources/bin");
  }
}

async function main() {
  fs.mkdirSync(PAYLOAD, { recursive: true });
  if (doBuild) await buildAll();
  stageBackend();
  stageFrontend();
  if (skipDeps) log("--skip-deps: payload node_modules NOT installed (layout check only)");
  else await installProdDeps();
  checkBin();
  log(`done → ${path.relative(ROOT, OUT)}/{payload,bin}`);
}

main().catch((e) => { console.error("[stage] FAILED:", e.message); process.exit(1); });
