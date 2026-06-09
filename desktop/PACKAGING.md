# Packaging Mike for Windows (NSIS installer)

Produces a single per-user installer that bundles Postgres + PostgREST + MinIO
(+ optional LibreOffice) + the Express backend + Next.js, running fully locally
with no auth. **No AI secret ships in the bundle** — AI billing goes through the
Cloudflare Worker in `../worker/`.

> Build on **Windows x64** (or a Windows CI runner). The payload's prod
> `node_modules` must be installed on Windows so native/optional deps (Next SWC,
> etc.) match the target. electron-builder can cross-build, but installing the
> payload deps natively is the reliable path.

## 1. Fetch the Windows sidecar binaries

Place them under `desktop/build-resources/bin/`:

| Path | Source |
|---|---|
| `bin/pgsql/` | PostgreSQL Windows **binaries zip** (e.g. v16/17). Extract so `bin/pgsql/bin/{initdb,postgres,psql}.exe` exist. EDB: <https://www.enterprisedb.com/download-postgresql-binaries> |
| `bin/postgrest.exe` | <https://github.com/PostgREST/postgrest/releases/download/v12.2.12/postgrest-v12.2.12-windows-x86-64.zip> (unzip → `postgrest.exe`) |
| `bin/minio.exe` | <https://dl.min.io/server/minio/release/windows-amd64/minio.exe> |
| `bin/libreoffice/` | *(optional)* LibreOffice portable; needs `bin/libreoffice/program/soffice.exe`. Without it, DOC/DOCX→PDF conversion is unavailable (PDF upload still works). |

PowerShell helper:
```powershell
$bin = "desktop\build-resources\bin"
New-Item -ItemType Directory -Force $bin | Out-Null
# PostgREST
Invoke-WebRequest "https://github.com/PostgREST/postgrest/releases/download/v12.2.12/postgrest-v12.2.12-windows-x86-64.zip" -OutFile pgrst.zip
Expand-Archive pgrst.zip -DestinationPath $bin -Force; Remove-Item pgrst.zip
# MinIO
Invoke-WebRequest "https://dl.min.io/server/minio/release/windows-amd64/minio.exe" -OutFile "$bin\minio.exe"
# PostgreSQL: download the binaries zip and extract to $bin\pgsql\  (so $bin\pgsql\bin\postgres.exe exists)
```

## 2. Build + stage + package

```powershell
cd desktop
npm install                 # electron + electron-builder
npm run dist:win            # stage-payload --build  →  electron-builder --win
```

`dist:win` runs `scripts/stage-payload.mjs --build`, which:
1. builds the backend (`tsc`) and the frontend (`next build` with `NEXT_PUBLIC_LOCAL_MODE=1` + the fixed ports `47821`/`47822` baked in),
2. copies them into `build-resources/payload/{backend,frontend}` (without dev `node_modules`),
3. runs `npm ci --omit=dev` inside each payload dir (Windows-native deps),
4. checks `build-resources/bin/` for the sidecars,

then `electron-builder --win` packages everything into
`desktop/dist/Mike-Setup-<version>.exe`.

## 3. Configure the AI Worker URL

Create a `config.json` (see `config.example.json`) so the app knows the
Cloudflare AI broker Worker URL. The desktop ships **no AI token** — the Worker
injects it server-side. `main.mjs` reads `config.json` in order:
`<resources>/config.json` (bundled), then `%APPDATA%/Mike/config.json` (per-user
override); the `MIKE_CF_AIG_BASE_URL` env var is the final fallback.

```json
{ "cfAigBaseUrl": "https://ai.your-company.example/" }
```

To bundle it, drop `config.json` into the app resources (or add to
`extraResources`); to set it per-machine, place it in `%APPDATA%/Mike/`. See
`../worker/README.md` for deploying the Worker.

## Layout produced

```
resources/
  app/            # electron app (electron/, src/, provision/) — asar:false
  bin/
    pgsql/bin/{initdb,postgres,psql}.exe + lib/ + share/
    postgrest.exe
    minio.exe
    libreoffice/program/soffice.exe   (optional)
  payload/
    backend/   { dist/, schema.sql, migrations/, node_modules/, package.json }
    frontend/  { .next/, public/, next.config.ts, messages/, node_modules/, package.json }
```

First launch initializes the local Postgres cluster + seeds the single local
user under `%APPDATA%/Mike` (kept on uninstall). It can take a minute.

## Linux (Arch / AppImage)

The app is fully cross-platform — verified booting on Arch (`electron .` with
`MIKE_DEV=1` for dev, or a packaged build). To package for Linux:

1. Stage Linux sidecars into `build-resources/bin/`: `postgrest`, `minio` (no
   `.exe`), and a portable Postgres under `bin/pgsql/bin/{initdb,postgres,psql}`.
   *(Or, for `pacman`, declare a runtime dep on `postgresql` and point pgBin at
   `/usr/bin`.)*
2. `npm run dist:linux` → `desktop/dist/*.AppImage` and/or `*.pkg.tar.zst`.

Dev run (no packaging): `npm run dev` (uses system Postgres + `.devbin` sidecars
+ the repo build + `desktop/config.json`).

## Known remaining work
- **LibreOffice**: PATH wiring is done (the supervisor prepends `bin/libreoffice/program`
  to the backend's PATH). Just drop a LibreOffice portable into `bin/libreoffice/`
  (so `bin/libreoffice/program/soffice.exe` exists) to enable DOC/DOCX→PDF; the
  PDF path works without it.
- **Code signing** (optional) to avoid SmartScreen — add `win.certificateFile`/CSC env.
- Final install smoke test must run on Windows (not available in the dev env).
