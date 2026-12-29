import test from "node:test";
import assert from "node:assert/strict";
import { getConnections, getResolvedFallbackList, getTaskPick } from "./providerConfig.js";
import { getDebugLogEntries } from "../../runtime/debugLog.js";
import { parseOpenHistoriaSettings, applyOpenHistoriaSettings } from "../../runtime/openHistoriaSettings.js";

const raw = `-- Settings when this file was saved --
Sound:
  Sound effects: off
AI:
  Fallback list: 4 entries
  Entry 1: Work (Gemini)
  Model: gemini-3.5-flash-lite
  API key: set
  Custom parameters: set (12 characters)
  Structured output: json_schema
  Status: ready
  Entry 2: Work (Gemini)
  Model: gemini-3.5-flash
  API key: never-read-this
  Structured output: auto
  Entry 3: Lab (OpenAI Compatible)
  Model: local
  API key: not set
  Endpoint: gateway.example
  Strict tool schema: on
  Entry 4: Tool (Your own Agent)
  Model: hidden
  Time skip model: gemini-3.5-flash (Work)
  Auto time skip model: gemini-3.5-flash-lite (Work)`;
const store = new Map();
test.beforeEach(() => {
    store.clear();
    globalThis.localStorage = {
        getItem: key => store.get(key) ?? null,
        setItem: (key, value) => store.set(key, String(value)),
        removeItem: key => store.delete(key),
        key: i => [...store.keys()][i] ?? null,
        get length() { return store.size; },
    };
});
test.afterEach(() => { delete globalThis.localStorage; });

const options = () => ({
    selected: new Set(["audio_sound_effects"]),
    targets: [{ id: 1, endpoint: "" }, { id: 2, endpoint: "https://gateway.example/v1" }],
    keys: new Map([[1, { value: "private-dummy", endpoint: "" }]]),
});

test("preview is read-only and untrusted key fields, agent configuration and custom parameters do not survive", () => {
    const report = parseOpenHistoriaSettings(raw, "main");
    assert.equal(store.size, 0);
    assert.deepEqual(report.connections.map(c => c.provider), ["gemini", "openai-compatible"]);
    assert.equal(report.skippedModels, 1);
    assert.equal(report.entries.length, 3);
    assert.equal(report.picks.length, 2);
    assert.doesNotMatch(JSON.stringify(report), /never-read|apiKey|hidden|customParams/i);
    applyOpenHistoriaSettings(report, options());
    assert.ok(getConnections().every(c => !c.apiKey && !c.customParams));
    assert.equal(store.get("audio_sound_effects"), "0");
});

test("Beta appends ordered entries and maps tasks to new ids while preserving local keys and picks", () => {
    getConnections();
    const before = getResolvedFallbackList();
    const initial = getConnections();
    initial[0].apiKey = "retained-key";
    store.set("ai_connections", JSON.stringify(initial));
    store.set("ai_task_picks", JSON.stringify({ autoJumpForward: before[0].id }));
    const report = parseOpenHistoriaSettings(raw, "beta");
    const result = applyOpenHistoriaSettings(report, { ...options(), includeKeys: true });
    assert.equal(result.added, 2);
    const list = getResolvedFallbackList().slice(before.length);
    assert.deepEqual(list.map(i => i.model), ["gemini-3.5-flash-lite", "gemini-3.5-flash", "local"]);
    assert.equal(list[0].connectionName, "OH Beta / Work");
    assert.equal(list[0].connectionId, list[1].connectionId);
    assert.equal(list[0].structuredMode, "json_schema");
    assert.equal(list[1].apiKey, "private-dummy");
    assert.equal(list[2].toolStrict, true);
    assert.equal(list[2].apiKey, "");
    assert.equal(getTaskPick("jumpForward"), list[1].id);
    assert.equal(getTaskPick("autoJumpForward"), before[0].id);
    assert.equal(getConnections()[0].apiKey, "retained-key");
    assert.equal(applyOpenHistoriaSettings(report, options()).skipped, 2);
    assert.equal(getConnections().length, initial.length + 2);
    assert.doesNotMatch(JSON.stringify(getDebugLogEntries()), /private-dummy|retained-key/);
});

test("credentials cannot follow an edited endpoint and ordinary settings alone never initialize AI", () => {
    const report = parseOpenHistoriaSettings(raw, "main");
    const opts = options();
    opts.keys.set(2, { endpoint: "https://gateway.example/other", value: "dummy" });
    assert.throws(() => applyOpenHistoriaSettings(report, { ...opts, includeKeys: true }));
    assert.equal(store.size, 0);
    applyOpenHistoriaSettings(report, { selected: opts.selected });
    assert.deepEqual([...store.keys()], ["audio_sound_effects"]);
});

test("failed connection writes restore preferences, local models and assignments", () => {
    getConnections();
    const before = new Map(store);
    globalThis.localStorage.setItem = (key, value) => {
        if (key === "ai_connections") throw new Error("quota");
        store.set(key, String(value));
    };
    const report = parseOpenHistoriaSettings(raw, "main");
    assert.throws(() => applyOpenHistoriaSettings(report, options()), /quota/);
    assert.deepEqual(store, before);
    store.set("ai_connections", "{");
    assert.throws(() => applyOpenHistoriaSettings(report, options()));
    assert.equal(store.get("ai_connections"), "{");
    assert.equal(store.has("audio_sound_effects"), false);
});
