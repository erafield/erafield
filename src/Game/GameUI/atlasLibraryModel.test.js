import {test} from "node:test";
import assert from "node:assert/strict";
import {groupCampaigns,scenarioEra,filterScenarioEra} from "./atlasLibraryModel.js";
import {readFileSync} from "node:fs";
test("campaign grouping preserves IDs, original objects and order",()=>{
 const a={id:"a",scenarioId:"s",scenarioName:"First"},b={id:"b",scenarioId:"t",scenarioName:"First"},c={id:"c",scenarioId:"s",scenarioName:"First"};
 const records=Object.freeze([a,b,c]);
 const groups=groupCampaigns(records);
 assert.deepEqual(groups.map(g=>g.key),["s","t"]);
 assert.deepEqual(groups[0].records,[a,c]);
 assert.equal(groups[0].records[0],a);
 assert.deepEqual(records,[a,b,c]);
});
test("era filtering uses native dates, not scenario names",()=>{
 assert.equal(scenarioEra("1912-01-01"),"world-wars");
 assert.equal(scenarioEra("2000-01-01"),"modern");
 assert.equal(scenarioEra(""),"unknown");
 const rows=[{id:"a",startDate:"1912-01-01"},{id:"b",startDate:"2026-01-01"},{id:"c"}];
 assert.equal(filterScenarioEra(rows,"all"),rows);
 assert.deepEqual(filterScenarioEra(rows,"unknown"),[rows[2]]);
 assert.deepEqual(filterScenarioEra(rows,"modern"),[rows[1]]);
});
test("ordinary country creation forwards selected display currency",()=>{
 const source=readFileSync(new URL("./libraryBar.jsx",import.meta.url),"utf8");
 const body=source.slice(source.indexOf("const startGameForCountry ="),source.indexOf("const startGameForFaction ="));
 assert.ok(body.includes("economicDisplayCurrency: normalizeEconomicDisplayCurrency(displayCurrency)"));
 assert.ok(source.includes("beginGuard.current"));
});
