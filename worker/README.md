# Mike AI Broker (Cloudflare Worker)

Holds the Cloudflare **Unified Billing** token server-side and only accepts
requests from the corporate IP range, so the desktop app ships **no AI secret**.

The desktop sets `CF_AIG_BASE_URL` to this Worker's URL (no token on the
client). The backend's `gateway.ts` then calls
`${CF_AIG_BASE_URL}/compat/chat/completions`; the Worker injects the credential
and forwards to the real AI Gateway.

## Configure

`wrangler.toml [vars]`:
- `ALLOWED_CIDRS` — comma-separated. IPv4 supports CIDR (`203.0.113.0/24`); IPv6 must be exact addresses. Use your corporate egress range(s).
- `AIG_BASE_URL` — AI Gateway compat base: `https://gateway.ai.cloudflare.com/v1/<account_id>/<gateway>`

Secret (never commit) — a Cloudflare API token scoped **Account → AI Gateway → Run**.
The Worker sends it as `Authorization: Bearer` on the compat endpoint; Unified
Billing draws from the account's loaded credits.
```
wrangler secret put AIG_TOKEN
```

## Deploy
```
npm install
npx wrangler deploy
```

## Test (headless, no account needed)
```
node test/worker.test.mjs
```

## Threat model
External-leak-only. A leaked desktop bundle contains no token and is useless
off-network; a leaked anything is rejected by the IP gate. On-network insiders
can still call the Worker — add a rate limit or per-user tokens later if that
matters. All users must reach the Worker from the corporate egress range (or VPN).
