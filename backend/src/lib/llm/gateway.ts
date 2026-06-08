import type {
    StreamChatParams,
    StreamChatResult,
    NormalizedToolCall,
    LlmMessage,
} from "./types";
import { providerForModel } from "./models";

/**
 * Cloudflare AI Gateway adapter (OpenAI-compatible `/compat` endpoint).
 *
 * When CF_AIG_BASE_URL + CF_AIG_TOKEN are set, every model is routed here so a
 * single Cloudflare token (Unified Billing) covers all providers — no per-
 * provider keys. The compat endpoint speaks OpenAI chat/completions, so all
 * three providers share this one adapter.
 *
 * Gotchas baked in (see the cloudflare-aig-compat learned notes):
 *  - model must be `{provider-slug}/{model}`; Gemini's slug is `google-ai-studio`,
 *    NOT `google` (a wrong slug returns 400 code 2008 "Invalid provider").
 *  - reasoning models spend hidden tokens against max_tokens, so keep it
 *    generous or JSON answers truncate with finish_reason "length".
 */

const MAX_TOKENS = 16384;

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
    const headers: Record<string, string> = {
        "Content-Type": "application/json",
    };
    // When a token is present (direct-to-AIG deploys) send it. In the desktop
    // build there is no token here — the Worker injects it server-side.
    const token = process.env.CF_AIG_TOKEN?.trim();
    if (token) headers.Authorization = `Bearer ${token}`;
    // Optional: only needed when "Authenticated Gateway" is enabled.
    const gatewaySecret = process.env.CF_AIG_AUTHORIZATION?.trim();
    if (gatewaySecret) headers["cf-aig-authorization"] = `Bearer ${gatewaySecret}`;
    return headers;
}

type ToolCallPayload = {
    id: string;
    type: "function";
    function: { name: string; arguments: string };
};

type ChatMessage =
    | {
          role: "system" | "user" | "assistant";
          content: string | null;
          tool_calls?: ToolCallPayload[];
      }
    | { role: "tool"; tool_call_id: string; content: string };

function initialMessages(
    systemPrompt: string,
    messages: LlmMessage[],
): ChatMessage[] {
    const out: ChatMessage[] = [];
    if (systemPrompt) out.push({ role: "system", content: systemPrompt });
    for (const m of messages) out.push({ role: m.role, content: m.content });
    return out;
}

type StreamEvent = {
    choices?: {
        delta?: {
            content?: string | null;
            reasoning_content?: string | null;
            tool_calls?: {
                index: number;
                id?: string;
                function?: { name?: string; arguments?: string };
            }[];
        };
        finish_reason?: string | null;
    }[];
};

function extractSse(buffer: string): { events: StreamEvent[]; rest: string } {
    const events: StreamEvent[] = [];
    const chunks = buffer.split("\n\n");
    const rest = chunks.pop() ?? "";
    for (const chunk of chunks) {
        for (const line of chunk.split("\n")) {
            const trimmed = line.trim();
            if (!trimmed.startsWith("data:")) continue;
            const data = trimmed.slice(5).trim();
            if (!data || data === "[DONE]") continue;
            try {
                events.push(JSON.parse(data) as StreamEvent);
            } catch {
                // A complete SSE event is \n\n-terminated, so anything that
                // fails to parse here is a genuinely malformed line; skip it.
            }
        }
    }
    return { events, rest };
}

type ToolAccumulator = { id: string; name: string; args: string };

async function postChat(body: unknown): Promise<Response> {
    const response = await fetch(compatUrl(), {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify(body),
    });
    if (!response.ok) {
        const text = await response.text().catch(() => "");
        throw new Error(
            `Cloudflare AI Gateway request failed (${response.status}): ${text.slice(0, 500)}`,
        );
    }
    return response;
}

