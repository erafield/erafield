/*! erafield - public political consequences. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { politicalConsequenceIndex, politicalConsequences, politicalConsequencePulses } from "./politicalConsequences.js";
import { advancePoliticalBackgroundKernel } from "./politicalBackgroundKernel.js";
import { advancePoliticalBackgroundSimulation } from "./politicalBackground.js";
import { resolvePolityFlag } from "./polityFlags.js";

const date = "1923-03-05", before = "1923-03-01", polityKey = "North";
const action = (kind,result,patch={})=>({kind,result,polityKey,date,id:kind,eventId:"e1",status:"confirmed",...patch});
const project = {id:"harbour",status:"complete",name:"Harbour",completedAt:date};
function fixture() {
  return {
    ownerCodes:["North","South"],customRegions:true,
    polityOverrides:{North:{name:"North",mapRefs:{gadm0:["FRA"]}},South:{name:"South"}},
    politicalActors:{byPolity:{North:{polityKey,politicalSystem:{type:"parliamentary_republic"},
      government:{constitution:{flagRule:{systemType:"parliamentary_republic",code:"LVA"}}}},South:{polityKey:"South"}}},
    politicalRecords:[action("confidence",{act:"no-confidence",yes:61,no:38,passed:true}),
      action("formation",{act:"agreement"},{status:"pending"}),action("campaign",{summary:"forbidden"},{date:"1924-03-01"})],
    projects:[project,{...project,id:"secret",name:"forbidden",secrecy:"secret"},{...project,id:"claim",belief:true,name:"forbidden"}],
    seatBoards:{South:[{...project,id:"rail",name:"South port"}]},
    institutions:{byId:{c:{id:"c",name:"Council",membershipHistory:[{polity:polityKey,id:"j",action:"joined",date,reason:"forbidden"}]}}},
    wars:[{id:"w1",sideA:[polityKey],sideB:["South"],status:"ended",title:"Border war",endedDate:date,note:"forbidden"}],
    spies:[{id:"forbidden",owner:"South",target:polityKey,status:"exposed",exposedAt:date,coverStory:"forbidden"},
      {owner:"forbidden",target:polityKey,status:"discovered",exposedAt:date}],
    countryStatsHistory:{North:[{date,inflation:12.4,unemployment:5,gdpGrowth:3.71},{date:"1923-03-15",inflation:80}]},
  };
}

test("public context uses dated facts, narrow economic metrics and confirmed exposure only",()=>{
  const world = fixture(), snapshot = structuredClone(world);
  const index = politicalConsequenceIndex(world,date,{host:polityKey});
  assert.equal(politicalConsequenceIndex(world,before,{host:polityKey}).size,0);
  assert.deepEqual(index.get(polityKey).map(row=>row.kind).sort(),["confidence","economy","exposure","institution","project","war"]);
  assert.match(JSON.stringify(index.get(polityKey)),/inflation 12.4%/);
  assert.doesNotMatch(JSON.stringify([...index]),/forbidden|80%|agreement/);
  assert.match(JSON.stringify(index.get("South")),/South port/);
  assert.doesNotMatch(JSON.stringify(index.get(polityKey)),/South port/);
  assert.deepEqual(world,snapshot);
  assert.equal(politicalConsequences(world,polityKey,"1925-03-01").length,1);
  assert.equal(politicalConsequences(world,polityKey,"1925-03-02").length,0);
  world.polityOverrides.North.status="dissolved";
  assert.deepEqual(politicalConsequences(world,polityKey,date),[]);
});

test("one committed interval consumes each consequence once, including long advances",()=>{
  const world = fixture(), options = {host:polityKey,fromDate:before,toDate:"1925-04-01"};
  world.projects.push({...project});
  const signals = politicalConsequencePulses(world,options).get(polityKey);
  assert.equal(signals.length,3);
  assert.equal(signals.filter(x=>x.issue==="economic_intervention").length,1);
  assert.equal(signals.filter(x=>x.strain>0).length,1);
  assert.ok(signals.every(x=>x.ageMonths>24 && x.lean===0));
  assert.equal(politicalConsequencePulses(world,{...options,fromDate:date}).size,0);
  const directPulses = {North:[{issue:"economic_intervention",source:{date}}]};
  assert.equal(politicalConsequencePulses(world,{...options,directPulses}).get(polityKey).length,2);
});

test("the native background worker receives the exact public pressure once across a restore",async()=>{
  const inputs = [];
  const backgroundAdvance = async input=>{inputs.push(input);return advancePoliticalBackgroundKernel(input);};
  const turn = {world:fixture(),host:polityKey,fromDate:before,toDate:date,round:2,backgroundAdvance};
  const first = await advancePoliticalBackgroundSimulation(turn);
  assert.equal(inputs[0].eventPulsesByPolity.North.length,3);
  const replay = await advancePoliticalBackgroundSimulation({...turn,world:structuredClone(first.world)});
  assert.equal(replay.skipped,true);
  assert.equal(inputs.length,1);
});

test("authored regime flags need confirmed matching evidence and never replace an explicit choice",()=>{
  const world = fixture();
  const flag = flags=>resolvePolityFlag({polity:polityKey,world,flags});
  assert.equal(flag().source,"map-ref");
  world.politicalRecords.push(action("constitution",{previousSystemType:"parliamentary_republic",systemType:"parliamentary_republic"}));
  assert.equal(flag().source,"map-ref");
  const change = action("constitution",{previousSystemType:"absolute_monarchy",systemType:"parliamentary_republic"},{status:"pending"});
  world.politicalRecords.push(change);
  assert.equal(flag().source,"map-ref");
  change.status="confirmed";
  assert.equal(flag().source,"constitution");
  assert.match(flag().imageUrl,/lv\.svg$/);
  assert.equal(flag({North:"data:custom"}).source,"custom");
  world.polityOverrides.North.flag="data:legacy";
  assert.equal(flag().source,"legacy-polity");
  delete world.polityOverrides.North.flag;
  world.politicalRecords.push(action("constitution",{previousSystemType:"parliamentary_republic",systemType:"military_regime"},{date:"1923-03-08"}));
  assert.equal(flag().source,"map-ref");
});

test("public reports follow native economic bounds when growth and inflation have no fixed ceiling",()=>{
  const world = fixture();
  const report = stats => {
    world.countryStatsHistory.North = [{date,...stats}];
    return politicalConsequenceIndex(world,date,{host:polityKey}).get(polityKey).filter(row=>row.kind==="economy");
  };
  const high = report({gdpGrowth:1200,inflation:4500,unemployment:104});
  assert.equal(high.length,1);
  assert.match(JSON.stringify(high),/GDP growth 1200%, inflation 4500%/);
  assert.doesNotMatch(JSON.stringify(high),/unemployment/);
  for(const inflation of [-101,1e19,Infinity,"45",null])assert.deepEqual(report({inflation}),[]);
});
