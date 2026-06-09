// Validate the shared OpenAI-compat core (used by gateway.ts + openrouter.ts)
// against a mock chat/completions server: streaming deltas, auth-header + model
// slug forwarding, one-shot completion, and OpenRouter slug mapping.
//   node desktop/scripts/validate-openai-compat.mjs   (requires backend built)

import http from "node:http";
import path from "node:path";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
const requireBackend = createRequire(path.join(ROOT, "backend", "package.json"));
delete process.env.OPENROUTER_API_KEY; // ensure config check reflects args only

const log = (...a) => console.log("[compat-test]", ...a);

function startMock() {
  let lastReq = null;
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const parsed = JSON.parse(body || "{}");
      lastReq = { auth: req.headers.authorization, model: parsed.model, stream: !!parsed.stream, maxTokens: parsed.max_tokens, maxCompletionTokens: parsed.max_completion_tokens };
      if (parsed.stream) {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write('data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n');
        res.write('data: {"choices":[{"delta":{"content":" world"},"finish_reason":"stop"}]}\n\n');
        res.write("data: [DONE]\n\n");
        res.end();
      } else {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ choices: [{ message: { content: "one-shot ok" } }] }));
      }
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, getLast: () => lastReq, port: server.address().port })));
}

async function main() {
  const compat = requireBackend(path.join(ROOT, "backend", "dist", "lib", "llm", "openaiCompat.js"));
  const openrouter = requireBackend(path.join(ROOT, "backend", "dist", "lib", "llm", "openrouter.js"));
  const mock = await startMock();
  try {
    const target = {
      endpoint: `http://127.0.0.1:${mock.port}/chat/completions`,
      headers: { "Content-Type": "application/json", Authorization: "Bearer test-key" },
      slug: "anthropic/claude-x",
      label: "Test",
    };

    let acc = "";
    const result = await compat.streamChatViaOpenAICompat(
      { model: "claude-x", systemPrompt: "sys", messages: [{ role: "user", content: "hi" }], tools: [], callbacks: { onContentDelta: (t) => (acc += t) } },
      target,
    );
    assert.equal(result.fullText, "Hello world", "stream assembles full text");
    assert.equal(acc, "Hello world", "onContentDelta fired with streamed chunks");
    assert.equal(mock.getLast().auth, "Bearer test-key", "auth header forwarded");
    assert.equal(mock.getLast().model, "anthropic/claude-x", "model slug sent");
    assert.equal(mock.getLast().stream, true, "stream=true for chat");
    assert.equal(typeof mock.getLast().maxTokens, "number", "default target sends max_tokens");
    assert.equal(mock.getLast().maxCompletionTokens, undefined, "default target omits max_completion_tokens");
    log("ok: streaming chat (text, deltas, auth, slug, max_tokens)");

    // OpenAI gpt-5.x: target must request max_completion_tokens instead of max_tokens.
    await compat.streamChatViaOpenAICompat(
      { model: "gpt-x", systemPrompt: "", messages: [{ role: "user", content: "hi" }], tools: [], callbacks: {} },
      { ...target, maxTokensParam: "max_completion_tokens" },
    );
    assert.equal(typeof mock.getLast().maxCompletionTokens, "number", "max_completion_tokens target sends max_completion_tokens");
    assert.equal(mock.getLast().maxTokens, undefined, "max_completion_tokens target omits max_tokens");
    log("ok: max-token param selection (OpenAI → max_completion_tokens)");

    const text = await compat.completeTextViaOpenAICompat({ user: "hi" }, { ...target, slug: "openai/gpt-x" });
    assert.equal(text, "one-shot ok", "one-shot completion returns content");
    assert.equal(mock.getLast().stream, false, "stream=false for completeText");
    assert.equal(mock.getLast().model, "openai/gpt-x", "completeText sends slug");
    log("ok: one-shot completion");

    assert.equal(openrouter.openrouterSlug("claude-opus-4-7"), "anthropic/claude-opus-4-7", "openrouter slug: claude→anthropic");
    assert.equal(openrouter.openrouterSlug("gpt-5.5"), "openai/gpt-5.5", "openrouter slug: gpt→openai");
    assert.equal(openrouter.openrouterSlug("gemini-3-flash-preview"), "google/gemini-3-flash-preview", "openrouter slug: gemini→google");
    assert.equal(openrouter.openrouterConfigured({ openrouter: "k" }), true, "openrouterConfigured true with key");
    assert.equal(openrouter.openrouterConfigured({}), false, "openrouterConfigured false without key");
    log("ok: OpenRouter slug mapping + config detection");

    log("");
    log("RESULT: PASS — shared OpenAI-compat core + OpenRouter adapter verified");
  } finally {
    mock.server.close();
  }
}

main().then(() => process.exit(0)).catch((e) => { console.error("[compat-test] FAILED:", e.message); process.exit(1); });
