import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { normalizeUnitTypes } from "../../runtime/unitTypes.js";

const require = createRequire(import.meta.url);
const { transformSync: babel } = require("@babel/core");
const { transformSync: esbuild } = require("esbuild");
const { createElement: h } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

// Vite uses the React compiler before lowering JSX. Test that same transform,
// not just JSX lowering: memo dependencies may be evaluated during render.
const cache = new Map();
function loadComponent(relative) {
  const url = new URL(relative, import.meta.url);
  const filename = fileURLToPath(url);
  if (cache.has(filename)) return cache.get(filename);
  const localRequire = createRequire(url);
  const mod = { exports: {} };
  const compiled = babel(fs.readFileSync(url, "utf8"), {
    filename, babelrc: false, configFile: false,
    parserOpts: { plugins: ["jsx"] },
    plugins: [["babel-plugin-react-compiler"]],
  }).code;
  const { code } = esbuild(compiled, { loader: "jsx", jsx: "automatic", format: "cjs" });
  new Function("require", "module", "exports", code)(id => {
    if (id.endsWith(".css")) return {};
    if (id === "../../runtime/translator.js") return { uiString: text => text };
    if (id === "./DesignerPoliticsPrimitives.jsx") return {
      PoliticsFlag: () => null, useDesignerScenarioFlags: () => () => null, usePoliticsDomain: () => {},
    };
    if (id === "../../runtime/library.js") return {};
    if (id.endsWith(".jsx") || id === "./useDesignerStartingMilitary.js") return loadComponent(id);
    return localRequire(id);
  }, mod, mod.exports);
  cache.set(filename, mod.exports);
  return mod.exports;
}

const Designer = loadComponent("./DesignerUnitTypes.jsx").default;
const render = value => renderToStaticMarkup(h(Designer, {
  value, world: {}, countries: [], details: {}, busy: false, dirty: false,
  saveDisabled: true, onChange() {}, onSave() {}, onDeployment() {},
}));

test("production-compiled unit designer opens without custom unit types", () => {
  for (const value of [undefined, [], normalizeUnitTypes(undefined)]) {
    const html = render(value);
    assert.match(html, /No custom unit types yet/);
    assert.match(html, /Standard unit class/);
    assert.match(html, /Create custom type/);
    assert.doesNotMatch(html, /Delete unit type/);
  }
});

test("production-compiled unit designer opens with a custom type", () => {
  const html = render(normalizeUnitTypes([{ id: "guards", name: "Guards", base: "infantry" }]));
  assert.match(html, /Guards/);
  assert.match(html, /Duplicate type/);
  assert.match(html, /Delete unit type/);
});

test("compiled unit library compares real land ratings and reserves controls for variants", () => {
  const ordinary = render([]);
  assert.match(ordinary, /Line divisions with standard kit/);
  assert.match(ordinary, /class="oh-unit-stats"/);
  assert.doesNotMatch(ordinary, /oh-unit-performance-tile|Effective modifiers/);
  const values = html => Array.from(html.matchAll(/<td[^>]*>([\d.]+)<\/td>/g), match => Number(match[1]));
  assert.deepEqual(values(ordinary).slice(0, 8), [100, 160, 120, 100, 120, 100, 80, 120]);
  const custom = render(normalizeUnitTypes([{ id: "tank", name: "Tank", base: "armor", attack: 1.5, toughness: 2 }]));
  assert.deepEqual(values(custom).slice(0, 4), [160, 240, 100, 200]);
  assert.match(custom, /oh-unit-performance-tile/);
  for (const base of ["air", "naval"]) {
    const html = render(normalizeUnitTypes([{ id: "elite", name: "Elite", base, speed: 1.5 }]));
    assert.match(html, /Combat weight/);
    assert.doesNotMatch(html, /scope="row">Defence/);
    assert.deepEqual(values(html).slice(0, 2), base === "air" ? [5000, 7500] : [750, 1125]);
  }
});

