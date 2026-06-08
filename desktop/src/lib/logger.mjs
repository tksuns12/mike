// Tiny file logger for the desktop app. Writes to <userData>/logs/mike.log
// (with a one-step size-cap rotation) and mirrors to the console.

import fs from "node:fs";
import path from "node:path";

const MAX_BYTES = 5 * 1024 * 1024;

export function createLogger(logsDir, { console: toConsole = true } = {}) {
  fs.mkdirSync(logsDir, { recursive: true });
  const file = path.join(logsDir, "mike.log");
  try {
    if (fs.statSync(file).size > MAX_BYTES) fs.renameSync(file, `${file}.1`);
  } catch {
    // no existing log
  }
  const stream = fs.createWriteStream(file, { flags: "a" });
  const write = (level, msg) => {
    const line = `${new Date().toISOString()} [${level}] ${msg}\n`;
    stream.write(line);
    if (toConsole) (level === "error" ? console.error : console.log)(`[mike] ${msg}`);
  };
  return {
    file,
    log: (m) => write("info", String(m)),
    error: (m) => write("error", String(m)),
    close: () => new Promise((resolve) => stream.end(resolve)),
  };
}
