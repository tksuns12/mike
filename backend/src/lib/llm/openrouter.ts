import type { StreamChatParams, StreamChatResult, UserApiKeys } from "./types";
import { providerForModel } from "./models";
import {
    streamChatViaOpenAICompat,
    completeTextViaOpenAICompat,
    type CompatTarget,
} from "./openaiCompat";

/**
 * OpenRouter adapter (OpenAI-compatible). A single OpenRouter key can serve the
 * frontier models via provider-qualified slugs. Used when the user configured
 * an OpenRouter key and the Cloudflare gateway is not in use. The key is the
 * user's own (per-user), so there is no shared-secret exposure concern.
 */

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";

export function openrouterKey(apiKeys?: UserApiKeys): string | null {
    return apiKeys?.openrouter?.trim() || process.env.OPENROUTER_API_KEY?.trim() || null;
}

export function openrouterConfigured(apiKeys?: UserApiKeys): boolean {
    return Boolean(openrouterKey(apiKeys));
}

/** Map a canonical Mike model id to the OpenRouter `{vendor}/{model}` form. */
export function openrouterSlug(model: string): string {
    const provider = providerForModel(model);
    if (provider === "claude") return `anthropic/${model}`;
    if (provider === "openai") return `openai/${model}`;
    return `google/${model}`;
}

function target(model: string, key: string): CompatTarget {
    return {
        endpoint: OPENROUTER_URL,
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        slug: openrouterSlug(model),
        label: "OpenRouter",
        maxTokensParam:
            providerForModel(model) === "openai" ? "max_completion_tokens" : "max_tokens",
    };
}

export async function streamChatViaOpenRouter(
    params: StreamChatParams,
): Promise<StreamChatResult> {
    const key = openrouterKey(params.apiKeys);
    if (!key) throw new Error("OpenRouter API key not configured");
    return streamChatViaOpenAICompat(params, target(params.model, key));
}

export async function completeTextViaOpenRouter(params: {
    model: string;
    systemPrompt?: string;
    user: string;
    maxTokens?: number;
    apiKeys?: UserApiKeys;
}): Promise<string> {
    const key = openrouterKey(params.apiKeys);
    if (!key) throw new Error("OpenRouter API key not configured");
    return completeTextViaOpenAICompat(params, target(params.model, key));
}