export async function streamChatViaGateway(
    params: StreamChatParams,
): Promise<StreamChatResult> {
    const {
        model,
        systemPrompt,
        tools = [],
        callbacks = {},
        runTools,
    } = params;
    const maxIter = params.maxIterations ?? 10;
    const slug = gatewaySlug(model);
    const messages = initialMessages(systemPrompt, params.messages);
    const hasTools = tools.length > 0;
    let fullText = "";

    for (let iter = 0; iter < maxIter; iter++) {
        const response = await postChat({
            model: slug,
            messages,
            tools: hasTools ? tools : undefined,
            tool_choice: hasTools ? "auto" : undefined,
            stream: true,
            max_tokens: MAX_TOKENS,
        });
        if (!response.body) {
            throw new Error("Cloudflare AI Gateway response had no body");
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        const toolAccum = new Map<number, ToolAccumulator>();
        let assistantText = "";
        let buffer = "";
        let sawReasoning = false;
        let finishReason: string | null = null;

        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const { events, rest } = extractSse(buffer);
            buffer = rest;

            for (const event of events) {
                const choice = event.choices?.[0];
                if (!choice) continue;
                const delta = choice.delta ?? {};

                if (typeof delta.reasoning_content === "string" && delta.reasoning_content) {
                    sawReasoning = true;
                    callbacks.onReasoningDelta?.(delta.reasoning_content);
                }
                if (typeof delta.content === "string" && delta.content) {
                    assistantText += delta.content;
                    fullText += delta.content;
                    callbacks.onContentDelta?.(delta.content);
                }
                for (const tc of delta.tool_calls ?? []) {
                    const acc =
                        toolAccum.get(tc.index) ?? { id: "", name: "", args: "" };
                    if (tc.id) acc.id = tc.id;
                    if (tc.function?.name) acc.name = tc.function.name;
                    if (tc.function?.arguments) acc.args += tc.function.arguments;
                    toolAccum.set(tc.index, acc);
                }
                if (choice.finish_reason) finishReason = choice.finish_reason;
            }
        }

        if (sawReasoning) callbacks.onReasoningBlockEnd?.();

        if (finishReason === "length") {
            console.warn(
                "[gateway] response truncated (finish_reason=length); raise max_tokens or lower reasoning effort",
            );
        }

        if (toolAccum.size === 0 || !runTools) break;

        // Parse accumulated tool calls and drive the tool loop.
        const ordered = [...toolAccum.entries()]
            .sort((a, b) => a[0] - b[0])
            .map(([, acc]) => acc);
        const calls: NormalizedToolCall[] = [];
        const payloads: ToolCallPayload[] = [];
        for (const acc of ordered) {
            let input: Record<string, unknown> = {};
            try {
                const parsed = JSON.parse(acc.args || "{}");
                if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
                    input = parsed as Record<string, unknown>;
                }
            } catch {
                input = {};
            }
            const call: NormalizedToolCall = { id: acc.id, name: acc.name, input };
            callbacks.onToolCallStart?.(call);
            calls.push(call);
            payloads.push({
                id: acc.id,
                type: "function",
                function: { name: acc.name, arguments: acc.args || "{}" },
            });
        }

        messages.push({
            role: "assistant",
            content: assistantText || null,
            tool_calls: payloads,
        });
        const results = await runTools(calls);
        for (const result of results) {
            messages.push({
                role: "tool",
                tool_call_id: result.tool_use_id,
                content: result.content,
            });
        }
    }

    return { fullText };
}

export async function completeTextViaGateway(params: {
    model: string;
    systemPrompt?: string;
    user: string;
    maxTokens?: number;
}): Promise<string> {
    const messages: ChatMessage[] = [];
    if (params.systemPrompt)
        messages.push({ role: "system", content: params.systemPrompt });
    messages.push({ role: "user", content: params.user });

    const response = await postChat({
        model: gatewaySlug(params.model),
        messages,
        stream: false,
        max_tokens: params.maxTokens ?? 512,
    });
    const json = (await response.json()) as {
        choices?: { message?: { content?: string | null } }[];
    };
    return json.choices?.[0]?.message?.content ?? "";
}
