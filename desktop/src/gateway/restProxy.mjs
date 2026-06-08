// Minimal reverse proxy that maps the Supabase REST path onto PostgREST.
//
// supabase-js (the backend's data client) calls `${SUPABASE_URL}/rest/v1/<table>`,
// but PostgREST serves tables at the root (`/<table>`). The deploy stack used
// Kong to rewrite this; locally we do it with ~30 lines of Node. Auth (/auth/v1)
// is intentionally not routed — LOCAL_MODE bypasses GoTrue entirely.

import http from "node:http";

const REST_PREFIX = "/rest/v1";

export function createRestProxy({
  postgrestHost = "127.0.0.1",
  postgrestPort,
  listenHost = "127.0.0.1",
  listenPort,
  log = () => {},
}) {
  const server = http.createServer((req, res) => {
    const url = req.url ?? "/";
    if (url !== REST_PREFIX && !url.startsWith(`${REST_PREFIX}/`)) {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ message: "Not found (only /rest/v1 is proxied)" }));
      return;
    }

    const upstreamPath = url.slice(REST_PREFIX.length) || "/";
    const proxyReq = http.request(
      {
        host: postgrestHost,
        port: postgrestPort,
        method: req.method,
        path: upstreamPath,
        headers: { ...req.headers, host: `${postgrestHost}:${postgrestPort}` },
      },
      (proxyRes) => {
        res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
        proxyRes.pipe(res);
      },
    );
    proxyReq.on("error", (err) => {
      log(`rest-proxy upstream error: ${err.message}`);
      if (!res.headersSent) res.writeHead(502, { "content-type": "application/json" });
      res.end(JSON.stringify({ message: "Upstream PostgREST unreachable" }));
    });
    req.pipe(proxyReq);
  });

  return new Promise((resolve) => {
    server.listen(listenPort, listenHost, () => {
      log(`rest-proxy listening on ${listenHost}:${listenPort} -> postgrest ${postgrestHost}:${postgrestPort}`);
      resolve(server);
    });
  });
}
