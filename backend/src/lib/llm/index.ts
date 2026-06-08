import { streamClaude, completeClaudeText } from "./claude";
import { streamGemini, completeGeminiText } from "./gemini";
import { streamOpenAI, completeOpenAIText } from "./openai";
import {
    gatewayEnabled,
    streamChatViaGateway,
    completeTextViaGateway,
} from "./gateway";
import {
    openrouterConfigured,
    streamChatViaOpenRouter,
    completeTextViaOpenRouter,
} from "./openrouter";
import { providerForModel } from "./models";
import type { StreamChatParams, StreamChatResult, UserApiKeys } from "./types";

export * from "./types";
export * from "./models";

export async function streamChatWithTools(
    params: StreamChatParams,
): Promise<StreamChatResult> {
    if (gatewayEnabled()) return streamChatViaGateway(params);
    if (openrouterConfigured(params.apiKeys)) return streamChatViaOpenRouter(params);
    const provider = providerForModel(params.model);
    if (provider === "claude") return streamClaude(params);
    if (provider === "openai") return streamOpenAI(params);
    return streamGemini(params);
}

export async function completeText(params: {
    model: string;
    systemPrompt?: string;
    user: string;
    maxTokens?: number;
    apiKeys?: UserApiKeys;
}): Promise<string> {
    if (gatewayEnabled()) return completeTextViaGateway(params);
    if (openrouterConfigured(params.apiKeys)) return completeTextViaOpenRouter(params);
    const provider = providerForModel(params.model);
    if (provider === "claude") return completeClaudeText(params);
    if (provider === "openai") return completeOpenAIText(params);
    return completeGeminiText(params);
}
