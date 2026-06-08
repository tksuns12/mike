// Per-install secret generation + JWT minting for the local stack.
//
// There is NO shared AI credential here — AI billing lives in the Cloudflare
// Worker. These secrets only guard loopback services on the user's own PC:
//   - jwtSecret              : HS256 secret shared by PostgREST (PGRST_JWT_SECRET)
//                              and the minted service token below.
//   - serviceJwt             : long-lived { role: service_role } token the
//                              backend uses as its Supabase "service key".
//   - postgresPassword       : authenticator role password (unused under local
//                              trust auth, kept for forward-compat).
//   - minioRoot{User,Password}, downloadSigningSecret, apiKeysEncryptionSecret.
//
// In Electron these are persisted via safeStorage (Windows DPAPI). For headless
// dev they fall back to a 0600 JSON file (see fileSecretStore).

import crypto from "node:crypto";
import fs from "node:fs";

const b64url = (input) => Buffer.from(input).toString("base64url");

export function randomSecret(bytes = 32) {
  return crypto.randomBytes(bytes).toString("hex");
}

/** Mint an HS256 JWT. payload is signed as-is. */
export function mintJwt(secret, payload) {
  const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64url(JSON.stringify(payload));
  const data = `${header}.${body}`;
  const sig = crypto.createHmac("sha256", secret).update(data).digest("base64url");
  return `${data}.${sig}`;
}

export function generateSecrets() {
  const jwtSecret = randomSecret(32);
  const iat = Math.floor(Date.now() / 1000);
  const exp = iat + 100 * 365 * 24 * 3600; // ~100y — effectively non-expiring for a local app
  const claims = (role) => ({ role, iss: "mike-local", iat, exp });
  return {
    jwtSecret,
    serviceJwt: mintJwt(jwtSecret, claims("service_role")),
    anonJwt: mintJwt(jwtSecret, claims("anon")),
    postgresPassword: randomSecret(24),
    minioRootUser: `mike-${randomSecret(4)}`,
    minioRootPassword: randomSecret(24),
    downloadSigningSecret: randomSecret(32),
    apiKeysEncryptionSecret: randomSecret(32),
  };
}

/**
 * A secret store is { load(): object|null, save(obj): void }. This file-backed
 * implementation is for headless dev; Electron supplies a safeStorage-backed
 * store with the same shape.
 */
export function fileSecretStore(filePath) {
  return {
    load() {
      try {
        return JSON.parse(fs.readFileSync(filePath, "utf8"));
      } catch {
        return null;
      }
    },
    save(obj) {
      fs.writeFileSync(filePath, JSON.stringify(obj, null, 2), { mode: 0o600 });
    },
  };
}

export function loadOrCreateSecrets(store) {
  const existing = store.load();
  if (existing) return existing;
  const secrets = generateSecrets();
  store.save(secrets);
  return secrets;
}
