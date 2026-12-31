/*! erafield | Offline combat report rendering checks. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const require = createRequire(join(root, "package.json"));
const { buildSync } = require("esbuild");
const { renderToStaticMarkup } = require("react-dom/server");
const { createElement } = require("react");
const entry = [
  'export * from "./src/Game/GameUI/warReportLosses.jsx";',
  'export {default as Inventory} from "./src/Game/GameUI/WarInventory.jsx";',
  'export {default as Military} from "./src/Game/GameUI/CountryMilitary.jsx";',
  'export * from "./src/Game/GameUI/WarOverview.jsx";',
  'export {default as Panel} from "./src/Game/GameUI/warReportPanel.jsx";',
].join("\n");
const output = buildSync({
  stdin: { contents: entry, resolveDir: root }, write: false, bundle: true, platform: "node", format: "cjs",
  packages: "external", loader: { ".css": "empty" }, logLevel: "error",
  define: { "import.meta.env": JSON.stringify({ BASE_URL: "/", PROD: true }) },
});
const mod = { exports: {} };
new Function("module", "exports", "require", output.outputFiles[0].text)(mod, mod.exports, require);
const { BattleLosses, WarOverview, Panel, FrontTotals, DailyLosses, Inventory } = mod.exports;
const render = (component, props) => renderToStaticMarkup(createElement(component, props));
const one = { replacements: 4310, destroyed: { armour: 5, drones: 27 }, repaired: { transport: 0 },
  delivered: { airDefence: 12 }, missilesExpended: 8 };
const two = { replacements: 300, destroyed: { armour: 0, aircraft: 9 }, delivered: { transport: 30 } };
const start = "2026-03-01", end = "2026-03-02";
const war = { id: "war-1", sideA: ["Aland"], sideB: ["Borduria"], startedDate: start, status: "active" };

test("contact detail shows both combatants' measured losses and replacements, legacy retains only known values", () => {
  const attacker = { members: war.sideA, count: 1, before: 99, strength: 97, casualties: 538, units: [],
    materiel: { replacements: 23, destroyed: { armour: 4 } } };
  const defender = { ...attacker, members: war.sideB, casualties: 211, materiel: { replacements: 31, destroyed: { armour: 8 } } };
  const html = render(Panel, { record: {}, controls: { reportsVisible: true }, events: [
    { id: "front", attacker, defender, ours: "defender", place: "Field", date: start },
  ], index: 0 });
  assert.equal((html.match(/Equipment lost/g) ?? []).length, 2);
  assert.match(html, /Replacements.*?>23<.*?Armour.*?>4<.*?Replacements.*?>31<.*?Armour.*?>8</s);
  assert.doesNotMatch(html, /Aircraft|Drones|Missiles/);
  const old = render(BattleLosses, { force: { casualties: 7 } });
  assert.match(old, /Casualties.*?>7</);
  assert.doesNotMatch(old, /Replacements|Equipment lost/);
  assert.equal(render(FrontTotals, { record: { asOf: end }, date: start, side: 0 }), "");
});

test("archived overview renders the chosen date, distinguishes unknown from zero and separates spending", () => {
  const frame = (date, materials) => ({ warId: war.id, date, status: war.status, fronts: [{ name: "Coast" }], sides:
    [war.sideA, war.sideB].map((members, i) => ({ members, current: 1245, casualties: 73, materiel: materials[i] })) });
  const world = { wars: [war], warArchive: [{ id: war.id, frames: [frame(start, []), frame(end, [one, two])] }] };
  const show = date => render(WarOverview, { wars: [war], world, country: "Aland", selectedWar: war.id, date });
  assert.doesNotMatch(show(start), /Replacements|Equipment lost|4,310/);
  const seaOnly = { ...frame(end, [one, two]), fronts: [] };
  const operations = render(WarOverview, { wars: [war], country: "Aland", selectedWar: war.id, date: end,
    world: { ...world, warArchive: [{ id: war.id, frames: [seaOnly] }] } });
  assert.match(operations, /data-ef-operations-only/);
  assert.doesNotMatch(operations, /data-ef-war-totals|Replacements|Equipment lost|4,310/);
  const html = show(end);
  assert.match(html, /Replacements.*?>4,310<.*?>300</);
  assert.match(html, /Armour.*?>5<.*?>0</);
  assert.match(html, /Aircraft.*?>–<.*?>9</);
  assert.match(html, /Drones.*?>27<.*?>–</);
  assert.match(html, /Expended.*?Missiles.*?>8<.*?>–</);
  assert.match(html, /Equipment repaired.*?Transport.*?>0</);
  assert.match(html, /Equipment delivered.*?Air defence.*?>12</);
});

test("live equipment shows only the player's dated national stocks and suppresses partial turns", () => {
  const stock = { kind: "armour", owner: "Aland", initial: 400, serviceable: 264, required: 321, stock: 100,
    damaged: 4, destroyed: 32, captured: 7, received: 0, repaired: 0, returned: 0, issued: 300, exposure: 0, seizure: 0,
    repairShare: 0, queue: [["2026-03-04", 4, "war-1", "Coast", start]] };
  const enemy = { ...stock, owner: "Borduria", serviceable: 347, stock: 17 };
  const world = { groundEquipment: { asOf: end, stocks: [enemy, stock] } };
  const game = { country: " ALAND ", gameDate: end, startDate: start, round: 2 };
  const html = render(Inventory, { world, game });
  assert.match(html, /Armour.*?264 \/ 321.*?>100<.*?>4<.*?>32</s);
  const view = { world, date: end, startDate: start, round: 2, viewer: "Aland", country: "Aland" };
  const panel = render(mod.exports.Military, view);
  assert.match(panel, /Issued \/ needed.*?Spare.*?264 \/ 321.*?>100<.*?Shortfall.*?>57<.*?>4<.*?>32</s);
  assert.doesNotMatch(panel, /Borduria|347 \/ 321/);
  assert.doesNotMatch(render(mod.exports.Military, { ...view, date: start }), /264 \/ 321/);
  assert.doesNotMatch(render(mod.exports.Military, { ...view, viewer: "Borduria" }), /Issued \/ needed|264|Spare/);
  assert.doesNotMatch(html, /Borduria|347|Artillery|Transport|Air defence/);
  assert.match(render(Inventory, { world, game: { ...game, country: "Borduria" } }), /347 \/ 321/);
  assert.equal(render(Inventory, { world, game: { ...game, country: "Observer" } }), "");
  assert.equal(render(Inventory, { world, game: { ...game, gameDate: start } }), "");
  assert.equal(render(Inventory, { world: { ...world, battlefields: [{ replay: { until: 1, n: 2 } }] }, game }), "");
  assert.equal(render(Inventory, { world: { groundEquipment: { asOf: end, stocks: [{ ...stock, stock: 101 }] } }, game }), "");
});

test("opening view uses only configured stock totals before issue, never as current holdings", () => {
  const game = { country: "Aland", gameDate: start, startDate: start, round: 1 };
  const world = { warSettings: { groundEquipment: [
    { owner: "Aland", stock: { transport: 9922, artillery: 0 }, templates: { infantry: { transport: 12, artillery: 5 } } },
  ] } };
  const html = render(Inventory, { game, world });
  assert.match(html, /Opening stock.*?Artillery.*?>0<.*?Transport.*?9,922/s);
  assert.doesNotMatch(html, /Armour|Issued|Written off|Reserve/);
  const view = { world, date: start, startDate: start, round: 1, viewer: "Aland", country: "Aland" };
  assert.match(render(mod.exports.Military, view), /Opening stock.*?Artillery.*?>0<.*?Transport.*?9\D?922/s);
  assert.doesNotMatch(render(mod.exports.Military, { ...view, round: 3 }), /9\D?922/);
  assert.match(render(mod.exports.Military, { ...view, world: { units: [] } }), /does not track ground equipment/);
  assert.equal(render(Inventory, { world, game: { ...game, round: 2 } }), "");
  assert.equal(render(Inventory, { world: {}, game }), "");
});

test("only the owner's current instance shows its reform progress", () => {
  const modifier = { id: "officers", owner: "Aland", name: "Corrupt Officers", remedy: "Audit promotions", effects: { quality: -15 } };
  const reform = { owner: "Aland", instance: "officers@" + start };
  const project = { name: "Independent Inspectorate", militaryReform: reform, ownerCode: "Aland", status: "active", progress: 35 };
  const panel = (p, viewer = "Aland") => render(mod.exports.Military, {
    country: "Aland", viewer, date: end, startDate: start,
    world: { warSettings: { militaryModifiers: [modifier] }, projects: [p] },
  });
  assert.match(panel(project), /Reform in progress.*?Independent Inspectorate.*?35%/s);
  assert.match(panel({ ...project, status: "paused" }), /Reform paused/);
  assert.match(panel({ ...project, status: "stalled" }), /Reform stalled/);
  assert.match(panel({ ...project, status: "cancelled" }), /New project.*?Audit promotions/s);
  assert.match(panel({ ...project, militaryReform: { ...reform, instance: "officers@" + end } }), /New project/);
  assert.doesNotMatch(panel(project, "Borduria"), /Independent Inspectorate|Corrupt Officers|Audit promotions/);
});

test("daily view orders actual movements by player side, with cumulative available only at front close", async () => {
  const { beginMateriel, recordMateriel, saveMateriel } = await import("../../runtime/fronts/materiel.js");
  const battle = { sides: [war.sideA, war.sideB], warId: war.id, status: "active", openedDay: 0 };
  const record = { ...battle, openedDate: start, asOf: end, personnel: { war: war.id, base: start,
    rows: [[0, 40, 50, 0, 0], [1, 38, 42, 8, 24]] } };
  beginMateriel(battle, { input: { fromDate: start } }, null, [], () => ({}));
  recordMateriel(battle, 0);
  recordMateriel(battle, 1, [], [{ delivered: 6 }, { delivered: 16 }]);
  saveMateriel(battle, record);
  const props = { record, span: { date: start, start: 0, end: 1 }, side: 1, day: 1 };
  const html = render(DailyLosses, props);
  assert.match(html, /Ours.*?Enemy.*?Casualties.*?>24<.*?>8<.*?Replacements.*?>16<.*?>6</s);
  assert.doesNotMatch(html, /Equipment|Missiles/);
  assert.equal(render(DailyLosses, { ...props, day: 0 }), "");
  assert.match(render(FrontTotals, { ...props, date: end }), /Front totals.*?Replacements.*?>16<.*?>6</s);
  assert.equal(render(FrontTotals, { ...props, date: start }), "");
});

test("Military shows the player's last-turn and wartime attrition separately and keeps losses private", () => {
  const world = {
    wars: [war],
    attrition: [
      { country: "Borduria", lastMen: 321, lastFormations: 0.1, warMen: 533 },
      { country: "Aland", lastMen: 1000, lastFormations: 0.5, warMen: 7400 },
    ],
  };
  const view = { world, date: end, startDate: start, round: 2, viewer: "Aland", country: "Aland" };
  const html = render(mod.exports.Military, view);
  const section = html.match(/<dl\b[^>]*data-oh-attrition[^>]*>(.*?)<\/dl>/s)?.[1];
  assert.ok(section, "Expected the selected country's attrition record");
  const figures = [...section.matchAll(/<dt>([^<]+)<\/dt><dd><span[^>]*>([^<]+)<\/span><\/dd>/g)];
  assert.deepEqual(figures.map(([, label, value]) => [label, value]), [
    ["Attrition last turn", (1000).toLocaleString()],
    ["Attrition this war", (7400).toLocaleString()],
  ]);
  const hidden = /data-oh-attrition|Attrition last turn|Attrition this war/;
  assert.doesNotMatch(render(mod.exports.Military, { ...view, viewer: "Borduria" }), hidden);
  const disabled = { ...world, warSettings: { mechanics: { attrition: false } } };
  assert.doesNotMatch(render(mod.exports.Military, { ...view, world: disabled }), hidden);
});
