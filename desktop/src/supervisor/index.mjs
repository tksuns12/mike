// Unified sidecar supervisor: brings the whole local stack up in dependency
// order and tears it down in reverse. Internal ports (pg/postgrest/minio/next)
// are dynamic; the two browser-facing origins (backend API, rest-proxy) use
// fixed ports baked into the frontend build.

import path from "node:path";
import { spawn } from "node:child_process";
import { getFreePorts } from "../lib/ports.mjs";
import { run, waitFor, exe } from "../lib/proc.mjs";
import { initCluster, applySchema } from "../provision/provision.mjs";
import { writePostgrestConfig, startPostgrest, waitPostgrestHealthy } from "./postgrest.mjs";
import { createRestProxy } from "../gateway/restProxy.mjs";
import { ensureBucket, startMinio, waitMinioHealthy } from "./minio.mjs";
import { startBackend, waitBackendHealthy } from "./backend.mjs";
import { startNext, waitNextHealthy } from "./next.mjs";
import { LOOPBACK, STORAGE_BUCKET, LOCAL_USER_ID } from "../lib/constants.mjs";

export async function startStack({
  paths,
  secrets,
  pgBin,
  postgrestBin,
  minioBin,
  schemaSqlPath,
  backendEntry,
  nextDir,
  apiPort, // fixed (baked into frontend); allocated if omitted
  restProxyPort, // fixed (baked into frontend); allocated if omitted
  nextPort, // fixed Next port (optional); allocated if omitted
  startBackendSvc = true,
  startNextSvc = true,
  electron = false,
  cfAigBaseUrl, // Cloudflare Worker URL (no token on the client)
  libreOfficeDir, // bundled LibreOffice program dir → prepended to backend PATH (soffice)
  onCrash, // ({ name, code, signal }) — called if a sidecar exits unexpectedly
  log = () => {},
}) {
  const stoppers = [];
  let shuttingDown = false;
  const stop = async () => {
    shuttingDown = true;
    for (const fn of stoppers.reverse()) {
      try { await fn(); } catch {}
    }
    await new Promise((r) => setTimeout(r, 1000));
  };
  const watch = (child, name) => {
    child.on("exit", (code, signal) => {
      if (shuttingDown) return;
      log(`${name} exited unexpectedly (code=${code} signal=${signal ?? "none"})`);
      onCrash?.({ name, code, signal });
    });
  };

  try {
    const [pgPort, pgrstPort, minioApiPort, minioConsolePort, nextAlloc, apiAlloc, proxyAlloc] =
      await getFreePorts(7);
    const API_PORT = apiPort ?? apiAlloc;
    const PROXY_PORT = restProxyPort ?? proxyAlloc;
    const NEXT_PORT = nextPort ?? nextAlloc;
    log(`ports pg=${pgPort} postgrest=${pgrstPort} minio=${minioApiPort} next=${NEXT_PORT} api=${API_PORT} restproxy=${PROXY_PORT}`);

    // 1. Postgres (Windows has no unix socket dir → TCP only)
    await initCluster({ pgBin, dataDir: paths.pgData, log });
    const pgArgs = ["-D", paths.pgData, "-h", LOOPBACK, "-p", String(pgPort)];
    if (process.platform !== "win32") pgArgs.push("-k", paths.pgData);
    const pg = spawn(exe(pgBin, "postgres"), pgArgs, { stdio: ["ignore", "ignore", "pipe"] });
    stoppers.push(() => pg.kill("SIGINT"));
    watch(pg, "postgres");
    await waitFor(
      async () => { await run(exe(pgBin, "psql"), ["-h", LOOPBACK, "-p", String(pgPort), "-U", "postgres", "-d", "postgres", "-tAc", "select 1"]); return true; },
      { label: "postgres ready" },
    );

    // 2. Provision (idempotent)
    await applySchema({ pgBin, port: pgPort, schemaSqlPath, secrets, log });

    // 3. PostgREST
    const confPath = path.join(paths.runDir, "postgrest.conf");
    writePostgrestConfig({ confPath, dbPort: pgPort, jwtSecret: secrets.jwtSecret, serverPort: pgrstPort });
    const pgrst = startPostgrest({ bin: postgrestBin, confPath, log });
    stoppers.push(() => pgrst.kill("SIGINT"));
    watch(pgrst, "postgrest");
    await waitPostgrestHealthy({ port: pgrstPort });

    // 4. rest-proxy (fixed port → NEXT_PUBLIC_SUPABASE_URL)
    const proxy = await createRestProxy({ postgrestPort: pgrstPort, listenHost: LOOPBACK, listenPort: PROXY_PORT, log });
    stoppers.push(() => proxy.close());

    // 5. MinIO
    ensureBucket(paths.minioData, STORAGE_BUCKET);
    const minio = startMinio({
      bin: minioBin, dataDir: paths.minioData, apiPort: minioApiPort, consolePort: minioConsolePort,
      rootUser: secrets.minioRootUser, rootPassword: secrets.minioRootPassword, log,
    });
    stoppers.push(() => minio.kill("SIGINT"));
    watch(minio, "minio");
    await waitMinioHealthy({ port: minioApiPort });

    // 6. Express backend (fixed port → NEXT_PUBLIC_API_BASE_URL)
    let backend;
    if (startBackendSvc) {
      const env = {
        PORT: String(API_PORT),
        NODE_ENV: "production",
        LOCAL_MODE: "1",
        LOCAL_USER_ID,
        SUPABASE_URL: `http://${LOOPBACK}:${PROXY_PORT}`,
        SUPABASE_SECRET_KEY: secrets.serviceJwt,
        USER_API_KEYS_ENCRYPTION_SECRET: secrets.apiKeysEncryptionSecret,
        DOWNLOAD_SIGNING_SECRET: secrets.downloadSigningSecret,
        R2_ENDPOINT_URL: `http://${LOOPBACK}:${minioApiPort}`,
        R2_ACCESS_KEY_ID: secrets.minioRootUser,
        R2_SECRET_ACCESS_KEY: secrets.minioRootPassword,
        R2_BUCKET_NAME: STORAGE_BUCKET,
        FRONTEND_URL: `http://${LOOPBACK}:${NEXT_PORT}`,
        TRUST_PROXY_HOPS: "0",
        ...(cfAigBaseUrl ? { CF_AIG_BASE_URL: cfAigBaseUrl } : {}),
        ...(libreOfficeDir
          ? { PATH: `${libreOfficeDir}${process.platform === "win32" ? ";" : ":"}${process.env.PATH ?? ""}` }
          : {}),
      };
      backend = startBackend({ entry: backendEntry, env, electron, log });
      stoppers.push(() => backend.kill("SIGINT"));
      watch(backend, "backend");
      await waitBackendHealthy({ port: API_PORT });
    }

    // 7. Next.js
    let next;
    if (startNextSvc) {
      next = startNext({ dir: nextDir, port: NEXT_PORT, electron, log });
      stoppers.push(() => next.kill("SIGINT"));
      watch(next, "next");
      await waitNextHealthy({ port: NEXT_PORT });
    }

    return {
      stop,
      ports: { pgPort, pgrstPort, minioApiPort, nextPort: NEXT_PORT, apiPort: API_PORT, restProxyPort: PROXY_PORT },
      urls: { frontend: `http://${LOOPBACK}:${NEXT_PORT}`, api: `http://${LOOPBACK}:${API_PORT}` },
    };
  } catch (err) {
    await stop();
    throw err;
  }
}
