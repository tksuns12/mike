// Secret stores. The desktop app persists per-install secrets encrypted with
// the OS keystore via Electron safeStorage (Windows DPAPI, bound to the OS
// user), so a copied userData folder is inert on another machine/account.
// The file store is the headless-dev fallback.

import fs from "node:fs";
import { fileSecretStore, generateSecrets, loadOrCreateSecrets } from "./secrets.mjs";

/**
 * @param {string} filePath  where the encrypted blob lives
 * @param {import('electron').SafeStorage} safeStorage  Electron's safeStorage
 */
export function safeStorageSecretStore(filePath, safeStorage) {
  return {
    load() {
      try {
        if (!safeStorage.isEncryptionAvailable()) return null;
        const enc = fs.readFileSync(filePath);
        return JSON.parse(safeStorage.decryptString(enc));
      } catch {
        return null;
      }
    },
    save(obj) {
      if (!safeStorage.isEncryptionAvailable()) {
        throw new Error("OS keystore (DPAPI) unavailable; cannot persist secrets securely");
      }
      const enc = safeStorage.encryptString(JSON.stringify(obj));
      fs.writeFileSync(filePath, enc, { mode: 0o600 });
    },
  };
}

export { fileSecretStore, generateSecrets, loadOrCreateSecrets };
