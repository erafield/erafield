/*! erafield - constitutional authority regressions. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { normalizePoliticalActors } from "./politicalActors.js";
import { POLITICAL_TEMPLATES, electionAuthorityError, politicalConstitution, politicalRulesError } from "./politicalConstitution.js";
import { resolvePoliticalTransition, vetLegacyPoliticalOperations } from "./politicalTransitions.js";
import { applyPoliticalActorOperation, validatePoliticalActorOperationShape } from "./politicalActorOps.js";

const polityKey = "Realm", date = "0100-04-12";
const scenario = (template, patch = {}) => {
  const { type, representation, constitution } = POLITICAL_TEMPLATES.find(row => row.template === template);
  return { politicalActors: normalizePoliticalActors({ byPolity: { Realm: {
    government: { headOfState: "First", headOfGovernment: "Minister", constitution: { ...constitution,...patch } },
    politicalSystem: { type, representation },
    powerBlocs: [{ id: "council", name: "Council" }],
    parties: [{ id: "party", name: "State party" }],
  } } }) };
};
const actor = w => w.politicalActors.byPolity.Realm;
const compile = (w, proposal, options) => resolvePoliticalTransition(w, {
  kind: "succession", office: "headOfState", scope: "national", leader: "Second", polityKey, ...proposal,
}, { date, ...options });
const reject = result => {
  assert.equal(result.status, "pending");
  assert.deepEqual(result.operations, []);
};
function commit(w, trial) {
  assert.equal(trial.status, "confirmed", trial.reason);
  for (const { op, argsJson } of trial.operations) {
    const result = applyPoliticalActorOperation(w, { ...JSON.parse(argsJson), op, polityKey }, { eventDate:date });
    assert.equal(result.applied, true, result.error);
  }
  return actor(w);
}

test("a named heir or designated successor takes office without an election or invented legislature", () => {
  for (const [template,succession,act] of [["absolute","hereditary","accession"],["feudal","designation","designation"]]) {
    const w = scenario(template,{succession,heir:{name:"Second"}});
    reject(compile(w,{act,leader:"Third"}));
    reject(compile(w,{act,scope:"local"}));
    reject(compile(w,{act:"inauguration",kind:"leadership"},{electionConfirmed:true}));
    const row = commit(w,compile(w,{act}));
    assert.equal(row.government.headOfState.name,"Second");
    assert.equal(row.government.headOfGovernment,"Minister");
    assert.equal(row.officeTenure.headOfState.since,date);
    assert.equal(row.government.constitution.heir,undefined);
    assert.equal(row.government.nextElection,undefined);
    assert.equal(row.government.legislatureSeats,undefined);
    reject(compile(w,{act,leader:"Third"}));
  }
});

test("clan, military, clerical and party successions need an actual authorised body and a successful decision", () => {
  for (const template of ["military","tribal","theocracy","party","revolution"]) {
    const authorityId = template === "party" ? "party" : "council";
    const w = scenario(template,{appointingActorId:authorityId});
    const act = politicalConstitution(actor(w)).succession;
    reject(compile(w,{act,authorityId:"unrecorded",successful:true}));
    reject(compile(w,{act,authorityId}));
    reject(compile(w,{act:"accession",successful:true}));
    const holder = commit(w,compile(w,{act,authorityId,successful:true}));
    assert.equal(holder.government.headOfState.name,"Second");
  }
});

test("an elective crown is possible only when the constitution provides for it", () => {
  const hereditary = actor(scenario("constitutional"));
  assert.equal(electionAuthorityError(hereditary,"legislative"),"");
  assert.ok(electionAuthorityError(hereditary,"head-of-state"));
  assert.equal(electionAuthorityError(hereditary,"head-of-state","local"),"");
  const w = scenario("constitutional",{succession:"election"});
  reject(compile(w,{act:"accession"}));
  const inauguration = {act:"inauguration",kind:"leadership"};
  reject(compile(w,inauguration));
  assert.equal(commit(w,compile(w,inauguration,{electionConfirmed:true})).government.headOfState.name,"Second");
  assert.ok(electionAuthorityError(actor(scenario("tribal")),"legislative"));
});

test("an appointment or cabinet cannot sidestep an authored executive succession", () => {
  const w = scenario("parliamentary",{office:"headOfGovernment",succession:"council",appointingActorId:"council"});
  reject(compile(w,{kind:"leadership",office:"headOfGovernment",act:"appointment"}));
  const proposal = {kind:"government",act:"investiture",scope:"national",polityKey,headOfGovernment:"Third",rulingPartyIds:["party"],coalitionPartyIds:[]};
  reject(resolvePoliticalTransition(w,proposal,{date}));
  const row = commit(w,compile(w,{office:"headOfGovernment",act:"council",authorityId:"council",successful:true}));
  assert.equal(row.government.headOfState,"First");
  assert.equal(row.government.headOfGovernment.name,"Second");
});

test("generated changes cannot assign constitutional powers, voting or flag rules", () => {
  const w = scenario("absolute");
  for (const field of ["constitution","confidenceRules","electionRules","electionCalendar","nextElectionKind"]) {
    const op = {op:"set-government",polityKey,patch:{[field]:{flagRule:{code:"BEL"}}}};
    assert.match(validatePoliticalActorOperationShape(op,{allowNativeDerived:false}),/scenario rules/i);
    const packed = {...op,argsJson:JSON.stringify({patch:op.patch})};
    assert.equal(vetLegacyPoliticalOperations(w,{date,impacts:{politicalActorOps:[packed]}}).operations.length,0);
  }
  const transfer = { op:"replace-leader",polityKey,argsJson:JSON.stringify({office:"headOfState",leader:"Usurper"}) };
  assert.equal(vetLegacyPoliticalOperations(w,{date,impacts:{politicalActorOps:[transfer]}}).operations.length,0);
  reject(compile(w,{act:"accession",successful:true,constitution:{succession:"election"}}));
});

test("authored confidence rules require a recorded vote before investiture", () => {
  const w = scenario("parliamentary");
  actor(w).government.confidenceRules = { method: "absolute" };
  const proposal = {kind:"government",act:"investiture",scope:"national",polityKey,headOfGovernment:"Premier",
    rulingPartyIds:["party"],coalitionPartyIds:[],investitureConfirmed:true};
  reject(resolvePoliticalTransition(w,proposal,{date}));
  reject(resolvePoliticalTransition(w,proposal,{date,investitureConfirmed:"true"}));
  assert.equal(resolvePoliticalTransition(w,proposal,{date,investitureConfirmed:true}).status,"confirmed");
});

test("a caretaker clears the prior members until a confirmed ministry takes office", () => {
  const w = scenario("parliamentary");
  const proposal = {kind:"government",act:"caretaker",scope:"national",polityKey,headOfGovernment:"Steward",rulingPartyIds:[],coalitionPartyIds:[]};
  reject(resolvePoliticalTransition(w,{...proposal,rulingPartyIds:["party"]},{date}));
  assert.equal(commit(w,resolvePoliticalTransition(w,proposal,{date})).government.status,"caretaker");
  const next = commit(w,resolvePoliticalTransition(w,{...proposal,act:"investiture",rulingPartyIds:["party"]},{date}));
  assert.equal(next.government.status,undefined);
  assert.deepEqual(next.government.rulingPartyIds,["party"]);
});

test("single-member district counts apply to the incoming chamber and leave existing seats alone",()=>{
  const actor = {government:{
    nextElection:date,nextElectionKind:"legislative",legislatureSeats:10,
    electionRules:{system:"fptp",districtCount:5},
    electionSettings:[{electionId:"election:legislative:"+date+".."+date,mode:"dynamic",legislatureSeats:5}],
  }};
  assert.equal(politicalRulesError(actor),"");
  assert.equal(actor.government.legislatureSeats,10);
  actor.government.electionRules.districtCount=10;
  assert.match(politicalRulesError(actor),/districts/);
  actor.government.confidenceRules={method:"absolute",quorum:6};
  assert.match(politicalRulesError(actor),/quorum/);
});
