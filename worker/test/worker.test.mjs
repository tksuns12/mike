// Headless test for the AI broker Worker: IP gating + server-side token
// injection + path/body forwarding. No Cloudflare account needed — we call the
// Worker's exported fetch() against a local mock "AI Gateway".
//
//   node worker/test/worker.test.mjs

import http from "node:http";
import assert from "node:assert/strict";
import worker from "../src/index.js";

const log = (...a) => console.log("[worker-test]", ...a);

function startMockUpstream() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({
          path: req.url,
          method: req.method,
          auth: req.headers["authorization"] ?? null,
          cfAig: req.headers["cf-aig-authorization"] ?? null,
          body,
        }));
      });
    });
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

function makeReq(ip, { auth } = {}) {
  const headers = { "content-type": "application/json" };
  if (ip) headers["CF-Connecting-IP"] = ip;
  if (auth) headers["authorization"] = auth;
  return new Request("https://broker.example/compat/chat/completions", {
    method: "POST",
    headers,
    body: JSON.stringify({ model: "anthropic/claude" }),
  });
}

async function main() {
  const upstream = await startMockUpstream();
  const port = upstream.address().port;
  const env = {
    AIG_BASE_URL: `http://127.0.0.1:${port}`,
    AIG_TOKEN: "secret-billing-token",
    AIG_GATEWAY_AUTH: "gw-auth-secret",
    ALLOWED_CIDRS: "10.0.0.0/8, 192.168.1.0/24",
  };
  try {
    // Allowed IP: token injected, client Authorization ignored, body/path forwarded.
    const res = await worker.fetch(makeReq("10.1.2.3", { auth: "Bearer CLIENT_TOKEN" }), env);
    assert.equal(res.status, 200, "allowed IP returns 200");
    const data = await res.json();
    assert.equal(data.auth, "Bearer secret-billing-token", "Worker injected the billing token (client auth ignored)");
    assert.equal(data.cfAig, "Bearer gw-auth-secret", "Worker set cf-aig-authorization");
    assert.equal(data.path, "/compat/chat/completions", "path forwarded to AI Gateway");
    assert.equal(JSON.parse(data.body).model, "anthropic/claude", "request body forwarded");
    log("ok: allowed IP forwarded with injected credentials; client auth ignored");

    assert.equal((await worker.fetch(makeReq("192.168.1.50"), env)).status, 200, "second CIDR allowed");
    log("ok: second CIDR (/24) allowed");

    assert.equal((await worker.fetch(makeReq("1.2.3.4"), env)).status, 403, "outside range denied");
    log("ok: outside-range IP denied (403)");

    assert.equal((await worker.fetch(makeReq("192.168.2.50"), env)).status, 403, "just outside /24 denied");
    log("ok: /24 boundary enforced");

    assert.equal((await worker.fetch(makeReq(null), env)).status, 403, "missing CF-Connecting-IP denied");
    log("ok: missing CF-Connecting-IP denied (deny-by-default)");

    log("");
    log("RESULT: PASS — IP gating + server-side token injection verified");
  } finally {
    upstream.close();
  }
}

main().then(() => process.exit(0)).catch((e) => { console.error("[worker-test] FAILED:", e.message); process.exit(1); });
