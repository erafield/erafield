import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { buildSync } from "esbuild";
import { createPrivateNetworkPolicy, ORIGIN } from "./erafieldNetworkPolicy.js";
import { sanitizeRelayHeaders } from "./security.js";

// Exercise the renderer entry itself, including both Gemini streaming paths.
// The only transport in the fixture is an in-memory fetch.
const policy = createPrivateNetworkPolicy(null, { configuredProviders: true });
const model = "gemini-3.1-flash-lite";
const key = "synthetic-gemini-key";
const target = "https://generativelanguage.googleapis.com/v1beta/models/" + model;
const entry = new URL("../src/Game/AI/main.jsx", import.meta.url);
const bundles = new Map();
function bundle(desktop, play) {
    const mode = play ? 'play' : desktop;
    if (bundles.has(mode)) return bundles.get(mode);
    const source = readFileSync(entry, "utf8") + "\nexport { callGemini };";
    const { outputFiles } = buildSync({
        stdin: { contents: source, resolveDir: fileURLToPath(new URL(".", entry)), loader: "jsx" },
        platform: "node", format: "cjs", bundle: true, write: false, jsx: "automatic",
        define: { "import.meta.env": JSON.stringify({ VITE_ERAFIELD_PRIVATE_DESKTOP: desktop, VITE_ERAFIELD_PRIVATE_WEB: play }) },
        logLevel: "silent",
    });
    bundles.set(mode, outputFiles[0].text);
    return outputFiles[0].text;
}

function renderer(desktop, play = false) {
    const mod = { exports: {} };
    const env = { origin: ORIGIN };
    const calls = [];
    const fetch = (url, init) => {
        calls.push({ url, init });
        if (desktop && !policy.allowsRendererRequest({ url: new URL(url, env.origin).href, method: init.method, resourceType: "xhr" })) {
            throw new TypeError("Failed to fetch");
        }
        return env.reply(url, init);
    };
    // Install the window after module initialization so no client boot hooks run.
    const init = new Function("module", "require", "fetch", "env",
        "let window;\n" + bundle(desktop, play) + "\nwindow = {location: env};");
    init(mod, createRequire(entry), fetch, env);
    const run = (options = {}) => mod.exports.callGemini("fixture", [{ role: "user", parts: [{ text: "advance" }] }], {
        entrySettings: { model, apiKey: key }, taskKey: "autoJumpForward", reasoningEnabled: false,
        retries: 1, ...options,
    });
    return { env, calls, run };
}

function answer(stream) {
    const frame = JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text: "ok" }] }, finishReason: "STOP" }] });
    return new Response(stream ? "data: " + frame + "\n\n" : frame,
        { headers: { "content-type": stream ? "text/event-stream" : "application/json" } });
}

test("desktop Gemini sends a skip through the configured relay once", async () => {
    const { env, calls, run } = renderer(true);
    env.reply = () => answer(true);
    const events = [];
    const signal = new AbortController().signal;
    const result = await run({ signal, tool: { name: "autoJumpForward", description: "advance", schema: { type: "object" } },
        onTransport: e => events.push(e) });
    assert.equal(result.rawText, "ok");
    assert.equal(calls.length, 1);
    const [{ url, init }] = calls;
    assert.equal(url, "/api/ai/relay");
    assert.equal(init.method, "POST");
    assert.equal(init.signal, signal);
    const body = JSON.parse(init.body);
    assert.equal(body.url, target + ":streamGenerateContent?alt=sse");
    assert.equal(policy.allowsProvider(body.url, body.method), true);
    assert.equal(sanitizeRelayHeaders(body.headers)["x-goog-api-key"], key);
    assert.equal(body.payload.system_instruction.parts[0].text, "fixture");
    assert.equal(body.payload.contents[0].parts[0].text, "advance");
    assert.equal(events[0].route, "relay");
    assert.equal(events[0].streamRequested, true);
    assert.ok(!JSON.stringify(events).includes(key));
});

test("desktop advisor streams and buffered or paced answers all use the same local route", async () => {
    const { env, calls, run } = renderer("1");
    const chunks = [];
    env.reply = () => answer(true);
    assert.equal(await run({ taskKey: "advisor", onChunk: chunk => chunks.push(chunk) }), "ok");
    assert.equal(chunks.join(""), "ok");
    env.reply = () => answer(false);
    assert.equal(await run({ taskKey: "summary" }), "ok");
    const events = [];
    assert.equal(await run({ taskKey: "politicalWorldGeneration", onTransport: e => events.push(e) }), "ok");
    assert.equal(events.filter(e => e.stage === "send" && e.route === "relay").length, 1);
    assert.deepEqual(calls.map(c => c.url), Array(3).fill("/api/ai/relay"));
    const bodies = calls.map(c => JSON.parse(c.init.body));
    assert.deepEqual(bodies.map(b => b.url), [target + ":streamGenerateContent?alt=sse",
        target + ":generateContent", target + ":generateContent"]);
    for (const body of bodies) assert.equal(body.headers["x-goog-api-key"], key);
});

test("desktop refuses a foreign origin and never retries a refused relay directly", async () => {
    const { env, calls, run } = renderer(true);
    env.origin = "https://example.invalid";
    await assert.rejects(run(), /requires the local erafield server/);
    assert.equal(calls.length, 0);
    env.origin = ORIGIN;
    env.reply = () => new Response("{}", { status: 403, headers: { "X-OH-Relay": "refused" } });
    await assert.rejects(run(), /Local AI relay refused/);
    assert.deepEqual(calls.map(c => c.url), ["/api/ai/relay"]);
});

test("cancelling a desktop request aborts the same relay call", async () => {
    const { env, calls, run } = renderer(true);
    const controller = new AbortController();
    env.reply = (_, init) => {
        controller.abort();
        init.signal.throwIfAborted();
    };
    await assert.rejects(run({ signal: controller.signal }), { name: "AbortError" });
    assert.deepEqual(calls.map(c => c.url), ["/api/ai/relay"]);
});

test("ordinary web Gemini retains its direct provider route", async () => {
    const { env, calls, run } = renderer(false);
    env.reply = () => answer(false);
    assert.equal(await run(), "ok");
    assert.deepEqual(calls.map(c => c.url), [target + ":generateContent?key=" + key]);
    assert.equal(JSON.parse(calls[0].init.body).system_instruction.parts[0].text, "fixture");
});

test("/play Gemini uses the browser transport and keeps keys out of URLs for skips, advisors and buffered replies", async () => {
    const { env, calls, run } = renderer(false, true);
    env.origin = "https://erafield.net";
    env.reply = () => answer(true);
    const skip = await run({ tool: { name: "autoJumpForward", description: "advance", schema: { type: "object" } } });
    assert.equal(skip.rawText, "ok");
    assert.equal(await run({ taskKey: "advisor", onChunk: () => {} }), "ok");
    env.reply = () => answer(false);
    assert.equal(await run({ taskKey: "summary" }), "ok");
    assert.equal(await run({ taskKey: "politicalWorldGeneration" }), "ok");
    const stream = target + ":streamGenerateContent?alt=sse";
    const buffered = target + ":generateContent";
    assert.deepEqual(calls.map(c => c.url), [stream, stream, buffered, buffered]);
    for (const { init } of calls) {
        assert.equal(init.headers.get("x-goog-api-key"), key);
        assert.equal(init.credentials, "omit");
        assert.equal(init.redirect, "error");
        assert.ok(!init.body.includes(key));
    }
});
