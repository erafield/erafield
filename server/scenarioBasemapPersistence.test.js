import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import os from "node:os";
import { execFileSync } from "node:child_process";
import { addBuiltinMap, builtinMapEntry, makeStartingMap, removeMap, scenarioMaps } from "../src/Editor/scenarioMaps.js";
import { buildGameSeed } from "../src/Editor/exportPreset.js";
import { scenarioMapsOfWorld, basemapShownFor } from "../src/runtime/basemapPick.js";
import { normalizeAllowedBasemaps } from "../src/runtime/assets.js";
import { SCENARIO_ATLASES, scenarioAppearance, scenarioAtlas } from "../src/runtime/scenarioAtlases.js";
import { buildPhysicalAtlasStyle } from "../src/Game/Map/physicalAtlas.js";
import { colorEditorRelief } from "../src/Editor/editorRelief.js";

const startOn = (metadata, id) => makeStartingMap(metadata, builtinMapEntry(id).key).patch;
const seedOf = metadata => buildGameSeed({ metadata, features: [], ownerSchema: 4 }, { type: "FeatureCollection", features: [] }).world;

test("all ten offline and seven opt-in styles survive editor, export and game selection", () => {
  const offline = SCENARIO_ATLASES.filter(style => !style.online);
  assert.equal(offline.length, 10);
  assert.equal(SCENARIO_ATLASES.length, 17);
  const patches = new Set();
  for (const { id, label, style, online } of SCENARIO_ATLASES) {
    const doc = startOn({ basemap: "streets", allowedBasemaps: [] }, id);
    const world = JSON.parse(JSON.stringify(seedOf(doc)));
    assert.equal(scenarioMaps(world)[0].builtinId, id);
    const maps = scenarioMapsOfWorld(world);
    const picked = basemapShownFor({ maps });
    assert.equal(picked.builtinId, id);
    assert.equal(picked.name, label);
    assert.equal(basemapShownFor({ maps, gamePick: "streets" }).builtinId, "streets");
    const enabled = scenarioAppearance(id, "imperial-atlas", "bright");
    const disabled = scenarioAppearance(id, "imperial-atlas", "");
    assert.equal(disabled.stream, "");
    if (online || ["streets", "streets-dark", "satellite", "satellite-dark"].includes(style.id)) {
      assert.equal(disabled.reference, online ? "" : style.id);
      assert.equal(enabled.reference, disabled.reference);
      assert.equal(enabled.stream, style.satellite ? "" : style.id);
      assert.equal(scenarioAppearance(id, "", "satellite").stream, style.satellite ? style.id : "");
      assert.equal(disabled.atlas, "imperial-atlas");
      continue;
    }
    assert.deepEqual(enabled, { atlas: style.id, reference: "", stream: "" });
    const terrain = buildPhysicalAtlasStyle(enabled.atlas, "local");
    assert.equal(terrain.metadata?.["erafield:cartography"]?.politicalOpacity, style.relief ? 0.42 : undefined);
    const pixels = new Uint8ClampedArray(256 * 256 * 4);
    for (let i = 0; i < pixels.length; i += 4) pixels[i] = 128;
    colorEditorRelief(pixels, id, 5);
    const color = Buffer.from(pixels.slice(0, 3)).toString("hex");
    assert.equal(color, style.land[0][1].slice(1).toLowerCase());
    patches.add(color);
  }
  assert.equal(patches.size, 6);
});

test("legacy aliases, explicit allow-lists and custom maps retain their meanings", () => {
  for (const id of ["midnight-terrain", "ocean-dark"]) {
    assert.equal(scenarioAtlas(id), undefined);
    assert.deepEqual(scenarioAppearance(id, "slate-atlas", "bright"), { atlas: "slate-atlas", reference: "", stream: "bright" });
    const before = { basemap: id, allowedBasemaps: null };
    const after = addBuiltinMap(before, "ef-" + id).patch;
    assert.equal(after.basemap, id);
    assert.ok(after.allowedBasemaps.includes("ef-" + id));
    assert.equal(removeMap(after, "builtin:ef-" + id).patch.allowedBasemaps, null);
  }
  const custom = { customBackground: { kind: "image", dataUrl: "data:image/png;base64,AA==" } };
  const doc = addBuiltinMap(custom, "ef-ocean-dark").patch;
  assert.equal(scenarioMaps(doc)[0].kind, "image");
  assert.deepEqual(normalizeAllowedBasemaps(["ef-unknown", "ef-ocean-dark"]), ["ef-ocean-dark"]);
  assert.ok(addBuiltinMap(doc, "https://example.invalid").refused);
  assert.equal(scenarioMaps(startOn(doc, "ef-ocean-dark"))[1].kind, "image");
});

