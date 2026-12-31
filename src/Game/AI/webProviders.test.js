// Real browser build flags and game entry points, synthetic provider replies.
// Network isolation, worker transport and the release gate have separate suites.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const require = createRequire(import.meta.url);
const bundle = buildSync({
    stdin: {
        contents: 'export * from "./src/Game/AI/providerConfig.js"; export { callAI, restoreAIBatch, retrieveAIBatch } from "./src/Game/AI/main.jsx";',
        resolveDir: root,
    },
    bundle: true, platform: "node", format: "cjs", write: false, logLevel: "error",
    loader: { ".js": "jsx", ".jsx": "jsx" }, jsx: "automatic", external: ["react", "react-dom"],
    define: { "import.meta.env": JSON.stringify({
        BASE_URL: "/play/", MODE: "test", VITE_ERAFIELD_PRIVATE_WEB: true,
        VITE_ERAFIELD_CONNECTED_RELEASE: true, VITE_OH_WEB: true,
    }) },
}).outputFiles[0].text;

function game(t, send) {
    const values = new Map();
    const storage = {
        get length() { return values.size; }, key: i => [...values.keys()][i] ?? null,
        getItem: k => values.get(k) ?? null, setItem: (k,v) => values.set(k, String(v)),
        removeItem: k => values.delete(k),
    };
    const location = new URL("https://erafield.net/play/");
    const window = {
        location, localStorage: storage, addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
        matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    };
    const mocks = { localStorage: storage, location, window, fetch: send };
    for (const [name, value] of Object.entries(mocks)) {
        const previous = Object.getOwnPropertyDescriptor(globalThis, name);
        Object.defineProperty(globalThis, name, { value, writable: true, configurable: true });
        t.after(() => previous ? Object.defineProperty(globalThis, name, previous) : delete globalThis[name]);
    }
    const module = { exports: {} };
    new Function("require", "module", "exports", bundle)(require, module, module.exports);
    return { ...module.exports, persisted: () => JSON.stringify([...values]) };
}

const compatible = "openai-compatible";
const ollama = "http://localhost:11434";
const router = "https://openrouter.ai/api/v1";
const secret = "synthetic-token-for-this-tab";
const ask = g => g.callAI("Synthetic system.", [{ role: "user", parts: [{ text: "Hello." }] }], {});

test("discovery uses the selected protocol, keeps native URLs fixed and never persists a draft", async t => {
    const sent = [];
    const g = game(t, async (url, init) => {
        sent.push({ url, ...init });
        return Response.json({ data: [{ id: "embedding" }, null, { id: "llama3.2" }, { id: secret }, { id: "llama3.2" }] });
    });
    const before = g.persisted();
    for (const [provider, endpoint, expected, header] of [
        [compatible, "https://openrouter.ai", router, "Bearer " + secret],
        ["openai", "https://ignored.test", "https://api.openai.com/v1", "Bearer " + secret],
        ["anthropic", "https://ignored.test", "https://api.anthropic.com/v1", secret],
        ["anthropic-compatible", "https://gateway.test/Claude/v1/", "https://gateway.test/Claude/v1", secret],
    ]) {
        assert.deepEqual(await g.discoverPlayModels({ provider, endpoint, apiKey: secret }), ["llama3.2", "embedding"]);
        const { url, headers, method, credentials, redirect } = sent.at(-1);
        assert.equal(url, expected + "/models");
        assert.deepEqual([method, credentials, redirect], ["GET", "omit", "error"]);
        const anthropic = provider.startsWith("anthropic");
        assert.equal(headers.get(anthropic ? "x-api-key" : "authorization"), header);
        assert.equal(headers.has(anthropic ? "authorization" : "x-api-key"), false);
        assert.equal(headers.has("anthropic-version"), anthropic);
        assert.equal(headers.has("anthropic-dangerous-direct-browser-access"), provider === "anthropic");
    }
    assert.equal(g.persisted(), before);
});

