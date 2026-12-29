import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const require = createRequire(import.meta.url);
function bundle(path, web) {
    const { outputFiles } = buildSync({
        entryPoints: [fileURLToPath(new URL(path, import.meta.url))],
        bundle: true, external: ["react", "react-dom"], format: "cjs", platform: "node",
        loader: { ".css": "empty" }, write: false,
        define: { "import.meta": "{}", "import.meta.env": JSON.stringify(web ?
            { VITE_ERAFIELD_PRIVATE_WEB: "1" } : { VITE_ERAFIELD_PRIVATE_DESKTOP: "1" }) },
    });
    const module = { exports: {} };
    new Function("module", "exports", "require", outputFiles[0].text)(module, module.exports, require);
    return module.exports;
}

test("first setup offers import without mounting a file or key input on page load", () => {
    const setup = bundle("./FirstSetup.jsx", false).default;
    const html = renderToStaticMarkup(React.createElement(setup));
    assert.match(html, /Choose your language/);
    assert.match(html, /Import from OpenHistoria/);
    assert.doesNotMatch(html, /type="(?:password|file)"/);
});

test("browser imports keep credentials out of persistent storage", () => {
    const store = new Map();
    const settings = bundle("../../runtime/openHistoriaSettings.js", true);
    globalThis.localStorage = {
        getItem: key => store.get(key) ?? null,
        setItem: (key, value) => store.set(key, String(value)),
        removeItem: key => store.delete(key),
        key: i => [...store.keys()][i] ?? null,
        get length() { return store.size; },
    };
    try {
        const report = settings.parseOpenHistoriaSettings([
            "-- Settings when this file was saved --", "AI:", "  Entry 1: Work (Gemini)",
            "  Model: gemini-3.5-flash", "  API key: set",
        ].join("\n"), "main");
        const result = settings.applyOpenHistoriaSettings(report, {
            selected: new Set(), targets: [{ id: 1, endpoint: "" }], includeKeys: true,
            keys: new Map([[1, { value: "private-dummy", endpoint: "" }]]),
        });
        assert.equal(result.added, 1);
        assert.doesNotMatch(JSON.stringify([...store]), /private-dummy/);
        const row = JSON.parse(store.get("ai_connections")).find(c => c.name === "OH Main / Work");
        assert.equal(row.apiKey, "");
        assert.equal(row.playKeyRequired, true);
    } finally { delete globalThis.localStorage; }
});
