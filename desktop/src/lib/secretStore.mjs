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
  const plainPath = `${filePath}.plain`;
  return {
    load() {
      // Prefer the OS-keystore-encrypted blob; fall back to a 0600 plaintext
      // file if no keystore is available (e.g. headless Linux without a keyring).
      try {
        if (safeStorage.isEncryptionAvailable()) {
          return JSON.parse(safeStorage.decryptString(fs.readFileSync(filePath)));
        }
      } catch {
        // fall through to plaintext
      }
      try {
        return JSON.parse(fs.readFileSync(plainPath, "utf8"));
      } catch {
        return null;
      }
    },
    save(obj) {
      if (safeStorage.isEncryptionAvailable()) {
        fs.writeFileSync(filePath, safeStorage.encryptString(JSON.stringify(obj)), { mode: 0o600 });
        return;
      }
      // No OS keystore (Windows always has DPAPI; this is the Linux/headless path).
      // These are local-only infra secrets, so a 0600 file is acceptable here.
      console.warn("[mike] OS keystore unavailable; storing local secrets as 0600 plaintext");
      fs.writeFileSync(plainPath, JSON.stringify(obj), { mode: 0o600 });
    },
  };
}

export { fileSecretStore, generateSecrets, loadOrCreateSecrets };
