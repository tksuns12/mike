// userData directory layout for the local stack. In Electron, pass
// app.getPath("userData"); the dev harnesses pass a temp dir.

import fs from "node:fs";
import path from "node:path";

export function mikePaths(baseDir) {
  const p = {
    base: baseDir,
    pgData: path.join(baseDir, "pgdata"),
    minioData: path.join(baseDir, "minio"),
    runDir: path.join(baseDir, "run"),
    logsDir: path.join(baseDir, "logs"),
    secretsFile: path.join(baseDir, "secrets.enc"),
  };
  for (const d of [p.base, p.runDir, p.logsDir]) fs.mkdirSync(d, { recursive: true });
  return p;
}
