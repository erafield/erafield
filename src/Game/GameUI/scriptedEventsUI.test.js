import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SCRIPTED_IMPACT_TYPES } from "../../../server/scriptedImpacts.js";

const require = createRequire(import.meta.url);
const {outputFiles} = buildSync({
  entryPoints:[fileURLToPath(new URL("./ScriptedImpactsEditor.jsx",import.meta.url))],
  bundle:true, external:["react","react-dom"], format:"cjs", platform:"node",
  loader:{".css":"empty"}, define:{"import.meta":"{}","import.meta.env":"{}"}, write:false,
});
const module = {exports:{}};
new Function("module","exports","require",outputFiles[0].text)(module,module.exports,require);
const render = (rows,extra={})=>renderToStaticMarkup(React.createElement(module.exports.default,{
  rows, styles:{}, idPrefix:"test", polityOptions:[{id:"A",label:"North"},{id:"B",label:"South"},{id:"C",label:"East"}], ...extra,
}));

test("the grouped impact picker offers every native impact and guards inherited war declarations",()=>{
  const html = render([]);
  for(const {type} of SCRIPTED_IMPACT_TYPES) assert.ok(html.includes('value="'+type+'"'), type);
  assert.match(html,/\+ Start a war/);
  const inherited = render([],{inheritedWar:true});
  assert.doesNotMatch(inherited,/\+ Start a war/);
  assert.match(inherited,/<option[^>]*value="start_war"[^>]*disabled/);
  assert.match(inherited,/<option[^>]*value="join_war"[^>]*disabled/);
});

test("war entry is a choice of joining country and opposing participants, independent of the war title",()=>{
  const html = render([{type:"join_war",actor:"A",ally:"B",opponent:"C"}]);
  assert.match(html,/Joining country/);
  assert.match(html,/Country to support/);
  assert.match(html,/Opposing country/);
  assert.match(html,/North/);
  assert.match(html,/South/);
  assert.match(html,/East/);
  assert.doesNotMatch(html,/War name \(optional\)|\+ Start a war/);
});

test("only explicit rivalries are checked and the traditional declaration still opens as two sides",()=>{
  const war = {type:"start_war",sides:[["A","D"],["B"],["C"]],rivalries:[[0,1],[2,0]]};
  const html = render([war]);
  assert.equal(html.match(/role="combobox"/g).length,3);
  assert.equal(html.match(/type="checkbox"/g).length,3);
  assert.equal(html.match(/checked=""/g).length,2);
  assert.match(html,/North/);
  assert.match(html,/Ally/);
  const old = {type:"start_war",actor:"A",opponent:"B"};
  assert.equal(render([old]).match(/role="combobox"/g).length,2);
  assert.match(render([old,{...old,opponent:"C"}]),/Combine into one war/);
});
