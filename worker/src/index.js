// Mike AI broker — Cloudflare Worker.
//
// Holds the Cloudflare Unified Billing token as a Worker secret and only
// accepts requests from the corporate IP range. The desktop app ships NO AI
// secret: it sets CF_AIG_BASE_URL to this Worker's URL, and the backend's
// gateway.ts calls `${CF_AIG_BASE_URL}/compat/chat/completions`. This Worker
// injects the credential server-side and forwards to the real AI Gateway.

import { ipAllowed } from "./ip.mjs";

const json = (status, obj) =>
  new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });

export default {
  async fetch(request, env) {
    // 1. Perimeter: only the corporate egress range may use the billing token.
    const ip = request.headers.get("CF-Connecting-IP") || "";
    if (!ipAllowed(ip, env.ALLOWED_CIDRS)) {
      return json(403, { error: "Forbidden: source IP is not in the allowed corporate range" });
    }
    if (!env.AIG_BASE_URL || !env.AIG_TOKEN) {
      return json(500, { error: "Worker misconfigured: AIG_BASE_URL / AIG_TOKEN not set" });
    }

    // 2. Forward to the AI Gateway, preserving path + query.
    const url = new URL(request.url);
    const target = env.AIG_BASE_URL.replace(/\/+$/, "") + url.pathname + url.search;

    const headers = new Headers();
    const copy = (h) => {
      const v = request.headers.get(h);
      if (v) headers.set(h, v);
    };
    copy("content-type");
    copy("accept");
    // Unified Billing on the compat endpoint authorizes via cf-aig-authorization
    // with a Cloudflare API token (Account → AI Gateway → Run). Injected
    // server-side; any client Authorization is intentionally dropped (there is
    // no per-provider key in this flow — Cloudflare bills the account's credits).
    headers.set("cf-aig-authorization", `Bearer ${env.AIG_TOKEN}`);

    const hasBody = request.method !== "GET" && request.method !== "HEAD";
    const upstream = await fetch(target, {
      method: request.method,
      headers,
      body: hasBody ? request.body : undefined,
      ...(hasBody ? { duplex: "half" } : {}),
      redirect: "manual",
    });

    // 3. Stream the response straight back (SSE for streaming chat works as-is).
    const outHeaders = new Headers(upstream.headers);
    outHeaders.delete("set-cookie");
    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: outHeaders,
    });
  },
};