test("blocked URLs, missing keys, bad model lists and cancellation do not send a generation", async t => {
    let calls = 0;
    const g = game(t, async (url, init) => {
        calls++;
        assert.equal(init.method, "GET");
        if (calls === 1) return Response.json({ data: {} });
        if (calls === 2) return new Response(secret, { status: 401 });
        return new Promise((resolve, reject) => {
            init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true });
        });
    });
    const read = options => g.discoverPlayModels({ provider: compatible, endpoint: ollama, ...options });
    await assert.rejects(read({ endpoint: router }), /API key/);
    await assert.rejects(read({ endpoint: "https://erafield.net/api", apiKey: secret }));
    await assert.rejects(read({ provider: "gemini", apiKey: secret }));
    await assert.rejects(read({ signal: AbortSignal.abort() }), { name: "AbortError" });
    assert.equal(calls, 0);
    await assert.rejects(read(), /No models/);
    await assert.rejects(read(), error => /401/.test(error.message) && !error.message.includes(secret));
    const controller = new AbortController();
    const pending = read({ signal: controller.signal });
    controller.abort();
    await assert.rejects(pending, { name: "AbortError" });
    assert.equal(calls, 3);
});

test("anonymous local setup clears the old key and can still use the same connection", t => {
    const g = game(t, () => { throw new Error("Setup cannot initiate a provider request."); });
    const spec = { provider: compatible, endpoint: ollama, name: "Local Ollama" };
    const first = g.applyQuickAiSetup({ ...spec, apiKey: secret });
    assert.equal(g.getResolvedFallbackList()[0].connectionName, spec.name);
    assert.equal(g.getResolvedFallbackList()[0].apiKey, secret);
    assert(!g.persisted().includes(secret));
    assert.deepEqual(g.applyQuickAiSetup({ ...spec, endpoint: ollama + "/v1/" }), first);
    assert.equal(g.getResolvedFallbackList()[0].apiKey, "");
    assert.equal(g.getResolvedFallbackList()[0].playKeyRequired, false);
    assert(g.isFallbackListConfigured());
    assert.throws(() => g.applyQuickAiSetup({ ...spec, endpoint: router }), /API key/);
    assert.throws(() => g.applyQuickAiSetup({ ...spec, provider: "unknown", apiKey: secret }));
});

test("blank model discovery follows the edited endpoint, including a real game stream", async t => {
    const calls = [];
    const g = game(t, async (url, init) => {
        if (url.startsWith("/")) return Response.json({});
        const model = url.startsWith(ollama) ? "llama3.2" : "qwen3";
        calls.push([url, init.method, init.headers.get("authorization")]);
        if (init.method === "GET") return Response.json({ data: [{ id: "embedding" }, { id: model }] });
        const body = JSON.parse(init.body);
        assert.equal(body.model, model);
        assert.equal(body.stream, true);
        return new Response('data: {"choices":[{"index":0,"delta":{"content":"Test answer."},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
            { headers: { "content-type": "text/event-stream" } });
    });
    const { connectionId } = g.applyQuickAiSetup({ provider: compatible, endpoint: ollama });
    assert.match(JSON.stringify(await ask(g)), /Test answer/);
    g.updateConnection(connectionId, { endpoint: "https://openrouter.ai", apiKey: secret });
    assert.match(JSON.stringify(await ask(g)), /Test answer/);
    assert.deepEqual(calls, [
        [ollama + "/v1/models", "GET", null], [ollama + "/v1/chat/completions", "POST", null],
        [router + "/models", "GET", "Bearer " + secret], [router + "/chat/completions", "POST", "Bearer " + secret],
    ]);
    assert(!g.persisted().includes(secret));
});

