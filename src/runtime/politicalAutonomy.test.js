/*! erafield - parliamentary autonomy regressions. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { addGameDays } from "./gameDates.js";
import { normalizeWorldState } from "./gameState.js";
import { advancePoliticalAuthority } from "./politicalDevelopments.js";
import { applyPoliticalActorOperation } from "./politicalActorOps.js";
import { certifiedMandate, politicalCampaignView, resolveCampaignProposal } from "./politicalCampaign.js";
import { normalizePoliticalActorRecord } from "./politicalActors.js";
import { politicalAutonomyRulesError, resolvePoliticalAutonomy } from "./politicalAutonomy.js";

const start = "1923-01-30";
const day = n => addGameDays(start,n);
const polityKey = "Harbour";
const resolution = (kind,fields = {},date = start) => ({id:kind+"-"+date,kind,date,polityKey,...fields});
const division = {confidenceTrigger:"withdrawal",confidenceDays:0,loss:"caretaker"};
const withdrawal = resolution("withdraw_support",{partyId:"agrarian"});
const ballot = (partyId,yes,no,abstain = 0,absent = 0) => ({partyId,yes,no,abstain,absent});
const vote = [ballot("labour",43,0),ballot("agrarian",0,10),ballot("commerce",0,0,9),ballot("centre",0,38)];
const record = (kind,result,date = start) => resolution(kind,{status:"confirmed",result},date);

function fixture(rules) {
  return normalizePoliticalActorRecord({
    polityKey,politicalSystem:{type:"parliamentary_republic",representation:"electoral"},
    parties:[
      {id:"labour",name:"Labour",seats:43,publicPriorities:["Credit"],support:{percent:13}},
      {id:"agrarian",name:"Farmers",seats:10,support:{percent:21}},
      {id:"commerce",name:"Traders",seats:9,role:"opposition",publicPriorities:["Credit"]},
      {id:"centre",name:"Centre",seats:38,role:"opposition",support:{percent:62}},
    ],
    government:{
      headOfGovernment:{id:"premier",name:"Ada"},headOfState:{id:"president",name:"Ben"},
      legislatureSeats:100,rulingPartyIds:["labour"],coalitionPartyIds:["agrarian"],
      confidenceRules:{method:"absolute",quorum:51},officeRules:{title:"Council"},
      ...(rules && {autonomyRules:rules}),
    },
  },polityKey);
}

const step = (actor,developments = [],options = {}) =>
  resolvePoliticalAutonomy({date:start,polityKey,actor,developments,...options});
const result = (out,kind) => out.reports.find(row=>row.kind === kind)?.result;
const follow = out => JSON.parse(JSON.stringify({
  memory:out.memory,obligations:out.obligations.map((ob,i)=>({...ob,id:"ob-"+i})),
}));

function apply(actor,out,date = start) {
  const world = {politicalActors:{byPolity:{[polityKey]:actor}}};
  for (const {op,polityKey,argsJson} of out.operations) {
    const changed = applyPoliticalActorOperation(world,{op,polityKey,...JSON.parse(argsJson)},{eventDate:date,strictElectionTransitions:true});
    assert.equal(changed.applied,true,changed.error);
  }
  return world.politicalActors.byPolity[polityKey];
}

test("unconfigured worlds are quiet and invalid provisions do not become authority", () => {
  for (const rules of [{bargainingDays:0},{confidenceDays:366},{confidenceDays:0.1},{loss:"dismiss"},
    {independents:"yes"},{confidenceTrigger:"always"},{claim:"trust me"},[]]) assert.ok(politicalAutonomyRulesError(rules));
  assert.equal(politicalAutonomyRulesError(division),"");
  assert.equal(politicalAutonomyRulesError(null),"");
  const actor = fixture();
  const idle = step(actor);
  assert.equal(idle.memory,undefined);
  assert.deepEqual(idle.reports,[]);
  for (const invalid of [{...actor,politicalSystem:{type:"presidential_republic"}},
    {...actor,parties:[...actor.parties,actor.parties[0]]},fixture({loss:"dismiss"})]) {
    const out = step(invalid,[withdrawal]);
    assert.equal(out.decisions[0].status,"deferred");
    assert.deepEqual(out.operations,[]);
    assert.deepEqual(out.reports,[]);
  }
});

test("43 seats can sustain a minority. An objection, a withdrawal and a coalition exit are different acts", () => {
  const actor = fixture();
  const snapshot = structuredClone(actor);
  const issue = step(actor,[{...withdrawal,mode:"issue",issue:"agriculture"}]);
  assert.equal(issue.memory,undefined);
  assert.deepEqual(issue.operations,[]);
  const out = step(actor,[withdrawal]);
  assert.equal(result(out,"withdraw_support").seats,43);
  assert.equal(result(out,"confidence"),undefined);
  assert.deepEqual(out.operations,[]);
  assert.deepEqual(out.obligations,[]);
  const after = step(actor,[withdrawal],follow(out));
  assert.equal(after.decisions[0].status,"rejected");
  assert.deepEqual(after.reports,[]);
  const exit = step(actor,[{...withdrawal,mode:"coalition"}]);
  assert.equal(exit.decisions[0].status,"confirmed");
  const changed = apply(actor,exit);
  assert.deepEqual(changed.government.coalitionPartyIds,[]);
  assert.equal(changed.parties[1].role,"opposition");
  assert.equal(changed.parties[1].seats,10);
  assert.deepEqual(changed.government.headOfGovernment,actor.government.headOfGovernment);
  assert.deepEqual(changed.politicalSystem,actor.politicalSystem);
  assert.deepEqual(actor,snapshot);
});

test("a party must actually support the sitting cabinet and a local act cannot unseat it", () => {
  const actor = fixture(division);
  for (const fields of [{partyId:"Farmers"},{partyId:"centre"},{partyId:"labour"},{scope:"local"},{mode:"future"}]) {
    const out = step(actor,[{...withdrawal,...fields}],{player:true});
    assert.notEqual(out.decisions[0].status,"confirmed");
    assert.deepEqual(out.reports,[]);
    assert.deepEqual(out.operations,[]);
  }
});

test("only an explicit loss rule limits the incumbent after a quorate vote", () => {
  const actor = fixture(division);
  const snapshot = structuredClone(actor);
  const out = step(actor,[withdrawal]);
  const tally = result(out,"confidence");
  assert.deepEqual([tally.yes,tally.no,tally.threshold,tally.passed],[43,57,51,false]);
  assert.equal(out.obligations[0].kind,"formation_review");
  assert.deepEqual(JSON.parse(out.operations[0].argsJson),{patch:{status:"caretaker"}});
  const after = apply(actor,out);
  assert.deepEqual(after.government,{...actor.government,status:"caretaker"});
  assert.deepEqual(after.parties,actor.parties);
  assert.deepEqual(actor,snapshot);
  const review = step(fixture({...division,loss:"review"}),[withdrawal]);
  assert.equal(result(review,"confidence").passed,false);
  assert.deepEqual(review.operations,[]);
  assert.equal(review.obligations[0].kind,"confidence_review");
});

test("the native roll-call counts vacancies, unaffiliated voters and abstentions. No quorum is not defeat", () => {
  const actor = fixture({...division,independents:"abstain"});
  actor.parties[3].seats = 24;
  actor.government.legislatureIndependentSeats = 8;
  actor.government.legislatureVacancies = 6;
  actor.government.confidenceRules = {method:"simple",quorum:95};
  const out = step(actor,[withdrawal]);
  const tally = result(out,"confidence");
  assert.deepEqual([tally.yes,tally.no,tally.abstain,tally.absent,tally.threshold,tally.passed],[43,43,8,0,44,null]);
  assert.deepEqual(out.operations,[]);
  assert.equal(out.obligations[0].kind,"confidence_review");
  actor.government.autonomyRules.independents = "review";
  assert.equal(result(step(actor,[withdrawal]),"confidence"),undefined);
  delete actor.government.legislatureIndependentSeats;
  const incomplete = step(actor,[withdrawal]);
  assert.equal(result(incomplete,"withdraw_support").seats,null);
  assert.equal(result(incomplete,"confidence"),undefined);
  assert.deepEqual(incomplete.operations,[]);
});

test("conditional support is separate from office. Player silence never signs a bargain", () => {
  const actor = fixture({...division,confidenceDays:4,bargainingDays:2});
  const first = step(actor,[withdrawal],{player:true});
  assert.equal(result(first,"bargain").partyId,"commerce");
  assert.deepEqual(first.obligations.map(row=>row.due),[day(2),day(4)]);
  const saved = follow(first);
  const fields = {date:day(2),player:true,...saved};
  const accept = resolution("bargain",{act:"accept",partyId:"commerce"},day(2));
  const expired = step(actor,[accept],fields);
  assert.equal(expired.decisions[0].status,"deferred");
  assert.equal(result(expired,"bargain").act,"expired");
  assert.deepEqual(expired.memory.outside,[]);
  const accepted = step(actor,[{...accept,authorized:true}],fields);
  assert.deepEqual(accepted.memory.outside,["commerce"]);
  assert.deepEqual(accepted.cancelIds,["ob-0"]);
  assert.deepEqual(accepted.operations,[]);
  const autonomous = step(actor,[],{...fields,player:false});
  assert.deepEqual(autonomous.memory,accepted.memory);
  for (const [choice,passes] of [[accepted,true],[expired,false]]) {
    const voted = step(actor,[],{date:day(4),player:true,memory:choice.memory,obligations:saved.obligations.slice(1)});
    const tally = result(voted,"confidence");
    assert.equal(tally.passed,passes);
    assert.equal(tally.yes,passes ? 52 : 43);
    assert.deepEqual(voted.cancelIds,["ob-1"]);
    assert.equal(voted.operations.length,passes ? 0 : 1);
  }
  assert.deepEqual(saved,follow(first));
});

test("cabinet changes cancel stale commitments, decisions and pending votes", () => {
  const actor = fixture({...division,confidenceDays:4,bargainingDays:2});
  const saved = follow(step(actor,[withdrawal]));
  actor.government.headOfGovernment = {name:"New",id:"new"};
  const next = step(actor,[],{date:day(4),...saved});
  assert.deepEqual(next.cancelIds.sort(),["ob-0","ob-1"]);
  assert.deepEqual(next.reports,[]);
  assert.deepEqual(next.operations,[]);
});

test("known divisions override assumed loyalties. A malformed vote cannot erase an independent withdrawal", () => {
  const actor = fixture({loss:"caretaker"});
  const proposal = resolution("confidence",{act:"confidence",votes:vote});
  const out = step(actor,[withdrawal,{...proposal,votes:vote.slice(1)}]);
  assert.deepEqual(out.decisions.map(row=>row.status),["confirmed","deferred"]);
  assert.equal(result(out,"withdraw_support").seats,43);
  assert.equal(result(out,"confidence"),undefined);
  assert.deepEqual(out.operations,[]);
  const valid = step(actor,[proposal]);
  assert.equal(result(valid,"confidence").yes,43);
  assert.equal(result(valid,"confidence").abstain,9);
  assert.equal(result(valid,"caretaker").act,"caretaker");
  const investiture = step(actor,[{...proposal,act:"investiture"}]);
  assert.deepEqual(investiture.operations,[]);
  assert.equal(investiture.obligations[0].kind,"formation_review");
});

test("the public return permits talks and agreement, never automatic investiture or an implicit player order", () => {
  const actor = fixture(division);
  const result = {kind:"legislative",scope:"national",outcome:"held",id:"election"};
  const records = [record("election",result)];
  const proposal = resolution("formation",{act:"agreement",partyIds:["labour","commerce"],electionId:"election"});
  for (const options of [{records:[]},{records,player:true},{records:[record("election",{...result,scope:"local"})]}]) {
    const unresolved = step(actor,[proposal],options);
    assert.equal(unresolved.decisions[0].status,"deferred");
    assert.deepEqual(unresolved.operations,[]);
  }
  const out = step(actor,[{...proposal,authorized:true}],{records,player:true});
  assert.equal(out.decisions[0].status,"confirmed");
  assert.equal(out.reports[0].result.seats,52);
  assert.deepEqual(out.operations,[]);
  assert.equal(out.obligations[0].kind,"formation_review");
  assert.equal(records.length,1);
});

test("only material public objections open negotiations. Persistence and capacity are required for autonomous withdrawal", () => {
  const actor = fixture({bargainingDays:3});
  const party = actor.parties[1];
  party.politicalResponse = {organization:76,credibility:80,issues:{economic_stress:{sensitivity:92}}};
  actor.politicalPressures = {updatedAt:start,issues:{economic_stress:{strain:80}}};
  actor.behavioralDisposition = {updatedAt:start,riskTolerance:70};
  const reaction = record("reaction",{stance:"oppose",intensity:"major",issue:"economic_stress",objective:"Relief",actorId:party.id});
  for (const hidden of [{private:true},{date:day(1)},{status:"pending"}])
    assert.deepEqual(step(actor,[],{records:[{...reaction,...hidden}]}).reports,[]);
  const options = {player:true,records:[reaction]};
  const first = step(actor,[],options);
  assert.equal(result(first,"bargain").type,"demand");
  assert.equal(result(first,"withdraw_support"),undefined);
  const atTerm = {...options,...follow(first),date:day(3)};
  const expired = step(actor,[],atTerm);
  assert.equal(result(expired,"withdraw_support").seats,43);
  assert.doesNotMatch(JSON.stringify(expired.reports),/riskTolerance|economic_stress|organization|credibility|strain/);
  party.politicalResponse.inertia = 90;
  assert.equal(result(step(actor,[],atTerm),"withdraw_support"),undefined);
  party.politicalResponse.inertia = 10;
  const settled = record("reaction",{...reaction.result,stance:"resolved"},day(1));
  assert.equal(result(step(actor,[],{...atTerm,records:[reaction,settled]}),"withdraw_support"),undefined);
});

test("the campaign calendar replays a year identically in daily, weekly, four-week and single steps", () => {
  function run(stride,player,agreement) {
    const actor = fixture({...division,bargainingDays:2,confidenceDays:4});
    let world = {politicalActors:{byPolity:{[polityKey]:actor}}};
    const original = structuredClone(world);
    const rows = [{...withdrawal,mode:"coalition",eventId:"resignation"}];
    if (agreement) rows.push(resolution("bargain",{act:"accept",partyId:"commerce",authorized:true,eventId:"agreement"},day(2)));
    for (let n = -1; n < 365; n += stride) {
      world = JSON.parse(JSON.stringify(advancePoliticalAuthority(world,rows,{
        originDate:day(n),targetDate:day(Math.min(365,n+stride)),players:player ? [polityKey] : [],
      })));
    }
    assert.deepEqual(actor,original.politicalActors.byPolity[polityKey]);
    return world;
  }
  for (const [player,agreement] of [[false,false],[true,false],[true,true]]) {
    const campaign = run(366,player,agreement);
    const actor = campaign.politicalActors.byPolity[polityKey];
    const {decisions,obligations,history} = campaign.politicalAuthority;
    const caretaker = player && !agreement;
    assert.equal(actor.government.status,caretaker ? "caretaker" : undefined);
    assert.deepEqual(actor.government.coalitionPartyIds,[]);
    assert.equal(decisions[withdrawal.id].status,"confirmed");
    assert.deepEqual(obligations.filter(row=>!row.closed).map(row=>row.kind),caretaker ? ["formation_review"] : []);
    const divisions = history.filter(row=>row.kind === "confidence");
    assert.equal(divisions.length,1);
    assert.equal(divisions[0].date,day(4));
    assert.equal(divisions[0].result.yes,caretaker ? 43 : 52);
    for (const stride of [1,7,28]) assert.deepEqual(run(stride,player,agreement),campaign);
  }
});

test("same-day withdrawal, division and caretaker review survive normal campaign reload and retry", () => {
  const opening = normalizeWorldState({ownerCodes:[polityKey],customRegions:true,
    polityOverrides:{[polityKey]:{name:polityKey,status:"active"}},politicalActors:{byPolity:{[polityKey]:fixture(division)}}});
  const rows = [{...withdrawal,mode:"coalition"}];
  const world = advancePoliticalAuthority(opening,rows,{originDate:day(-1),targetDate:start,players:[polityKey]});
  const saved = JSON.parse(JSON.stringify(world));
  const reload = normalizeWorldState(structuredClone(saved));
  assert.deepEqual(reload.politicalAuthority,saved.politicalAuthority);
  assert.deepEqual(reload.politicalActors.byPolity[polityKey],saved.politicalActors.byPolity[polityKey]);
  assert.equal(reload.politicalActors.byPolity[polityKey].government.status,"caretaker");
  const tally = reload.politicalAuthority.history.find(row=>row.kind === "confidence").result;
  assert.deepEqual([tally.yes,tally.no,tally.passed],[43,57,false]);
  const replay = advancePoliticalAuthority(reload,rows,{originDate:start,targetDate:day(1),players:[polityKey]});
  assert.deepEqual(replay.politicalAuthority,saved.politicalAuthority);
});

test("a native confirmed division governs once, without republishing it or accepting a forged verdict", () => {
  const actor = fixture({loss:"caretaker"});
  const proposal = resolution("confidence",{act:"confidence",votes:vote});
  const tally = result(step(actor,[proposal]),"confidence");
  const existing = record("confidence",tally);
  const out = step(actor,[],{records:[existing]});
  assert.equal(result(out,"confidence"),undefined);
  assert.equal(result(out,"caretaker").act,"caretaker");
  assert.equal(out.operations.length,1);
  const retry = step(actor,[proposal],{...follow(out),records:[existing]});
  assert.deepEqual(retry.operations,[]);
  for (const invalid of [{...existing,date:day(1)},{...existing,private:true},
    {...existing,result:{...tally,passed:true}},{...existing,result:{...tally,votes:undefined}}])
    assert.deepEqual(step(actor,[],{records:[invalid]}).operations,[]);
  const next = record("government",{act:"appointment"});
  assert.deepEqual(step(actor,[],{records:[existing,next]}).operations,[]);
});

test("a capable opposition can challenge a minority only under a motion procedure", () => {
  const actor = fixture({...division,confidenceTrigger:"motion"});
  actor.parties[3].politicalResponse = {organization:70,credibility:80};
  actor.politicalPressures = {updatedAt:start,issues:{economic_stress:{strain:80}}};
  const reaction = record("reaction",{stance:"oppose",intensity:"major",issue:"economic_stress",objective:"Relief",actorId:"centre"});
  const options = {records:[reaction],player:true};
  const out = step(actor,[withdrawal],options);
  assert.equal(result(out,"motion").partyId,"centre");
  const tally = result(out,"confidence");
  assert.deepEqual([tally.act,tally.yes,tally.passed],["no-confidence",57,true]);
  assert.equal(result(out,"caretaker").act,"caretaker");
  actor.government.autonomyRules.confidenceTrigger = "none";
  assert.equal(result(step(actor,[withdrawal],options),"confidence"),undefined);
});

test("issue disputes, later coalition exits and obsolete cabinet targets stay separate", () => {
  const actor = fixture();
  actor.government.cabinetId = "current";
  const issue = step(actor,[{...withdrawal,issue:"land",target:"current"}]);
  assert.equal(result(issue,"withdraw_support").mode,"issue");
  assert.equal(issue.memory,undefined);
  const old = step(actor,[{...withdrawal,target:"previous"}]);
  assert.equal(old.decisions[0].status,"deferred");
  assert.deepEqual(old.reports,[]);
  const first = step(actor,[withdrawal]);
  const leave = step(actor,[{...withdrawal,id:"quit",mode:"coalition",date:day(1)}],{date:day(1),...follow(first)});
  assert.equal(result(leave,"withdraw_support").seats,43);
  assert.deepEqual(apply(actor,leave,day(1)).government.coalitionPartyIds,[]);
});

test("incompatible responses cannot decide a bargain by ID or input order", () => {
  const actor = fixture({bargainingDays:2});
  const first = step(actor,[withdrawal]);
  const rows = ["accept","reject"].map(act=>resolution("bargain",{act,id:act,partyId:"commerce",authorized:true},day(1)));
  for (const choices of [rows,rows.slice().reverse()]) {
    const out = step(actor,choices,{player:true,date:day(1),...follow(first)});
    assert.deepEqual(out.decisions.map(d=>d.status),["deferred","deferred"]);
    assert.deepEqual(out.memory,first.memory);
    assert.deepEqual(out.cancelIds,[]);
    assert.deepEqual(out.reports,[]);
  }
});

test("a promise of talks has an independent public follow-up until the dispute is settled", () => {
  const actor = fixture({bargainingDays:2});
  actor.government.stability = 10;
  const objection = record("reaction",{stance:"oppose",intensity:"major",issue:"economic_stress",objective:"Relief",actorId:"agrarian"});
  const offer = step(actor,[],{records:[objection]});
  const accepted = step(actor,[],{date:day(2),...follow(offer),records:[objection]});
  assert.equal(result(accepted,"bargain").act,"accept");
  assert.equal(accepted.obligations[0].kind,"bargain_review");
  assert.deepEqual(accepted.operations,[]);
  const records = [objection,record("reaction",{...objection.result,stance:"resolved"},day(3))];
  const resolved = step(actor,[],{date:day(3),...follow(accepted),records});
  assert.deepEqual(resolved.cancelIds,["ob-0"]);
  assert.deepEqual(resolved.obligations,[]);
});

test("reappointing the same premier ends caretaker review and old pledges", () => {
  const actor = fixture(division);
  const lost = step(actor,[withdrawal]);
  const caretaker = apply(actor,lost);
  const awaiting = step(caretaker,[],{date:day(1),...follow(lost)});
  assert.deepEqual(awaiting.cancelIds,[]);
  const returned = step(actor,[],{date:day(2),...follow(lost)});
  assert.deepEqual(returned.cancelIds,["ob-0"]);
  assert.deepEqual(returned.memory.withdrawn,[]);
  assert.deepEqual(returned.operations,[]);
});

test("a fresh national chamber cannot inherit a pending division or accept old seat offers", () => {
  const actor = fixture({...division,bargainingDays:2,confidenceDays:4});
  const first = follow(step(actor,[withdrawal],{player:true}));
  const tally = {kind:"legislative",scope:"national",outcome:"held",id:"fresh"};
  const election = record("election",tally,day(1));
  const accept = resolution("bargain",{act:"accept",partyId:"commerce",authorized:true},day(1));
  for (const other of [{...election,private:true},{...election,status:"partial"},
    {...election,result:{...tally,scope:"local"}},{...election,result:{...tally,kind:"head-of-state"}}]) {
    const current = step(actor,[accept],{date:day(1),player:true,...first,records:[other]});
    assert.equal(current.decisions[0].status,"confirmed");
    assert.equal(current.memory.motion.due,day(4));
  }
  const fresh = step(actor,[accept],{date:day(1),player:true,...first,records:[election]});
  assert.notEqual(fresh.decisions[0].status,"confirmed");
  assert.deepEqual(fresh.cancelIds.sort(),["ob-0","ob-1"]);
  assert.equal(fresh.memory.motion,undefined);
  assert.deepEqual(fresh.memory.outside,[]);
  assert.deepEqual(fresh.memory.withdrawn,["agrarian"]);
  assert.deepEqual(fresh.operations,[]);
  assert.equal(fresh.obligations.filter(row=>row.kind==="confidence_review").length,1);
  const after = step(actor,[],{date:day(4),player:true,...follow(fresh),records:[election]});
  assert.equal(result(after,"confidence"),undefined);
  assert.equal(result(after,"caretaker"),undefined);
  assert.equal(after.obligations.some(row=>row.kind==="confidence_review"),false);
});

test("a new return retires only a review bound to the superseded election", () => {
  const actor = fixture(division);
  const earlier = record("election",{kind:"legislative",scope:"national",outcome:"held",id:"first"});
  const proposal = resolution("formation",{act:"agreement",partyIds:["labour","commerce"],electionId:"first"});
  const agreed = follow(step(actor,[proposal],{records:[earlier]}));
  const latest = record("election",{...earlier.result,id:"second"},day(1));
  const updated = step(actor,[],{date:day(1),...agreed,records:[earlier,latest]});
  assert.deepEqual(updated.cancelIds,["ob-0"]);
  const caretaker = step(actor,[withdrawal],{records:[earlier]});
  const awaiting = step(apply(actor,caretaker),[],{date:day(1),...follow(caretaker),records:[earlier,latest]});
  assert.deepEqual(awaiting.cancelIds,[]);
  assert.deepEqual(awaiting.operations,[]);
});

test("a local or stale reply cannot veto a current national bargain", () => {
  const actor = fixture({bargainingDays:2});
  actor.government.cabinetId = "current";
  const first = follow(step(actor,[withdrawal],{player:true}));
  const yes = resolution("bargain",{act:"accept",partyId:"commerce",authorized:true,target:"current"},day(1));
  for (const fields of [{scope:"local"},{target:"obsolete"}]) {
    const no = {...yes,id:"no",act:"reject",...fields};
    for (const rows of [[yes,no],[no,yes]]) {
      const out = step(actor,rows,{date:day(1),player:true,...first});
      assert.equal(out.decisions.find(r=>r.id===yes.id).status,"confirmed");
      assert.notEqual(out.decisions.find(r=>r.id===no.id).status,"confirmed");
      assert.deepEqual(out.memory.outside,["commerce"]);
      assert.deepEqual(out.cancelIds,["ob-0"]);
    }
  }
});

test("an outstanding offer cannot silently commit a different number of seats", () => {
  const actor = fixture({bargainingDays:2});
  const first = follow(step(actor,[withdrawal]));
  actor.parties[2].seats = 6;
  actor.parties[3].seats = 41;
  const accept = resolution("bargain",{act:"accept",partyId:"commerce",authorized:true},day(2));
  for (const rows of [[],[accept]]) {
    const out = step(actor,rows,{date:day(2),player:!!rows.length,...first});
    assert.notEqual(out.decisions[0]?.status,"confirmed");
    assert.deepEqual(out.cancelIds,["ob-0"]);
    assert.deepEqual(out.memory.outside,[]);
    assert.equal(result(out,"bargain")?.act,"expired");
    assert.deepEqual(out.operations,[]);
  }
});

test("a resolved demand cannot cause a new promise of talks at the old deadline", () => {
  const actor = fixture({bargainingDays:2});
  const objection = record("reaction",{stance:"oppose",intensity:"major",issue:"economic_stress",objective:"Relief",actorId:"agrarian"});
  const offer = step(actor,[],{records:[objection]});
  const settled = record("reaction",{...objection.result,stance:"resolved"},day(1));
  const accept = resolution("bargain",{act:"accept",partyId:"agrarian",authorized:true},day(2));
  const out = step(actor,[accept],{date:day(2),player:true,...follow(offer),records:[objection,settled]});
  assert.notEqual(out.decisions[0].status,"confirmed");
  assert.deepEqual(out.cancelIds,["ob-0"]);
  assert.deepEqual(out.obligations,[]);
  assert.deepEqual(out.memory.withdrawn,[]);
  assert.equal(result(out,"bargain")?.act,"expired");
});

test("an interrupted legislature cannot resume expired motions or accept offers from before the interruption", () => {
  const actor = fixture({...division,bargainingDays:2,confidenceDays:4});
  const first = follow(step(actor,[withdrawal],{player:true}));
  first.obligations.push({id:"office",kind:"confidence",officeId:"speaker"},
    {id:"foreign",kind:"bargain",polityKey:"Elsewhere"},{id:"closed",kind:"confidence",closed:start});
  const frozen = structuredClone(first);
  for (const change of [{inactive:true},{type:"military_regime"},{legislature:"none"},{legislature:"appointed"}]) {
    const current = structuredClone(actor);
    if (change.type) current.politicalSystem.type = change.type;
    if (change.legislature) current.government.constitution = {legislature:change.legislature};
    const suspended = step(current,[],{...first,date:day(1),inactive:change.inactive});
    assert.deepEqual(suspended.cancelIds.sort(),["ob-0","ob-1"]);
    assert.equal(suspended.memory.motion,undefined);
    assert.deepEqual(suspended.memory.offers,[]);
    assert.deepEqual(suspended.memory.withdrawn,["agrarian"]);
    assert.deepEqual(suspended.reports,[]);
    assert.deepEqual(suspended.operations,[]);
    assert.deepEqual(suspended.obligations,[]);
    const still = step(current,[],{...follow(suspended),date:day(5),inactive:change.inactive});
    const accept = resolution("bargain",{act:"accept",partyId:"commerce",authorized:true},day(6));
    const restored = step(actor,[accept],{...follow(still),date:day(6),player:true});
    assert.notEqual(restored.decisions[0].status,"confirmed");
    assert.equal(result(restored,"confidence"),undefined);
    assert.deepEqual(restored.memory.outside,[]);
    assert.deepEqual(restored.memory.withdrawn,["agrarian"]);
    assert.deepEqual(restored.operations,[]);
    assert.equal(restored.obligations.filter(row=>row.kind==="confidence_review").length,1);
    const later = step(actor,[],{...follow(restored),date:day(7),player:true});
    assert.equal(later.obligations.some(row=>row.kind==="confidence_review"),false);
  }
  assert.deepEqual(first,frozen);
});

test("dissolution defers new votes and does not manufacture the loss of parliamentary support", () => {
  const actor = fixture(division);
  const out = step(actor,[withdrawal,resolution("confidence",{act:"confidence",votes:vote})],{inactive:true});
  assert.deepEqual(out.decisions.map(row=>row.status),["deferred","deferred"]);
  assert.deepEqual(out.reports,[]);
  assert.deepEqual(out.operations,[]);
  assert.deepEqual(out.obligations,[]);
  assert.equal(out.memory,undefined);
});

test("prior outside pledges cannot supply votes when parliamentary authority returns", () => {
  const actor = fixture({...division,confidenceDays:4,bargainingDays:2});
  const first = follow(step(actor,[withdrawal],{player:true}));
  const accepted = step(actor,[],{...first,date:day(2)});
  assert.deepEqual(accepted.memory.outside,["commerce"]);
  const paused = step(actor,[],{...follow(accepted),date:day(3),inactive:true});
  assert.deepEqual(paused.memory.outside,[]);
  assert.deepEqual(paused.memory.withdrawn,["agrarian"]);
  const roll = resolution("confidence",{act:"confidence",authorized:true},day(5));
  const resumed = step(actor,[roll],{...follow(paused),date:day(5),player:true});
  assert.equal(result(resumed,"confidence").yes,43);
  assert.equal(result(resumed,"confidence").passed,false);
  assert.equal(result(resumed,"caretaker").act,"caretaker");
});

test("a stale seat count cannot supply votes, abstentions, quorum or an agreement for an ineligible party", () => {
  const ordinary = [ballot("labour",43,0),ballot("agrarian",10,0),ballot("commerce",0,9)];
  const motion = (row) => resolution("confidence",{act:"confidence",votes:[...ordinary,row]});
  for (const flags of [{role:"banned"},{role:"underground"},{role:"exile"},{role:"extraParliamentary"},{residual:true}]) {
    const actor = fixture(division);
    Object.assign(actor.parties[3],flags);
    const opening = structuredClone(actor);
    for (const invalid of [motion(ballot("centre",38,0)),motion(ballot("centre",0,38)),
      motion(ballot("centre",0,0,1,37)),resolution("confidence",{act:"confidence",authorized:true})]) {
      const out = step(actor,[invalid]);
      assert.equal(out.decisions[0].status,"deferred");
      assert.equal(result(out,"confidence"),undefined);
      assert.deepEqual(out.operations,[]);
    }
    const automatic = step(actor,[withdrawal]);
    assert.equal(result(automatic,"confidence"),undefined);
    assert.ok(automatic.obligations.some(row=>row.kind==="confidence_review"));
    const world = {politicalActors:{byPolity:{[polityKey]:actor}},
      politicalRecords:[record("election",{kind:"legislative",scope:"national",outcome:"held",id:"election"})]};
    const talks = resolveCampaignProposal(world,{polityKey,kind:"formation",act:"agreement",
      partyIds:["labour","centre"],summary:"Proposed cabinet",electionId:"election"},{date:start,event:{id:"article",date:start}});
    assert.equal(talks.status,"pending");
    const absent = motion(ballot("centre",0,0,0,38));
    const counted = result(step(actor,[absent]),"confidence");
    assert.deepEqual([counted.yes,counted.no,counted.absent,counted.threshold,counted.passed],[53,9,38,51,true]);
    assert.deepEqual(actor,opening);
    actor.government.confidenceRules.quorum = 63;
    const missed = result(step(actor,[absent]),"confidence");
    assert.equal(missed.quorate,false);
    assert.equal(missed.passed,null);
  }
});

test("an elected body abroad can hear active independent deputies and a separate unaffiliated roll", () => {
  const actor = fixture(division);
  Object.assign(actor.government,{status:"in exile",legislatureSeats:102,legislatureIndependentSeats:2});
  actor.parties[3].name = "Independent deputies";
  const votes = [ballot("labour",43,0),ballot("agrarian",10,0),ballot("commerce",0,9),ballot("centre",0,38)];
  const out = step(actor,[resolution("confidence",{act:"confidence",votes,independents:{yes:2,no:0,abstain:0,absent:0}})]);
  const counted = result(out,"confidence");
  assert.deepEqual([counted.yes,counted.no,counted.threshold,counted.passed],[55,47,52,true]);
  assert.deepEqual(out.operations,[]);
});

function formationFixture() {
  const vote = record("election",{kind:"legislative",scope:"national",outcome:"held",id:"current",
    results:[{partyId:"labour",seats:43},{partyId:"centre",seats:38}]});
  const world = {politicalActors:{byPolity:{[polityKey]:fixture(division)}},politicalRecords:[vote]};
  const ask = (act,partyIds = ["labour","commerce"]) => resolveCampaignProposal(world,
    {kind:"formation",act,polityKey,partyIds,electionId:"current",summary:"Public negotiations."},
    {date:day(1),event:{id:"article",date:day(1)}});
  return {vote,world,ask,view:()=>politicalCampaignView(world,polityKey,day(1))};
}

test("a coalition requires distinct parties while a sole party can report talks and their failure", () => {
  const {world,ask,view} = formationFixture();
  const solo = ["labour"];
  assert.equal(ask("agreement",solo).status,"pending");
  assert.equal(ask("agreement",["labour","Labour"]).status,"pending");
  assert.equal(ask("agreement").status,"confirmed");
  assert.equal(ask("failed",solo).status,"pending");
  const talks = ask("talks",solo);
  assert.equal(talks.status,"confirmed");
  world.politicalRecords.push(record("formation",talks.result),record("formation",{...talks.result,act:"agreement"}));
  assert.equal(view().formation.status,"talks");
  assert.equal(ask("failed",solo).status,"confirmed");
  assert.equal(ask("failed",["centre"]).status,"pending");
});

test("inconsistent returns confer no bargaining authority and equivalent copies never reopen a cabinet", () => {
  for (const change of [{id:"other"},{results:[{partyId:"labour",seats:44},{partyId:"centre",seats:37}]}]) {
    const {vote,world,ask,view} = formationFixture();
    world.politicalRecords.push({...vote,id:"second",result:{...vote.result,...change}});
    for (let i=0;i<2;++i) {
      assert.equal(ask("agreement").status,"pending");
      assert.equal(view().formation,null);
      assert.equal(view().lastElection,null);
      world.politicalRecords.reverse();
    }
  }
  const {vote,world,ask,view} = formationFixture();
  const repeat = {...vote,id:"repeat",result:{...vote.result,results:[...vote.result.results].reverse()}};
  world.politicalRecords.push(record("government",{act:"formation",electionId:"current"}),repeat);
  assert.equal(view().formation.status,"formed");
  assert.equal(ask("agreement").status,"pending");
});

test("future, stale, private and incomplete returns cannot displace a public mandate", () => {
  for (const change of [{private:true},{status:"partial"},{stale:true},{date:day(2)},
    {result:{stale:true}},{result:{date:day(2)}},{result:{heldDate:day(2)}}]) {
    const {vote,world,ask,view} = formationFixture();
    world.politicalRecords.push({...vote,id:"copy",date:day(1),...change,
      result:{...vote.result,id:"other",...change.result}});
    assert.equal(view().lastElection.id,"current");
    assert.equal(ask("agreement").status,"confirmed");
  }
});

test("executive claims share one certified winner across display, saved evidence and appointment", () => {
  const {world,view} = formationFixture();
  const result = {id:"runoff",scope:"national",kind:"head-of-state",outcome:"held",winnerId:"one",
    results:[{candidateId:"one",candidateName:"Ada",votes:62},{candidateId:"two",candidateName:"Ben",votes:38}]};
  const executive = record("election",result);
  const dependency = () => certifiedMandate(world.politicalRecords,polityKey,day(1),result.id);
  for (const change of [{id:"other"},{winnerId:"two"},{kind:"head-of-government"},
    {results:[{...result.results[0],candidateName:"Una"},result.results[1]]}]) {
    const other = {...executive,id:"alternate",result:{...result,...change}};
    for (const rows of [[executive,other],[other,executive]]) {
      world.politicalRecords = rows;
      assert.equal(dependency(),undefined);
      assert.equal(view().inauguration,undefined);
      assert.equal(view().lastElection,null);
    }
  }
  world.politicalRecords = [executive,{...executive,id:"copy",result:{...result,results:[...result.results].reverse()}}];
  assert.equal(dependency(),executive);
  assert.equal(view().inauguration.winnerId,"one");
  world.politicalRecords.splice(1,0,record("leadership",{act:"inauguration",electionId:"runoff",headOfState:{id:"one"}}));
  assert.equal(view().inauguration,undefined);
  world.politicalRecords = [executive,{...executive,date:day(1)}];
  assert.equal(dependency(),undefined);
  assert.equal(view().inauguration,undefined);
});

test("disputed and future returns cannot cancel a prior formation obligation", () => {
  const actor = fixture(division);
  const old = record("election",{kind:"legislative",scope:"national",outcome:"held",id:"first"});
  const proposal = resolution("formation",{act:"agreement",partyIds:["labour","commerce"],electionId:"first"});
  const agreed = follow(step(actor,[proposal],{records:[old]}));
  const later = record("election",{...old.result,id:"second"},day(1));
  const conflict = record("election",{...old.result,id:"third"},day(1));
  for (const claims of [[later,conflict],[conflict,later],[{...later,result:{...later.result,heldDate:day(2)}}]]) {
    const out = step(actor,[],{date:day(1),...agreed,records:[old,...claims]});
    assert.deepEqual(out.cancelIds,[]);
    assert.deepEqual(out.operations,[]);
    assert.equal(out.memory.mandateId,"first");
  }
});

test("a receipt for another jurisdiction cannot supply a winner or consume a local oath", () => {
  const {world,view} = formationFixture();
  const result = {id:"runoff",scope:"national",kind:"head-of-state",outcome:"held",
    winnerId:"one",polityKey:"Elsewhere"};
  world.politicalRecords = [record("election",result)];
  assert.equal(certifiedMandate(world.politicalRecords,polityKey,day(1),result.id),undefined);
  assert.equal(view().inauguration,undefined);
  world.politicalRecords = [record("election",{...result,polityKey}),
    record("leadership",{act:"inauguration",electionId:"runoff",headOfState:{id:"one"},polityKey:"Elsewhere"})];
  assert.equal(view().inauguration.winnerId,"one");
});

test("malformed or restricted count entries cannot supply an appointment or appear in a public return", () => {
  for (const change of [null,[],"unknown",{private:true},{audience:["local"]},{stale:true},{date:day(1)}]) {
    const {vote,world,view,ask} = formationFixture();
    vote.result.results[0] = change && typeof change === "object" && !Array.isArray(change)
      ? {...vote.result.results[0],...change} : change;
    assert.equal(view().lastElection,null);
    assert.equal(ask("agreement").status,"pending");
    assert.equal(certifiedMandate(world.politicalRecords,polityKey,day(1),"current"),undefined);
  }
});
