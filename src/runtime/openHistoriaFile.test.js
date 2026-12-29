import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import { readOpenHistoriaFile, readOpenHistoriaKeys } from "./openHistoriaFile.js";

const report = "-- Settings when this file was saved --\nSound:\n  Sound effects: off\n";
const zipFile = async zip => new File([await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" })], "Game.ZIP");
test("a game archive contributes only its root settings.txt", async () => {
    const zip = new JSZip();
    zip.file("settings.txt", report);
    zip.file("game.json", "not even JSON");
    zip.file("api_keys.json", "unrelated");
    zip.file("nested/settings.txt", "wrong");
    assert.equal(await readOpenHistoriaFile(await zipFile(zip)), report);
    assert.equal(await readOpenHistoriaFile(new File([report], "settings.txt")), report);
});

test("missing, oversized, malformed and path-traversing archives are rejected", async () => {
    for (const zip of [new JSZip(), new JSZip().file("../settings.txt", report),
        new JSZip().file("settings.txt", "a".repeat(262145))]) {
        await assert.rejects(readOpenHistoriaFile(await zipFile(zip)));
    }
    await assert.rejects(readOpenHistoriaFile(new File(["x"], "invalid.zip")));
    await assert.rejects(readOpenHistoriaFile(new File(["x"], "connections.json")));
    await assert.rejects(readOpenHistoriaFile({ name: "log.txt", size: 8388609 }));
});

test("optional keys require an unambiguous exact connection identity and full URL", async () => {
    const target = { provider: "openai-compatible", name: "Home", endpoint: "https://example.test/v1", id: 5 };
    const row = { ...target, apiKey: "dummy" };
    const json = rows => new File([JSON.stringify({ ai_connections: rows })], "connections.json");
    assert.deepEqual(await readOpenHistoriaKeys(json([row]), [target]), new Map([[5, "dummy"]]));
    for (const rows of [[row, row], [{ ...row, name: "Other" }], [{ ...row, endpoint: "https://example.test" }],
        [{ ...row, provider: "openai" }], [{ ...row, apiKey: "set" }], [{ ...row, apiKey: "a\nb" }]]) {
        await assert.rejects(readOpenHistoriaKeys(json(rows), [target]));
    }
    await assert.rejects(readOpenHistoriaKeys(new File(["{bad"], "keys.json"), [target]), /Unsupported/);
});