test("game calls keep native endpoints fixed and send only the chosen protocol's headers", async t => {
    const calls = [];
    const g = game(t, async (url, init) => {
        if (url.startsWith("/")) return Response.json({});
        calls.push({ url, headers: init.headers, model: JSON.parse(init.body).model });
        return Response.json(url.endsWith("/messages")
            ? { content: [{ type: "text", text: "Test reply." }], stop_reason: "end_turn" }
            : { choices: [{ message: { content: "Test reply." }, finish_reason: "stop" }] });
    });
    const native = "https://api.anthropic.com/v1/messages";
    for (const [provider, endpoint, expected, model, apiKey] of [
        ["openai", "https://ignored.test", "https://api.openai.com/v1/chat/completions", "gpt-fixture", "openai-key-fixture"],
        ["anthropic", "https://ignored.test", native, "claude-native", "native-key-fixture"],
        ["anthropic-compatible", "https://custom.test/Claude/v1/", "https://custom.test/Claude/v1/messages", "claude-test", "custom-key-fixture"],
        ["anthropic-compatible", "http://127.0.0.1:1234", "http://127.0.0.1:1234/v1/messages", "local-test", ""],
    ]) {
        g.applyQuickAiSetup({ provider, endpoint, apiKey, model });
        assert.match(JSON.stringify(await ask(g)), /Test reply/);
        const call = calls.at(-1);
        assert.equal(call.url, expected);
        assert.equal(call.model, model);
        assert.equal(call.headers.get("authorization"), provider === "openai" ? "Bearer " + apiKey : null);
        assert.equal(call.headers.get("x-api-key"), provider !== "openai" && apiKey ? apiKey : null);
        assert.equal(call.headers.has("anthropic-dangerous-direct-browser-access"), expected === native);
    }
    assert.equal(calls.length, 4);
    assert(!g.persisted().includes("-key-fixture"));
});

test("Ollama rejects automatic thinking once per model, user requests never get silently rewritten", async t => {
    const calls = [];
    const g = game(t, async (url, init) => {
        if (url.startsWith("/")) return Response.json({});
        const body = JSON.parse(init.body);
        calls.push(body);
        if (body.reasoning_effort || body.enable_thinking)
            return Response.json({ error: { message: '"qwen2.5:0.5b" does not support thinking' } }, { status: 400 });
        return Response.json({ choices: [{ message: { content: "Riga" }, finish_reason: "stop" }] });
    });
    const { connectionId } = g.applyQuickAiSetup({ provider: compatible, endpoint: ollama, model: "qwen2.5:0.5b" });
    assert.match(JSON.stringify(await ask(g)), /Riga/);
    assert.match(JSON.stringify(await ask(g)), /Riga/);
    assert.deepEqual(calls.map(c => [c.reasoning_effort, c.enable_thinking]), [
        ["medium", true], [undefined, undefined], [undefined, undefined],
    ]);
    g.updateConnection(connectionId, { customParams: '{"reasoning_effort":"high"}' });
    await assert.rejects(ask(g), /does not support thinking/);
    assert.equal(calls.length, 4);
    assert.equal(calls[3].reasoning_effort, "high");
    assert.equal(calls[3].enable_thinking, undefined);
});

test("Anthropic batch credentials stay on the original job and unsuccessful reads release their stream", async t => {
    const endpoint = "https://api.anthropic.com/v1/messages/batches/msgbatch_qa";
    const requests = [];
    let cancelled = 0;
    const g = game(t, async url => {
        requests.push(url);
        if (requests.length === 1)
            return Response.json({ processing_status: "ended", results_url: endpoint + "_wrong/results" });
        if (requests.length === 2)
            return Response.json({ processing_status: "ended", results_url: endpoint + "/results" });
        return new Response(new ReadableStream({ cancel() { cancelled++; } }), { status: requests.length === 3 ? 503 : 404 });
    });
    const { connectionId } = g.applyQuickAiSetup({ provider: "anthropic", apiKey: secret });
    const restore = id => g.restoreAIBatch(id, { connectionId, batchId: "msgbatch_qa" });
    assert(restore("a"));
    assert.equal((await g.retrieveAIBatch("a")).status, "failed");
    assert.deepEqual(requests, [endpoint]);
    assert(restore("b"));
    assert.equal((await g.retrieveAIBatch("b")).status, "pending");
    assert.equal((await g.retrieveAIBatch("b")).status, "failed");
    // Propagate cancellation through the credential redaction transforms.
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(cancelled, 2);
    assert.deepEqual(requests, [endpoint, endpoint, endpoint + "/results", endpoint]);
});
