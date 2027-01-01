/*! erafield - scenario rules and save/reload verification. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { applyPoliticalEditorStateToWorld, politicalActorToEditorState, politicalEditorStateFromWorld } from "./countryEditorPolitical.js";
import { normalizeWorldState } from "../../runtime/gameState.js";
import { POLITICAL_TEMPLATES, politicalFlagRule, politicalFlagUrl } from "../../runtime/politicalConstitution.js";
import { resolvePolityFlag } from "../../runtime/polityFlags.js";
import { buildPublicPoliticalView } from "../../runtime/politicalKnowledge.js";
import { planPoliticalElections } from "../../runtime/politicalElectionCalendar.js";

const key = "Realm";
const fresh = () => normalizeWorldState({
  customRegions:true, ownerCodes:[key], polityOverrides:{ Realm:{ code:key,name:key,status:"active" } },
  politicalActors:{ byPolity:{ Realm:{
    polityKey:key, politicalSystem:{ type:"parliamentary_republic",representation:"electoral" },
    government:{ headOfState:"Head",headOfGovernment:"Premier",legislatureSeats:100 },
    powerBlocs:[{ id:"assembly",name:"Assembly" }],
  } } },
});
const date = "1923-01-05";
const window = {status:"scheduled",kind:"legislative",earliestDate:date,latestDate:date};
function author(w) {
  const draft = politicalEditorStateFromWorld(w,key);
  const preset = POLITICAL_TEMPLATES.find(row=>row.template==="constitutional");
  return { ...draft,politicalSystemType:preset.type,politicalRepresentation:preset.representation,
    constitution:{...preset.constitution,heir:{name:"Successor"},flagRule:{systemType:"parliamentary_republic",code:"BEL"}},
    nextElectionSchedule:window, electionRules:{system:"pr",method:"dhondt",thresholdPercent:5},
    confidenceRules:{method:"absolute",quorum:51},
    electionCalendar:[
      {...window,kind:"head-of-government",scope:"local",contestId:"Town",rules:{system:"plurality"}},
      {...window,kind:"legislative",scope:"regional",contestId:"North",rules:{system:"mixed",method:"sainte-lague",thresholdPercent:0,mixedMode:"parallel",districtCount:5}},
    ],
  };
}
test("both existing scenario editors present the same controls and exclude detached AI review", () => {
  const source = file => readFileSync(new URL(file,import.meta.url),"utf8");
  for (const file of ["./PoliticalWorldAuthoringPanel.jsx","./DesignerPoliticalProfile.jsx"]) {
    assert.match(source(file),/<PoliticalRulesEditor/);
    assert.match(source(file),/<PoliticalElectionAuthoring/);
  }
  assert.match(source("./DesignerPoliticalProfile.jsx"),/!draft\._reviewLocked&&<EditCard title="Institutions and succession"/);
});

test("all ten templates are editable and preserve institutions and authority without inventing elections", () => {
  assert.equal(POLITICAL_TEMPLATES.length,10);
  for (const template of POLITICAL_TEMPLATES) {
    const world = fresh();
    const constitution = {...template.constitution,institutions:["Local institution"]};
    if (["appointment","council"].includes(constitution.succession)) constitution.appointingActorId = "assembly";
    const draft = {...politicalEditorStateFromWorld(world,key),constitution,politicalSystemType:template.type,politicalRepresentation:template.representation};
    const row = applyPoliticalEditorStateToWorld(world,key,draft);
    assert.deepEqual(politicalActorToEditorState(row).constitution,constitution);
    assert.equal(row.government.electionRules,undefined);
    assert.equal(row.government.nextElection,undefined);
  }
});

test("rules and simultaneous national, regional and local windows survive save, reopen and unrelated edits", () => {
  const w = fresh(), draft = author(w);
  applyPoliticalEditorStateToWorld(w,key,draft);
  draft.electionCalendar[0].contestId = "Mutated after save";
  const loaded = normalizeWorldState(JSON.parse(JSON.stringify(w)));
  const next = politicalEditorStateFromWorld(loaded,key);
  assert.equal(next.electionCalendar[0].contestId,"Town");
  assert.equal(next.constitution.flagRule.code,"BEL");
  assert.equal(next.confidenceRules.quorum,51);
  applyPoliticalEditorStateToWorld(loaded,key,{...next,governmentStatus:"Serving"});
  const plan = planPoliticalElections(loaded,{originDate:"1923-01-01",targetDate:date});
  assert.equal(plan.length,3);
  assert.deepEqual(new Set(plan.map(row=>row.scope)),new Set(["national","regional","local"]));
  assert.equal(plan.find(row=>row.primary).rules.thresholdPercent,5);
  assert.equal(plan.find(row=>row.scope==="regional").rules.districtCount,5);
});

const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
test("political flag picks survive a scenario round trip and only a matching transition shows the image", () => {
  const type = "colonial_administration", world = fresh();
  const save = (world,flagRule) => {
    const draft = politicalEditorStateFromWorld(world,key);
    draft.constitution = {...author(world).constitution,flagRule};
    applyPoliticalEditorStateToWorld(world,key,draft);
    return normalizeWorldState(JSON.parse(JSON.stringify(world)));
  };
  const stock = politicalFlagRule(type,"https://flagcdn.com/be.svg");
  assert.deepEqual(stock,{systemType:type,code:"BEL"});
  const loaded = save(save(world,stock),politicalFlagRule(type,png));
  const draft = politicalEditorStateFromWorld(loaded,key);
  assert.deepEqual(draft.constitution.flagRule,{systemType:type,dataUrl:png});
  applyPoliticalEditorStateToWorld(loaded,key,{...draft,governmentStatus:"Serving"});
  assert.equal(politicalFlagUrl(politicalEditorStateFromWorld(loaded,key).constitution.flagRule),png);
  assert.ok(!JSON.stringify(buildPublicPoliticalView(loaded,key)).includes(png));
  const flag = flags=>resolvePolityFlag({polity:key,world:loaded,flags});
  assert.notEqual(flag().source,"constitution");
  loaded.politicalActors.byPolity[key].politicalSystem.type=type;
  loaded.politicalRecords=[{kind:"constitution",eventId:"event",polityKey:key,date,status:"pending",
    result:{previousSystemType:"parliamentary_republic",systemType:type}}];
  assert.notEqual(flag().source,"constitution");
  loaded.politicalRecords[0].status="confirmed";
  assert.deepEqual(flag(),{source:"constitution",polityKey:key,imageUrl:png});
  assert.equal(flag({[key]:"chosen"}).source,"custom");
  const restored = save(loaded,stock);
  assert.deepEqual(politicalEditorStateFromWorld(restored,key).constitution.flagRule,stock);
  const cleared = save(restored,undefined);
  assert.equal(politicalEditorStateFromWorld(cleared,key).constitution.flagRule,undefined);
  assert.notEqual(resolvePolityFlag({polity:key,world:cleared}).source,"constitution");
});

test("flag rules reject remote images, invalid data and ambiguous choices without changing the saved profile", () => {
  const w = fresh(), before = structuredClone(w);
  const systemType = "military_regime";
  for (const fields of [
    {dataUrl:"https://example.invalid/flag.png"}, {dataUrl:"data:image/svg+xml;base64,PHN2Zy8+"},
    {dataUrl:"data:image/png;base64,AAAA"}, {dataUrl:png.slice(0,-4)+"!!!!"}, {dataUrl:png.slice(0,-4)+"A".repeat(2800000)},
    {dataUrl:png,code:"BEL"}, {dataUrl:png,systemType:"bogus"},
  ]) {
    const flagRule={systemType,...fields};
    assert.equal(politicalFlagUrl(flagRule),null);
    const draft=author(w);
    draft.constitution.flagRule=flagRule;
    assert.throws(()=>applyPoliticalEditorStateToWorld(w,key,draft),/political system and a flag/);
    assert.deepEqual(w,before);
  }
});

test("invalid dates, contested jurisdiction, authority, flag and electoral arithmetic cannot partially save", () => {
  const w = fresh(), before = structuredClone(w);
  const draft = author(w);
  for (const patch of [
    {electionCalendar:[{...window,latestDate:"1923-01-04"}]}, {electionCalendar:[window]},
    {electionCalendar:[{...window,scope:"regional"}]}, {electionCalendar:[{...window,kind:"head-of-state"}]},
    {constitution:{...draft.constitution,flagRule:{systemType:"military_regime",code:"XXX"}}},
    {constitution:{...draft.constitution,succession:"appointment",heir:null,appointingActorId:"unknown"}},
    {constitution:{...draft.constitution,legislature:"none"}}, {confidenceRules:{method:"simple",quorum:101}},
    {electionRules:{system:"pr",method:"dhondt",thresholdPercent:101}},
    {electionRules:{system:"fptp",districtCount:90}},
    {electionRules:{system:"mixed",districtCount:100,thresholdPercent:0,method:"dhondt",mixedMode:"parallel"}},
    {electionCalendar:[{...window,scope:"local",contestId:"Port",kind:"head-of-state",rules:{system:"indirect",method:"majority"}}]},
  ]) {
    assert.throws(()=>applyPoliticalEditorStateToWorld(w,key,{...draft,...patch}));
    assert.deepEqual(w,before);
  }
});

test("authors can remove optional rules explicitly and legacy callers can leave them alone", () => {
  const w = fresh();
  applyPoliticalEditorStateToWorld(w,key,author(w));
  const legacy = politicalEditorStateFromWorld(w,key);
  delete legacy.constitution;
  delete legacy.electionCalendar;
  assert.equal(applyPoliticalEditorStateToWorld(w,key,legacy).government.electionCalendar.length,2);
  const cleared = applyPoliticalEditorStateToWorld(w,key,{...legacy,constitution:null,electionCalendar:[],electionRules:null,confidenceRules:null});
  assert.equal(cleared.government.constitution,undefined);
  assert.equal(cleared.government.electionCalendar,undefined);
  assert.equal(cleared.government.electionRules,undefined);
});
