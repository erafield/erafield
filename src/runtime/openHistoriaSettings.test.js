import test from "node:test";
import assert from "node:assert/strict";
import { parseOpenHistoriaSettings, applyOpenHistoriaSettings, acceptsEndpoint } from "./openHistoriaSettings.js";
import { getMapSettingValue, MAP_SETTING_KEYS as M } from "./mapSettings.js";

const header = "-- Settings when this file was saved --\n";
const settings = header + `Display:
  UI language: German
  AI chat language: Latvian
  Translate with my AI: on
  Fullscreen: on
  Reduce motion: on
Sound:
  Sound effects: off
Privacy:
  Show what I am playing on Discord: on
Map:
  Label font: Montserrat
  Show detailed maps: off
  3D Globe: on
  3D Terrain: off
  Hide country labels: on
  Seasons and weather: on
  Weather effects: off
  Disable idle globe rotation: off
AI:
  Model reasoning: off
  Limit AI generation: on
  Generate long time skips in segments: on
  Show time skip events as they are written: on
  Stop when my events fail: off
  Batch background AI tasks: on
  Record AI telemetry: on
AI requests:
  My key has no request limit: on
Network:
  Let other devices connect: on
Diagnostics:
  Keep a diagnostics log: on`;
const values = report => Object.fromEntries(report.changes.map(c => [c.key, c.value]));

test("Main reads only the settings block in a diagnostics log and whitelists settings", () => {
    const log = "OPEN HISTORIA — DIAGNOSTICS LOG\nGenerated: today\n\n" + settings +
        "\n\n-- Log (oldest first) --\nMap:\n  Weather effects: on\n  API key: dummy-secret";
    const report = parseOpenHistoriaSettings("\uFEFF" + log.replaceAll("\n", "\r\n"), "main");
    assert.deepEqual(values(report), {
        ui_language: "de", ai_chat_language: "lv", [M.labelFont]: "Montserrat",
        [M.scenarioTerrain]: "painted", [M.soundEffects]: "0", Globe: "true", Terrain: "false",
        [M.hideCountryLabels]: "1", [M.seasonsWeather]: "1", [M.weatherEffects]: "0",
        [M.disableIdleRotation]: "0", [M.disableEventCamera]: "1", ai_reasoning_enabled: "0",
        [M.limitAiGeneration]: "1", [M.chunkLongJumps]: "1", [M.liveSkipEvents]: "1",
        [M.stopOnPlayerFailures]: "0", [M.batchBackgroundTasks]: "1",
    });
    assert.ok(!JSON.stringify(report).includes("dummy-secret"));
});

test("Beta recognizes the separate camera category, with explicit map settings taking priority", () => {
    const text = settings.replace("Reduce motion: on", "Reduce motion: off (1 of 6 on)\n  Reduce motion: Map camera: on (following the system setting)")
        .replace("German", "Latvian").replace("Montserrat", "unknown").replace("3D Globe: on", "3D Globe: yes");
    const preview = values(parseOpenHistoriaSettings(text, "beta"));
    assert.equal(preview[M.disableEventCamera], "1");
    assert.equal(preview[M.disableIdleRotation], "0");
    assert.equal(preview[M.labelFont], undefined);
    assert.equal(preview.ui_language, undefined);
    assert.equal(preview.Globe, undefined);
    assert.equal(values(parseOpenHistoriaSettings(text, "main"))[M.disableEventCamera], undefined);
});

test("rejects unrelated input, duplicated reports, unknown versions and empty compatible selections", () => {
    for (const input of ["", "random log\n" + settings, settings + "\n" + settings, header + "Map:\n  Label font: url(x)"]) {
        assert.throws(() => parseOpenHistoriaSettings(input, "main"));
    }
    assert.throws(() => parseOpenHistoriaSettings(settings, "nightly"));
    assert.throws(() => applyOpenHistoriaSettings(parseOpenHistoriaSettings(settings, "main"), { selected: new Set() }));
});

test("only explicitly selected switches are changed and errors roll back the batch", () => {
    const saved = new Map([["Globe", "false"], ["another", "retained"], [M.scenarioTerrain, "painted"]]);
    let fail = true;
    globalThis.localStorage = {
        getItem: key => saved.get(key) ?? null, removeItem: key => saved.delete(key),
        setItem(key, value) {
            if (fail && key === "Terrain") throw new Error("quota");
            saved.set(key, value);
        },
    };
    try {
        const report = parseOpenHistoriaSettings(settings.replace("detailed maps: off", "detailed maps: on"), "main");
        const selected = new Set(["Globe", "Terrain", M.scenarioTerrain]);
        assert.throws(() => applyOpenHistoriaSettings(report, { selected }));
        assert.deepEqual([...saved].sort(), [["Globe", "false"], ["another", "retained"], [M.scenarioTerrain, "painted"]].sort());
        fail = false;
        assert.equal(applyOpenHistoriaSettings(report, { selected }).updated, 3);
        assert.equal(getMapSettingValue(M.scenarioTerrain), "");
        assert.deepEqual(Object.fromEntries(saved), { Globe: "true", Terrain: "false", another: "retained" });
    } finally { delete globalThis.localStorage; }
});

test("a host is not an endpoint and must match exactly, with no credentials, query, or remote HTTP", () => {
    const c = { provider: "openai-compatible", host: "gateway.example" };
    for (const url of ["", "http://gateway.example", "https://gateway.example.evil", "https://x@gateway.example",
        "https://gateway.example?a=x", "https://gateway.example#x", "https://gateway.example:8080", "file://gateway.example"]) {
        assert.equal(acceptsEndpoint(c, url), false);
    }
    assert.ok(acceptsEndpoint(c, "https://gateway.example/v1"));
    assert.ok(acceptsEndpoint({ ...c, host: "127.0.0.1:1234" }, "http://127.0.0.1:1234/v1"));
    assert.equal(acceptsEndpoint({ provider: "gemini" }, "https://gateway.example"), false);
});
