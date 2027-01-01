/*! erafield - political rules at generation and opt-in upgrade. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { completePoliticalRules, completeGeneratedRules, generatedRuleError } from "./politicalRuleCompletion.js";
import { politicalRulesError } from "./politicalConstitution.js";
import { validatePoliticalGenerationProposal } from "./politicalWorldGeneration.js";

const date = "1923-01-01";
const election = {status:"scheduled",kind:"legislative",earliestDate:"1924-02-02",latestDate:"1924-02-02"};
const actor = (government={},type="parliamentary_republic") => ({
  politicalSystem:{type,representation:"electoral"},illustration:{mode:"custom",id:"original"},
  leader:{name:"Ada",title:"Premier"},tags:["test"],parties:[{id:"a",name:"Alliance",seats:8,support:{percent:0}}],
  government:{legislature:"Council",legislatureSeats:8,nextElection:election,headOfState:"Jan",
    headOfGovernment:"Ada",approval:0,stability:0,...government},
});
const law={office:"headOfState",legislature:"elected",succession:"election",authoritySources:[],institutions:["Council"]};
const simulate={estimates:true};

function preserves(original,after) {
  if (original === null || typeof original !== "object" || Array.isArray(original)) return assert.deepEqual(after,original);
  for(const [key,value] of Object.entries(original)) {
    assert.ok(Object.hasOwn(after,key),key);
    preserves(value,after[key]);
  }
}

test("complete, partial and legacy actors retain every existing field and the second pass does no work",()=>{
  const flags={systemType:"military_regime",code:"BEL"};
  const partial=actor({constitution:{office:"headOfState",succession:"unknown",authoritySources:[],flagRule:flags},
    confidenceRules:{quorum:3},electionRules:{system:"pr",thresholdPercent:0},custom:{value:false}});
  const complete=actor({constitution:law,electionRules:{system:"pr",method:"dhondt",thresholdPercent:4},
    confidenceRules:{method:"simple",quorum:5}});
  const missing=actor({nextElection:"3rd October 1926"});
  const crown={politicalSystem:{type:"absolute_monarchy",representation:"court_factions"},government:{
    constitution:{legislature:"none",office:"headOfState",succession:"hereditary",authoritySources:[],institutions:[]},
    nextElection:{status:"none",kind:"unspecified",reason:"No elections"}}};
  const source={schemaVersion:1,meta:false,byPolity:{complete,partial,missing,crown}};
  const before=structuredClone(source);
  const {politicalActors,changes,conflicts}=completePoliticalRules(source,date,simulate);
  assert.deepEqual(source,before);
  preserves(before,politicalActors);
  assert.deepEqual(changes.map(row=>row.key),["partial","missing"]);
  assert.deepEqual(conflicts,[]);
  const actors=politicalActors.byPolity;
  assert.equal(actors.complete,complete);
  assert.equal(actors.crown,crown);
  assert.equal(actors.missing.government.nextElectionKind,"legislative");
  assert.equal(actors.partial.government.constitution.flagRule,flags);
  assert.equal(actors.partial.government.constitution.legislature,"elected");
  assert.equal(actors.partial.government.confidenceRules.method,"absolute");
  assert.equal(actors.partial.government.electionRules.method,"largest-remainder");
  for (const a of Object.values(actors)) assert.equal(politicalRulesError(a),"");
  const second=completePoliticalRules(politicalActors,date,simulate);
  assert.equal(second.politicalActors,politicalActors);
  assert.deepEqual(second.changes,[]);
});

test("strict rules respect typed ballots, the start date, non-electoral systems and unknowns",()=>{
  const source={byPolity:{
    council:actor({nextElection:{...election,kind:"head-of-government"}}),
    kingdom:{politicalSystem:{type:"absolute_monarchy"},government:{headOfState:"Queen"}},
    ancient:{politicalSystem:{type:"other"},government:{form:"League"}},
    previous:{government:{nextElection:{...election,kind:"head-of-state",earliestDate:"1912-01-01",latestDate:"1912-12-31"}}},
    conflicting:actor({constitution:{legislature:"appointed"}}),
    mixed:actor({constitution:law,confidenceRules:null,electionRules:{system:"mixed",method:"dhondt",thresholdPercent:0}}),
  }};
  const {politicalActors:{byPolity:rows},conflicts}=completePoliticalRules(source,date);
  assert.equal(rows.council.government.constitution.office,"headOfGovernment");
  assert.equal(rows.council.government.constitution.succession,"election");
  assert.equal(rows.council.government.electionRules,undefined);
  assert.equal(rows.council.government.confidenceRules,undefined);
  assert.equal(rows.kingdom.government.constitution.succession,"hereditary");
  assert.equal(rows.kingdom.government.nextElection,undefined);
  assert.equal(rows.ancient,source.byPolity.ancient);
  assert.equal(rows.previous,source.byPolity.previous);
  assert.equal(rows.conflicting,source.byPolity.conflicting);
  assert.ok(conflicts.includes("conflicting"));
  assert.equal(rows.mixed,source.byPolity.mixed);
  assert.equal(completePoliticalRules(source,"").politicalActors,source);
});

test("generated defaults are scoped to selected, changed profiles and never require a new calendar",()=>{
  const original=actor(),before={byPolity:{original}},after={byPolity:{original:structuredClone(original),
    changed:actor(),later:actor(),executive:actor({nextElection:{...election,kind:"head-of-state"}},"presidential_republic")}};
  const result=completeGeneratedRules(before,after,date,"simulation",["original","changed","executive"]);
  assert.equal(result.byPolity.original,after.byPolity.original);
  assert.equal(result.byPolity.later,after.byPolity.later);
  assert.equal(result.byPolity.changed.government.electionRules.thresholdPercent,0);
  assert.equal(result.byPolity.executive.government.electionRules.system,"plurality");
  assert.equal(result.byPolity.executive.government.confidenceRules,undefined);
  assert.equal(result.byPolity.executive.government.electionCalendar,undefined);
  assert.equal(completeGeneratedRules(before,after,date,"strict").byPolity.changed.government.electionRules,undefined);
  preserves(after,result);
});

test("a model can propose validated rules but cannot declare an heir, flag, result or unsupported formula",()=>{
  const polityKey="Realm",scope={polityKey,scenarioDate:date,depth:"standard"};
  const government={nextElection:election,legislatureSeats:8,constitution:law,
    electionRules:{system:"pr",method:"dhondt",thresholdPercent:0},confidenceRules:{method:"absolute"}};
  const validate = patch => validatePoliticalGenerationProposal({...scope,schemaVersion:1,
    provenance:{source:"generated",confidence:"unknown"},actorPatch:{government:{...government,...patch}}},scope);
  const valid=validate({});
  assert.equal(valid.ok,true,JSON.stringify(valid.errors));
  for (const patch of [{constitution:{...law,heir:{name:"X"}}},{constitution:{...law,flagRule:{code:"BEL"}}},
    {constitution:{...law,legislature:"none"}},{confidenceRules:{method:"absolute",quorum:9}},
    {electionRules:{system:"pr",thresholdPercent:0}},{electionRules:{system:"plurality"}},
    {electionRules:{...government.electionRules,winner:"a"}},{electionRules:{...government.electionRules,electorCount:2}},
    {nextElection:{status:"none",kind:"legislative",reason:"No election"}}])
    assert.equal(validate(patch).ok,false,JSON.stringify(patch));
  assert.equal(generatedRuleError({},actor()),"");
});
