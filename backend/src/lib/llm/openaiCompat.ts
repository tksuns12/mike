// Shared OpenAI-compatible chat/completions client (streaming + one-shot).
// Used by both the Cloudflare AI Gateway adapter (gateway.ts) and the OpenRouter
// adapter (openrouter.ts) — they differ only in endpoint, auth headers, and the
// provider-slug form of the model id.

import type {
    StreamChatParams,
    StreamChatResult,
    NormalizedToolCall,
    LlmMessage,
} from "./types";

const MAX_TOKENS = 16384;

export type CompatTarget = {
    endpoint: string; // full chat/completions URL
    headers: Record<string, string>; // Content-Type + any Authorization
    slug: string; // provider-qualified model id, e.g. "anthropic/claude-..."
    label?: string; // for error/log messages
    // OpenAI's gpt-5.x reject `max_tokens` and require `max_completion_tokens`.
    // Anthropic/Gemini via the compat endpoint accept `max_tokens`. Default below.
    maxTokensParam?: "max_tokens" | "max_completion_tokens";
};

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

function initialMessages(systemPrompt: string, messages: LlmMessage[]): ChatMessage[] {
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
                // complete SSE events are \n\n-terminated; skip malformed lines
            }
        }
    }
    return { events, rest };
}

type ToolAccumulator = { id: string; name: string; args: string };

async function postChat(target: CompatTarget, body: unknown): Promise<Response> {
    const response = await fetch(target.endpoint, {
        method: "POST",
        headers: target.headers,
        body: JSON.stringify(body),
    });
    if (!response.ok) {
        const text = await response.text().catch(() => "");
        throw new Error(
            `${target.label ?? "OpenAI-compat"} request failed (${response.status}): ${text.slice(0, 500)}`,
        );
    }
    return response;
}

export async function streamChatViaOpenAICompat(
    params: StreamChatParams,
    target: CompatTarget,
): Promise<StreamChatResult> {
    const { systemPrompt, tools = [], callbacks = {}, runTools } = params;
    const maxIter = params.maxIterations ?? 10;
    const messages = initialMessages(systemPrompt, params.messages);
    const hasTools = tools.length > 0;
    let fullText = "";

    for (let iter = 0; iter < maxIter; iter++) {
        const response = await postChat(target, {
            model: target.slug,
            messages,
            tools: hasTools ? tools : undefined,
            tool_choice: hasTools ? "auto" : undefined,
            stream: true,
            [target.maxTokensParam ?? "max_tokens"]: MAX_TOKENS,
        });
        if (!response.body) {
            throw new Error(`${target.label ?? "OpenAI-compat"} response had no body`);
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
                    const acc = toolAccum.get(tc.index) ?? { id: "", name: "", args: "" };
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
                `[${target.label ?? "llm-compat"}] response truncated (finish_reason=length); raise max_tokens or lower reasoning effort`,
            );
        }

        if (toolAccum.size === 0 || !runTools) break;

        const ordered = [...toolAccum.entries()].sort((a, b) => a[0] - b[0]).map(([, acc]) => acc);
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

        messages.push({ role: "assistant", content: assistantText || null, tool_calls: payloads });
        const results = await runTools(calls);
        for (const result of results) {
            messages.push({ role: "tool", tool_call_id: result.tool_use_id, content: result.content });
        }
    }

    return { fullText };
}

export async function completeTextViaOpenAICompat(
    params: { systemPrompt?: string; user: string; maxTokens?: number },
    target: CompatTarget,
): Promise<string> {
    const messages: ChatMessage[] = [];
    if (params.systemPrompt) messages.push({ role: "system", content: params.systemPrompt });
    messages.push({ role: "user", content: params.user });

    const response = await postChat(target, {
        model: target.slug,
        messages,
        stream: false,
        [target.maxTokensParam ?? "max_tokens"]: params.maxTokens ?? 512,
    });
    const json = (await response.json()) as {
        choices?: { message?: { content?: string | null } }[];
    };
    return json.choices?.[0]?.message?.content ?? "";
}
