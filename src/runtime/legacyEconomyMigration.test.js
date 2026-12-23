/*! erafield - retirement of legacy cash accounting. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import {normalizeWorldState, normalizeEvents, normalizeActions, advanceProjectsInWorld} from "./gameState.js";
import {normalizeStatSheetDefinition, defaultStatsLayout, serializeStatSheet, assertCustomStatsAsset} from "./statIndexDefinitions.js";
import {buildFreshWorldSeedFromScenario} from "./web/models.js";

const owner = "Latvia";
const ledgers = {
  nationalTreasury: {version:1, accountingUnit:"USD_2026_CENTS", accounts:[
    {owner,cashAsOfDate:"2026-01-01",liquidCashMinor:0,source:{kind:"scenario",id:"old"},
     monthlyCashFlows:{revenueMinor:0,ordinaryExpenditureMinor:99999999}}
  ],settlement:{version:1,receipts:[]}},
  projectFinance: {receipts:[{type:"authorize",borrower:owner}]},
  projectFinanceDebt: [{owner,otherMinor:"100000"}],
};
const roundTrip = w => normalizeWorldState(JSON.parse(JSON.stringify(w)));
const advance = w => advanceProjectsInWorld({baseWorld:w,world:w,host:owner,round:2,
  fromDate:"2026-01-01",toDate:"2026-01-31"}).world;
test("old ledgers cannot change GDP, debt, budget, project spending or progress on reload and advance",()=>{
  const base = {countryStats:{Latvia:{economy:{gdp:500000000,publicDebt:44,budgetBalance:-2}}},
    projects:[{id:"rail",name:"Rail",ownerCode:owner,status:"active",funding:"normal",spent:123,progress:5,
      plan:{durationDays:365,monthlyCost:3000,milestones:[],effects:[]}}]};
  const legacy = {...base,...ledgers};
  const before = structuredClone(legacy);
  const loaded = roundTrip(legacy);
  assert.deepEqual(loaded,roundTrip(base));
  assert.deepEqual(roundTrip(loaded),loaded);
  const advanced = advance(loaded);
  assert.deepEqual(advanced,advance(roundTrip(base)));
  assert.equal(advanced.projects[0].spent,3123);
  assert.ok(advanced.projects[0].progress>5);
  assert.equal(advanced.countryStats.Latvia.economy.publicDebt,44);
  assert.equal(advanced.countryStats.Latvia.economy.budgetBalance,-2);
  assert.deepEqual(legacy,before);
});
test("fresh scenarios discard stale accounts from either source and preserve explicit project rules",()=>{
  for (const [baseWorld,scenarioWorld] of [[ledgers,{}],[{},ledgers]]) {
    const next=buildFreshWorldSeedFromScenario({baseWorld,scenarioWorld:{...scenarioWorld,projectFundingMode:"nonmonetary"}});
    for(const key of Object.keys(ledgers)) assert.ok(!Object.hasOwn(next,key));
    assert.equal(next.projectFundingMode,"nonmonetary");
  }
});
test("legacy financial instructions do not travel with ordinary orders and events",()=>{
  const order={createdAt:"2026-01-02T00:00:00.000Z",id:"oil",text:"Sell oil",kind:"action",source:"manual",status:"planned"};
  const event={createdAt:"2026-01-02T00:00:00.000Z",id:"trade",title:"Sale",description:"An export agreement was signed.",date:"2026-01-02",kind:"player",source:"ai",impacts:{actionIds:["oil"]}};
  assert.deepEqual(normalizeActions([{...order,fiscalIntent:{},fiscalApproval:{}}]),normalizeActions([order]));
  assert.deepEqual(normalizeEvents([{...event,fiscalOutcome:{},fiscalClaim:{},fiscalEffect:{},fiscalEffectIncomplete:true}]),normalizeEvents([event]));
  assert.equal(normalizeActions([order])[0].text,order.text);
  assert.equal(normalizeEvents([event])[0].description,event.description);
});
test("old dashboard drops only the retired widgets, preserving custom author metrics and geometry",()=>{
  const sections=[{key:"economy",label:"Economy",stats:[
    {key:"gdp",label:"GDP",kind:"currency",nativeMetric:"gdp"},
    {key:"gold",label:"Reserves",kind:"currency"}]}];
  const layout=defaultStatsLayout(normalizeStatSheetDefinition({sections}).sections);
  const valid=serializeStatSheet({sections,layout});
  const old=structuredClone(valid);
  old.sections[0].stats.push({key:"cash",label:"Cash",kind:"currency",nativeMetric:"treasuryCash"});
  old.layout.widgets.push({id:"old",metricKey:"cash",sectionKey:"economy",appearance:"number",x:0,y:8,w:6,h:2},
    {id:"old2",system:"finances",appearance:"finances",sectionKey:"economy",x:0,y:10,w:12,h:3});
  assert.doesNotThrow(()=>assertCustomStatsAsset(old));
  assert.deepEqual(serializeStatSheet(normalizeStatSheetDefinition(old)),valid);
  old.layout.widgets[0].metricKey="unknown";
  assert.throws(()=>assertCustomStatsAsset(old),/Stats layout/);
});
