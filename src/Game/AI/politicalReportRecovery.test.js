/*! erafield - public evidence in a partially settled report. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { applyPoliticalDiplomaticReports, captureRejectedPoliticalSubject, reconcilePoliticalFollowups, publicPoliticalSummary, recoverPoliticalReport } from "./politicalReportRecovery.js";
import { OFFICE_PROCEDURE } from "../../runtime/politicalTransitions.js";
import { politicalReaderEvents } from "./politicalReportStatus.js";

const id = "event-ai-r0002-20140406-001", date = "2014-04-06";
const pending = () => ({kind:"legacy",status:"pending",polityKey:"East",date,eventId:id,id:"issue",
  reason:"A generated party edit cannot certify a poll or native support estimate.",result:{op:"update-party"}});
const article = () => ({id,date,concerns:["East","West"],impacts:{},politicalOutcomeIncomplete:true,
  politicalOutcomes:[pending()],title:"Unverified",description:"Unverified",quote:{text:"Unverified"},digest:"Unverified"});
test("an unsupported office transfer cannot install the nominee when a second operation repeats it",()=>{
  const event=article();
  event.concerns=["East"];
  event.politicalOutcomes=[
    {...pending(),reason:"Duplicate political operation alongside an outcome.",result:{op:"replace-leader"}},
    {...pending(),id:"missing",reason:"leadership",result:{expected:["headOfState"]}}
  ];
  assert.match(recoverPoliticalReport(event).title,/Leadership change unconfirmed/);
  event.politicalOutcomes[1].private=true;
  assert.equal(recoverPoliticalReport(event),null);
  delete event.politicalOutcomes[1].private;
  event.impacts.politicalActorOps=[{op:"set-government",polityKey:"East"}];
  assert.equal(recoverPoliticalReport(event),null);
});

test("a protected office refusal survives a missing concerns list without confirming an election winner",()=>{
  const event=article();
  delete event.concerns;
  event.politicalOutcomes=[{...pending(),reason:OFFICE_PROCEDURE,result:{op:"replace-leader"}}];
  const [shown]=politicalReaderEvents([JSON.parse(JSON.stringify(event))]);
  assert.match(shown.title,/Transfer of office unconfirmed in East/);
  assert.match(shown.description,/separate succession decision/);
  assert.doesNotMatch(JSON.stringify(shown),/Unverified/);
  for (const extra of [{private:true},{concerns:["West"]},{id:"unrelated"},{politicalDevelopments:[{}]}])
    assert.equal(recoverPoliticalReport({...event,...extra}),null);
});

const fixture = () => {
  const update = {a:"West",b:"East",score:-42,eventIds:[id],summary:"Unverified explanation"};
  const row = {a:"East",b:"West",id:"pair",score:-42,status:"strained",updatedRound:2,lastUpdatedDate:date,sourceEventIds:[id]};
  const merge = {appliedRelationIds:["pair"],world:{relations:[row]}};
  const event = article();
  const updates = {relationUpdates:[update]};
  return {event,row,update,updates,merge};
};

test("a single public relation reading makes no claim of direction, speech or policy", () => {
  const {event,updates,merge} = fixture();
  const before = structuredClone({updates,merge});
  applyPoliticalDiplomaticReports([event],merge,updates);
  assert.match(event.title,/East.*West/);
  assert.match(event.title+" "+event.description,/-42/);
  assert.doesNotMatch(JSON.stringify(event),/Unverified|improved|worsened/);
  assert.match(event.description,/unconfirmed/);
  assert.equal(event.politicalOutcomeIncomplete,true);
  assert.deepEqual(event.politicalOutcomes,[pending()]);
  assert.deepEqual({updates,merge},before);
  assert.deepEqual(politicalReaderEvents([event]),[event]);
});

test("an applied id alone cannot promote a stale, private, unbound, or ambiguous update", () => {
  for (const change of [
    f => { f.row.lastUpdatedDate = "2014-04-07"; },
    f => { f.row.updatedRound = 1; },
    f => { f.row.score = 45; },
    f => { f.row.sourceEventIds = ["another"]; },
    f => { f.row.visibility = "private"; },
    f => { f.merge.world.relations.push({...f.row,id:"duplicate"}); },
    f => { f.event.visibleTo = ["East"]; },
    f => { f.event.politicalOutcomes[0].visibleTo = ["West"]; },
    f => { f.update.eventIds = []; },
    f => { f.update.eventIds.push("another"); },
    f => { f.update.secret = true; },
    f => { f.updates.relationUpdates.push({...f.update}); },
    f => { f.merge.appliedRelationIds.push("pair"); },
    f => { f.merge.appliedRelationIds = []; },
    f => { f.event.concerns = ["East"]; },
    f => { f.event.audience = ["East"]; },
    f => { f.event.politicalOutcomeIncomplete = false; },
    f => { f.event.politicalScriptId = "beat"; },
    f => { f.event.orderClaimEvidence = {polityKey:"East"}; },
    f => { f.event.politicalOutcomes[0].result.op = "election"; },
    f => { f.event.politicalOutcomes[0].status = "confirmed"; },
  ]) {
    const f = fixture();
    change(f);
    const before = structuredClone(f.event);
    applyPoliticalDiplomaticReports([f.event],f.merge,f.updates);
    assert.deepEqual(f.event,before,String(change));
  }
  const {event,merge,updates} = fixture();
  applyPoliticalDiplomaticReports([event,{...event}],merge,updates);
  assert.deepEqual(event,article());
});

test("a rejected party edit identifies an unverified poll, never a support reading", () => {
  const event = {...article(),concerns:["East"]};
  const old = structuredClone(event);
  const [visible] = politicalReaderEvents([event]);
  assert.match(visible.title,/Party support figures unconfirmed in East/);
  assert.doesNotMatch(visible.description,/%|Unverified/);
  assert.equal(visible.quote,undefined);
  assert.deepEqual(event,old);
  event.impacts.politicalPressureSignals = [{polityKey:"East",issue:"reform",direction:"positive",intensity:"major",contentious:true}];
  assert.match(recoverPoliticalReport(event).title,/institutional reform/);
  event.politicalOutcomes[0].reason = "Private comment from the model";
  assert.equal(recoverPoliticalReport(event),null);
});

test("a confirmed coalition agreement and a failed poll are separate from an appointment", () => {
  const event = article();
  const row = {id:"talks",eventId:id,polityKey:"West",date,kind:"formation",status:"confirmed",
    result:{act:"agreement",partyIds:["a","b"],electionId:"prior",summary:"Unverified appointment"}};
  event.politicalOutcomes.push(row);
  const report = recoverPoliticalReport(event);
  assert.match(report.title,/coalition agreement in West/);
  assert.match(report.description,/do not appoint.*unconfirmed/);
  assert.doesNotMatch(JSON.stringify(report),/Unverified/);
  for (const extra of [{private:true},{hidden:true},{id:"issue"},{status:"partial"},{date:"2014-04-05"},
      {eventId:"another"},{polityKey:"Other"},{result:{...row.result,partyIds:["a","a"]}},
      {result:{...row.result,secret:true}},{result:{...row.result,date:"2014-04-07"}}]) {
    assert.equal(recoverPoliticalReport({...event,politicalOutcomes:[pending(),{...row,...extra}]}),null);
  }
});

test("agreement lifecycle news requires a surviving public change for this pair", () => {
  const update = {id:"pact",eventIds:[id],op:"suspend",parties:["East","West"]};
  const row = {id:"pact",updatedRound:2,lastUpdatedDate:date,sourceEventIds:["older",id],status:"suspended",
    parties:["East","West"],title:"Unverified",terms:"Unverified"};
  const publish = (record,write) => {
    const event = article();
    applyPoliticalDiplomaticReports([event],{world:{agreements:[record]},appliedAgreementIds:["pact"]},
      {agreementUpdates:[write]});
    return event;
  };
  const report = publish(row,update);
  assert.match(report.title,/East and West is suspended/);
  assert.doesNotMatch(JSON.stringify(report),/Unverified/);
  assert.deepEqual(publish({...row,visibleTo:["West"]},update),article());
  assert.deepEqual(publish({...row,status:"active"},update),article());
  assert.deepEqual(publish(row,{...update,parties:["East","Third"]}),article());
  assert.deepEqual(publish(row,{...update,eventIds:["older"]}),article());
  assert.deepEqual(publish(row,{...update,op:"resume"}),article());
});

const subjectWorld = () => ({politicalActors:{byPolity:{East:{government:{headOfGovernment:{name:"Previous Premier"}}}}}});
function submission(office=false) {
  const name = office ? "Jo Dane" : "Civic Association Act";
  const event = {...article(),concerns:["East"],title:"Announcement on "+name,description:name+" takes effect."};
  delete event.politicalOutcomeIncomplete;
  delete event.politicalOutcomes;
  if (office) event.impacts.politicalActorOps = [{op:"replace-leader",polityKey:"East",
    argsJson:JSON.stringify({office:"headOfGovernment",leader:{name}})}];
  else event.politicalProposals = JSON.stringify([JSON.stringify({kind:"decision",polityKey:"East",actionId:"absent",
    name,scope:"national",disposition:"enacted",decisionType:"policy"})]);
  captureRejectedPoliticalSubject(event,subjectWorld());
  delete event.politicalProposals;
  event.title = event.description = event.digest = "Unconfirmed";
  event.politicalOutcomeIncomplete = true;
  event.impacts.politicalActorOps = [];
  if (office) event.politicalOutcomes = [{...pending(),result:{op:"replace-leader"}}];
  return event;
}
const follow = () => ({id:"next",date:"2014-04-07",concerns:["East"],kind:"player",
  title:"Protest at the assembly",description:"In response to the enactment of the Civic Association Act, protesters gathered outside. The assembly stayed open.",
  quote:{text:"Unverified"},digest:"Unverified",impacts:{politicalPressureSignals:[{polityKey:"East"}]}});

test("a rejected submission cannot become the premise of later news in the same batch", () => {
  const earlier = submission(), later = follow(), before = structuredClone(later.impacts);
  assert.equal(reconcilePoliticalFollowups([later,earlier],subjectWorld()),true);
  assert.equal(later.title,"Protest at the assembly");
  assert.match(later.description,/Protesters gathered.*assembly stayed open.*does not establish/);
  assert.equal(later.politicalOutcomeIncomplete,true);
  assert.deepEqual(later.impacts,before);
  assert.doesNotMatch(JSON.stringify([earlier,later]),/Civic Association|enactment/);
  assert.doesNotMatch(JSON.stringify(later),/Unverified/);
  assert.equal(reconcilePoliticalFollowups([later,earlier],subjectWorld()),false);
});

test("discussion, failed binding, ambiguous dates, and later valid acts are not silently replaced", () => {
  for (const change of [{description:"Opponents of the proposed Civic Association Act marched."},
      {description:"Following the enactment of the Civic Association Act II, protesters marched."},
      {date},{id},{private:true},{scriptedBeat:"official"},{visibleTo:["East"]},{concerns:["West"]},
      {politicalOutcomes:[pending()]},{politicalDevelopments:[{}]},{agency:{authority:"player-order"}}]) {
    const input={...follow(),...change}, copy=structuredClone(input);
    assert.equal(reconcilePoliticalFollowups([submission(),input],subjectWorld()),false);
    assert.deepEqual(input,copy);
  }
  for(const change of [{date:"2014-04-05"},{id:"rebased"},{secret:true},{politicalOutcomeIncomplete:false}]) {
    const earlier = Object.assign(submission(),change);
    assert.equal(reconcilePoliticalFollowups([earlier,follow()],subjectWorld()),false);
  }
  const world = subjectWorld();
  world.politicalRecords = [{polityKey:"East",kind:"decision",status:"confirmed",date,
      result:{name:"Civic Association Act",disposition:"enacted"}}];
  assert.equal(reconcilePoliticalFollowups([submission(),follow()],world),false);
  assert.equal(reconcilePoliticalFollowups([structuredClone(submission()),follow()],subjectWorld()),false);
});

test("a denied appointment does not entitle the nominee to speak as premier", () => {
  const earlier = submission(true);
  const event = {...follow(),title:"Regional talks open",description:"Prime Minister Jo Dane hosted the summit. The delegates discussed trade. The meeting was the first act of the new coastal government."};
  const criticism = {...event,id:"debate",description:"Jo Dane criticised the talks."};
  assert.equal(reconcilePoliticalFollowups([earlier,criticism],subjectWorld()),false);
  const world = subjectWorld();
  world.politicalActors.byPolity.East.government.headOfGovernment.name="Jo Dane";
  assert.equal(reconcilePoliticalFollowups([earlier,event],world),false);
  assert.equal(reconcilePoliticalFollowups([earlier,event],subjectWorld()),true);
  assert.match(event.description,/delegates discussed trade.*not been confirmed/);
  assert.doesNotMatch(JSON.stringify(event),/Jo Dane|coastal government/);
});

test("forced synopsis refresh excludes rejected material even when no surviving event is incomplete", () => {
  const event=follow();
  assert.equal(publicPoliticalSummary([event],"previous"),"previous");
  assert.equal(publicPoliticalSummary([event,{...event,id:"secret",title:"Restricted",private:true}],"previous",{rebuild:true}),event.title);
  assert.equal(publicPoliticalSummary([],"previous",{rebuild:true}),"");
});

test("a caretaker's economic bulletin keeps the figures without crediting a failed cabinet", () => {
  const world = subjectWorld();
  const government = world.politicalActors.byPolity.East.government;
  government.status = "caretaker";
  const earlier = submission(true);
  const event = {...follow(),kind:"economy",title:"Output grows",
    description:"Output rose by 3%. The Dane government welcomed the change. Imports were unchanged."};
  const saved = structuredClone(event);
  assert.equal(reconcilePoliticalFollowups([earlier,event],world),true);
  assert.match(event.description,/Output rose by 3%.*Imports were unchanged.*not been confirmed/);
  assert.doesNotMatch(event.description,/Dane/);
  assert.equal(reconcilePoliticalFollowups([earlier,{...saved,description:"Jo Dane criticised the figures."}],world),false);
  government.headOfGovernment.name="Other Dane";
  assert.equal(reconcilePoliticalFollowups([earlier,saved],world),false);
  government.headOfGovernment.name="Other Person";
  government.status="incumbent";
  assert.equal(reconcilePoliticalFollowups([earlier,saved],world),false);
});
