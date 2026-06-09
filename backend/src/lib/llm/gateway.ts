import type { StreamChatParams, StreamChatResult } from "./types";
import { providerForModel } from "./models";
import {
    streamChatViaOpenAICompat,
    completeTextViaOpenAICompat,
    type CompatTarget,
} from "./openaiCompat";

/**
 * Cloudflare AI Gateway adapter (OpenAI-compatible `/compat` endpoint).
 *
 * When CF_AIG_BASE_URL is set, every model is routed here so a single
 * Cloudflare token (Unified Billing) covers all providers — no per-provider
 * keys. In the desktop build CF_AIG_BASE_URL points at the Cloudflare Worker,
 * which injects the token server-side (so there is no CF_AIG_TOKEN client-side).
 *
 * Gotchas baked in (see the cloudflare-aig-compat learned notes):
 *  - model must be `{provider-slug}/{model}`; Gemini's slug is `google-ai-studio`,
 *    NOT `google` (a wrong slug returns 400 code 2008 "Invalid provider").
 *  - reasoning models spend hidden tokens against max_tokens.
 */

export function gatewayEnabled(): boolean {
    // Base URL alone enables the gateway. In the desktop build this points at
    // the Cloudflare Worker, which injects the billing token server-side, so
    // there is no CF_AIG_TOKEN on the client. Direct-to-AIG deploys still set
    // both and behave as before.
    return Boolean(process.env.CF_AIG_BASE_URL);
}

/** Map a canonical Mike model id to the Cloudflare `{provider-slug}/{model}` form. */
export function gatewaySlug(model: string): string {
    const provider = providerForModel(model);
    if (provider === "claude") return `anthropic/${model}`;
    if (provider === "openai") return `openai/${model}`;
    return `google-ai-studio/${model}`;
}

function compatUrl(): string {
    const base = (process.env.CF_AIG_BASE_URL ?? "").replace(/\/+$/, "");
    return `${base}/compat/chat/completions`;
}

function authHeaders(): Record<string, string> {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    // When a token is present (direct-to-AIG deploys) send it. In the desktop
    // build there is no token here — the Worker injects it server-side.
    const token = process.env.CF_AIG_TOKEN?.trim();
    if (token) headers.Authorization = `Bearer ${token}`;
    // Optional: only needed when "Authenticated Gateway" is enabled.
    const gatewaySecret = process.env.CF_AIG_AUTHORIZATION?.trim();
    if (gatewaySecret) headers["cf-aig-authorization"] = `Bearer ${gatewaySecret}`;
    return headers;
}

function target(model: string): CompatTarget {
    return {
        endpoint: compatUrl(),
        headers: authHeaders(),
        slug: gatewaySlug(model),
        label: "Cloudflare AI Gateway",
        maxTokensParam:
            providerForModel(model) === "openai" ? "max_completion_tokens" : "max_tokens",
    };
}

export async function streamChatViaGateway(
    params: StreamChatParams,
): Promise<StreamChatResult> {
    return streamChatViaOpenAICompat(params, target(params.model));
}

export async function completeTextViaGateway(params: {
    model: string;
    systemPrompt?: string;
    user: string;
    maxTokens?: number;
}): Promise<string> {
    return completeTextViaOpenAICompat(params, target(params.model));
}
