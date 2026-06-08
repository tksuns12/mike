// End-to-end data-tier validation (Linux dev harness).
// Proves: vanilla Postgres -> provision -> PostgREST (validates our HS256
// service JWT) -> rest-proxy (strips /rest/v1) -> HTTP reads/writes.
//
//   PG_BIN=/usr/bin POSTGREST_BIN=desktop/.devbin/postgrest \
//     node desktop/scripts/validate-datatier.mjs

import { bringUpStack } from "./_stack.mjs";
import { LOOPBACK, LOCAL_USER_ID } from "../src/lib/constants.mjs";

const log = (...a) => console.log("[datatier]", ...a);
function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERT FAILED: ${msg}`);
  log(`ok: ${msg}`);
}

async function main() {
  const stack = await bringUpStack({ log });
  try {
    const baseUrl = `http://${LOOPBACK}:${stack.proxyPort}/rest/v1`;
    const svc = {
      apikey: stack.secrets.serviceJwt,
      Authorization: `Bearer ${stack.secrets.serviceJwt}`,
      Accept: "application/json",
    };

    const profiles = await fetch(`${baseUrl}/user_profiles`, { headers: svc }).then((r) => r.json());
    assert(Array.isArray(profiles) && profiles.length === 1, "service_role sees exactly 1 seeded user_profile");
    assert(profiles[0].user_id === LOCAL_USER_ID, "seeded profile belongs to LOCAL_USER_ID");

    const empty = await fetch(`${baseUrl}/projects`, { headers: svc }).then((r) => r.json());
    assert(Array.isArray(empty) && empty.length === 0, "projects starts empty");

    const created = await fetch(`${baseUrl}/projects`, {
      method: "POST",
      headers: { ...svc, "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify({ user_id: LOCAL_USER_ID, name: "Harness project" }),
    });
    assert(created.status === 201, `POST /projects returns 201 (got ${created.status})`);
    assert((await created.json())[0]?.name === "Harness project", "created project round-trips its name");

    const after = await fetch(`${baseUrl}/projects`, { headers: svc }).then((r) => r.json());
    assert(after.length === 1, "projects now has 1 row");

    const anonRes = await fetch(`${baseUrl}/projects`, { headers: { Accept: "application/json" } });
    assert(anonRes.status >= 400, `anon (no token) is denied projects (got ${anonRes.status})`);

    log("");
    log("RESULT: PASS — local data tier works without GoTrue/Kong/supabase-postgres");
  } finally {
    await stack.stop();
  }
}

main().then(() => process.exit(0)).catch((err) => { console.error("[datatier] FAILED:", err.message); process.exit(1); });
