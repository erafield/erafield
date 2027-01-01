/*! erafield | World Tools - Military navigation and role boundaries. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { matchesTool, normalizeShortcuts } from "./worldToolsDirectory.js";

const source = path => readFileSync(new URL(path, import.meta.url), "utf8");
const root = source("./cheats.jsx");
const shell = source("./WorldMilitaryTools.jsx");
const ids = ["ratings", "modifiers", "supply", "equipment", "forces"];

test("the private directory, narrow selector and formation portal expose the same five military tools", () => {
    const list = shell.split("export const militaryTabs = [")[1].split("];")[0];
    assert.deepEqual([...list.matchAll(/\bid: "([a-z]+)"/g)].map(m => m[1]), ids);
    assert.match(root, /tools: PRIVATE_BUILD \? militaryTabs\.map\(t => t\.id\) : \["forces"\]/);
    assert.match(root, /militaryOpen = PRIVATE_BUILD && militaryTabs\.some/);
    assert.match(source("./WorldToolsHome.jsx"), /aria-label="Military tool" value=\{tool\}/);
    assert.match(shell, /data-military-owner=\{owner\}/);
    assert.match(root, /navigateTool\("ratings", target\)/);
    assert.match(root, /PRIVATE_BUILD && field\.key !== "intelligence"/);
    assert.match(root, /militaryDirty\.current/);
});

test("players can search by effect, units or resource and keep existing shortcuts", () => {
    for (const [index, query] of ["military readiness", "unit speed", "reserves", "artillery", "troops"].entries()) {
        assert.ok(matchesTool({ id: ids[index] }, { title: "Military" }, query), query);
    }
    const prefs = normalizeShortcuts({ pins: ["forces", "supply", "modifiers"] }, ids);
    assert.deepEqual(prefs.pins, ["forces", "supply", "modifiers"]);
});