test("a saved scenario and a new campaign retain native map IDs across a process restart", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ef-atlas-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const run = script => execFileSync(process.execPath, ["--input-type=module", "-e",
    'import * as store from ' + JSON.stringify(new URL("./libraryStore.js", import.meta.url).href) + ';' + script],
    { encoding: "utf8", env: { ...process.env, OH_DATA_DIR: dir }, stdio: "pipe" });
  const { basemap, allowedBasemaps } = seedOf(startOn({ basemap: "ef-dark", allowedBasemaps: [] }, "ef-slate-atlas"));
  run('store.createScenario({id:"atlas",name:"Atlas"});store.updateScenario("atlas",{worldPatch:' + JSON.stringify({ basemap, allowedBasemaps }) + '});');
  const output = run(`
    const scenario = store.getScenarioDetails("atlas").data.world;
    store.createGame({ id:"atlas-game", name:"Atlas game", scenarioId:"atlas" });
    const game = store.getGameDetails("atlas-game").data.world;
    console.log("@@"+JSON.stringify([scenario,game].map(w=>[w.basemap,w.allowedBasemaps])));
  `);
  assert.deepEqual(JSON.parse(output.slice(output.lastIndexOf("@@") + 2)), [[basemap, allowedBasemaps], [basemap, allowedBasemaps]]);
});

const here = path.dirname(fileURLToPath(import.meta.url));
const libraryBar = fs.readFileSync(
  path.resolve(here, "../src/Game/GameUI/libraryBar.jsx"),
  "utf8",
);
const exporter = fs.readFileSync(
  path.resolve(here, "../src/Editor/exportPreset.js"),
  "utf8",
);
const mapEditor = fs.readFileSync(
  path.resolve(here, "../src/Editor/MapEditor.jsx"),
  "utf8",
);

test("Scenario Workshop exports its currently selected built-in basemap", () => {
  assert.match(exporter, /basemap:\s*doc\.metadata\?\.basemap\s*\|\|\s*null/);
});

test("Scenario Workshop writes the exported basemap into scenario world state", () => {
  assert.match(libraryBar, /basemap:\s*seed\.world\?\.basemap\s*\?\?\s*null/);
});

test("Scenario Workshop refreshes cached scenario details after map save", () => {
  assert.match(
    libraryBar,
    /const savedScenarioDetails = await saveScenario\(scenarioId,\s*\{/,
  );
  assert.match(
    libraryBar,
    /setEditorDetails\(savedScenarioDetails\);/,
  );

  const saveAt = libraryBar.indexOf(
    "const savedScenarioDetails = await saveScenario(scenarioId, {",
  );
  const refreshAt = libraryBar.indexOf(
    "setEditorDetails(savedScenarioDetails);",
    saveAt,
  );
  const assetsAt = libraryBar.indexOf(
    "await uploadScenarioAsset(",
    saveAt,
  );

  assert.ok(saveAt >= 0, "scenario save call missing");
  assert.ok(refreshAt > saveAt, "fresh scenario details must be stored after save");
  assert.ok(assetsAt > refreshAt, "cache refresh should happen before later Workshop work");
});

test("reopening Workshop hydrates from scenario world.basemap", () => {
  assert.match(libraryBar, /basemap:\s*world\.basemap\s*\|\|\s*null/);
  assert.match(
    mapEditor,
    /if \(initialMap\.basemap\) base\.metadata\.basemap = initialMap\.basemap/,
  );
});
