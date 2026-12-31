/*! erafield | Ground equipment designer checks. AGPL-3.0-or-later. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { withWarSettings } from "./scenarioWarSettings.js";
import { normalizeGroundRules } from "../../runtime/fronts/groundEquipment.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const require = createRequire(join(root, "package.json"));
const { buildSync } = require("esbuild");
const { renderToStaticMarkup } = require("react-dom/server");
const { createElement } = require("react");
const build = buildSync({
  stdin: { contents: 'export {default as Editor, changeGroundCategory as edit} from "./src/Game/GameUI/GroundEquipmentEditor.jsx";' +
    'export {default as Rules} from "./src/Game/GameUI/DesignerWarfareRules.jsx";',
    resolveDir: root }, write: false, bundle: true, platform: "node", format: "cjs",
  packages: "external", jsx: "automatic", loader: { ".css": "empty" }, logLevel: "error",
  define: { "import.meta.env": JSON.stringify({ BASE_URL: "/", PROD: true }) },
});
const mod = { exports: {} };
new Function("module", "exports", "require", build.outputFiles[0].text)(mod, mod.exports, require);
const { Editor, edit } = mod.exports;
const template = { stock: 0, infantry: "", armour: 30, artillery: "" };
const initial = normalizeGroundRules([
  { owner: "West", stock: { transport: 44 }, templates: { infantry: { transport: 7 }, artillery: { transport: 3 } } },
  { owner: "East", stock: { airDefence: 0 }, templates: { armour: { airDefence: 2 } } },
]);
const render = (rows, busy = false) => renderToStaticMarkup(createElement(Editor, {
  settings: { groundEquipment: rows }, patch: () => {}, flags: () => "", busy,
  countries: [{ code: "West", name: "Western" }, { code: "East", name: "Eastern" }],
}));

test("country edits preserve other classes, unknown quantities, zero stock and unrelated scenario settings", () => {
  const prior = structuredClone(initial);
  const added = edit(initial, "west", "armour", template);
  assert.deepEqual(initial, prior);
  assert.equal(added.length, 2);
  assert.deepEqual(added[1], prior[1]);
  assert.deepEqual(added[0].stock, { armour: 0, transport: 44 });
  assert.deepEqual(added[0].templates, { infantry: { transport: 7 }, armour: { armour: 30 }, artillery: { transport: 3 } });
  const scenario = withWarSettings({ mechanics: { air: false } }, { groundEquipment: added });
  assert.deepEqual(scenario.groundEquipment, added);
  assert.equal(scenario.mechanics.air, false);
  assert.deepEqual(edit(added, "West", "armour", null), initial);
  assert.deepEqual(edit(initial, "West", "transport", null), [initial[1]]);
  assert.equal(withWarSettings({ groundEquipment: initial }, { groundEquipment: [] }), null);
});

test("incomplete or invalid edits leave the accepted rule untouched", () => {
  for (const invalid of [{ stock: "" }, { stock: -1 }, { stock: 100000001 }, { armour: 0 }, { armour: 10001 }, { infantry: 1.5 }]) {
    assert.equal(edit(initial, "West", "armour", { ...template, ...invalid }), null);
  }
  assert.equal(edit(initial, "", "armour", template), null);
  assert.equal(edit(initial, "West", "unknown", template), null);
  const added = edit(initial, "South", "artillery", { ...template, stock: 100000000, infantry: 10000 });
  assert.equal(added[2].stock.artillery, 100000000);
  assert.equal(added[2].templates.infantry.artillery, 10000);
});

test("designer renders loaded counts, blank values, accessible controls and busy state", () => {
  const empty = render([]);
  assert.match(empty, /Ground equipment/);
  assert.doesNotMatch(empty, /type="number"/);
  const populated = render(initial);
  assert.match(populated, /Western/);
  assert.match(populated, /Transport · Starting stock/);
  assert.match(populated, /value="44"/);
  assert.match(populated, /value="7"/);
  assert.match(populated, /value="3"/);
  assert.equal((populated.match(/type="number"/g) ?? []).length, 4);
  assert.match(render([initial[1]]), /value="0"/);
  const locked = render(initial, true);
  assert.equal((locked.match(/<input[^>]*disabled/g) ?? []).length, 4);
});

test("the active warfare rules workspace renders the editor inside the shared draft", () => {
  const tree = createElement(mod.exports.Rules, {
    value: { groundEquipment: initial }, gameDate: "2026-01-01", onChange: () => {},
    countries: [{ code: "West", name: "Western" }], details: null, busy: false,
  });
  const html = renderToStaticMarkup(tree);
  assert.match(html, /Equipment by era.*Ground equipment.*Transport · Starting stock.*Save scenario/s);
});