const StartingFronts = loadComponent("./DesignerStartingFronts.jsx").default;
const Deployment = loadComponent("./DesignerDeployment.jsx").default;
const renderMilitary = (Component, world) => renderToStaticMarkup(h(Component, {
  details: {scenario:{id:"fixture"},data:{world}}, form:{unitTypes:[]},
  onDetailsChange(){},onDomainState(){},onTab(){},onMap(){},onDiplomacy(){},
  navigationRef:{current:null},parentBusy:false,
}));
test("compiled starting military workspaces render empty native lists", () => {
  for (const world of [{},{scenarioFronts:[],units:[]}]) {
    const fronts=renderMilitary(StartingFronts,world),deployment=renderMilitary(Deployment,world);
    assert.match(fronts,/No starting fronts yet/);
    assert.doesNotMatch(fronts,/Delete front/);
    assert.match(deployment,/No units placed yet/);
    assert.doesNotMatch(deployment,/Remove formation/);
  }
});
test("compiled starting military workspaces render authored records", () => {
  const world={
    scenarioFronts:[{name:"Test front",war:true,sides:[["A"],["B"]],troops:[10,20],stance:["hold","hold"],generals:[[],[]]}],
    units:[{id:"u1",name:"Test formation",ownerCode:"A",type:"infantry",strength:100,lng:1,lat:2}],
  };
  assert.match(renderMilitary(StartingFronts,world),/Test front/);
  assert.match(renderMilitary(Deployment,world),/Test formation/);
});
test("compiled starting fronts distinguish opposing sides from allies and show the effective limit",()=>{
  const front={name:"Civil war",war:true,sides:[["A"],["B"],["C"]],troops:[4,3,2],stance:["hold","hold","advance"],generals:[[],[],[]]};
  const world={ownerCodes:["A","B","C"],scenarioFronts:[front],warSettings:{frontLimit:4}};
  const html=renderMilitary(StartingFronts,world);
  for(const label of ["Select a side to edit","Side C","Remove side","Add allied polity","3 / 4","Another side needs"])assert.ok(html.includes(label),label);
  assert.match(html,/disabled=""[^>]*>\+ Add opposing side/);
  const larger=renderMilitary(StartingFronts,{...world,warSettings:{frontLimit:6}});
  assert.doesNotMatch(larger,/Another side needs/);
  assert.match(larger,/3 \/ 6/);
  const shortage=renderMilitary(StartingFronts,{...world,scenarioFronts:[{...front,troops:[1,3,2]}]});
  assert.match(shortage,/Needs at least/);
});
test("compiled starting fronts show assigned and reserve formations with their custom marks",()=>{
  const world={
    ownerCodes:["A","B"],
    unitTypes:normalizeUnitTypes([{id:"guard",name:"Guards",base:"infantry",icon:"GG"}]),
    scenarioFronts:[{name:"Test front",war:true,sides:[["A"],["B"]],troops:[1,20],stance:["hold","hold"],generals:[[],[]],deployment:[{mode:"placed",ids:["u1"]},null]}],
    units:["u1","u2"].map(id=>({id,name:"Formation "+id,ownerCode:"A",type:"infantry",unitType:"guard",strength:100,lng:1,lat:2})),
  };
  const rendered=renderMilitary(StartingFronts,world);
  for(const label of ["Placed only","Fill to total","GG","Formation u1","Formation u2","Selected","Reserve","Locate"])assert.ok(rendered.includes(label),label);
  assert.match(renderMilitary(Deployment,world),/Assigned starting front/);
});

test("compiled equipment editor shows preset, dated national override and effective counts",()=>{
  const Capabilities=loadComponent("./DesignerCapabilities.jsx").default;
  const settings={capabilities:[{country:"",year:null,preset:"date"},{country:"Aland",year:2025,aircraft:30}]};
  const html=renderToStaticMarkup(h(Capabilities,{settings,gameDate:"2022-01-01",patch(){},countries:[],flags:()=>null,busy:false}));
  for(const label of ["Widespread drones","Networked warfare","Aland","2025","Equipment by era","Air defence (%)"])assert.ok(html.includes(label),label);
});
