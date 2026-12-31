/*! erafield - public election reporting and duplicate claim safeguards. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { electionReport, pendingElectionReport, projectElectionTimeline, reconcileElectionReports, reconcileElectionTimeline } from "./electionReports.js";

const date = "2014-04-06";
const polityKey = "East";
const world = {politicalActors:{byPolity:{East:{
  polityKey, politicalSystem:{type:"presidential_republic"},
  parties:[
    {id:"a", name:"Farmers", seats:6, leader:{id:"inc", name:"Ari Hill"}},
    {id:"b", name:"Labour", seats:4, leader:{name:"Bela Rose"}},
    {id:"c", name:"Union"},
  ],
}}}};
const confirmed = (result = {}) => ({
  kind:"election", polityKey, date, status:"confirmed", reason:"Fake turnout of 90001",
  result:{id:"general", scope:"national", kind:"legislative", outcome:"held", simulated:true,
    legislatureSeats:10, results:[{partyId:"a",seats:3},{partyId:"b",seats:7},{partyId:"c",seats:0}], ...result},
});
const executive = (kind = "head-of-state") => confirmed({
  kind, id:"executive", winnerId:"Bela Rose", totalVotes:10000,
  results:[{candidateId:"inc",votes:3775},{candidateId:"Bela Rose",votes:6225}],
});
const notice = row => ({id:"certified", date, politicalOutcomes:[row]});
const pending = (kind, result, reason = "") => ({kind, polityKey, date, status:"pending", result, reason});
const placeholder = (...politicalOutcomes) => ({
  id:"old", date, concerns:[polityKey], source:"ai", kind:"world", title:"Political report from East",
  politicalOutcomeIncomplete:true, impacts:{actionIds:[], politicalActorOps:[]}, politicalOutcomes,
});
const legacy = (office = "party seat result") => placeholder(
  pending("legacy", {op:"replace-leader"}, "An election requires a certified return and a separate act for any transfer of office."),
  pending("legacy", {op:"election"}),
  pending("legacy", {expected:[office]}, office === "party seat result" ? "election-result" : "leadership"),
);

test("legislative coverage uses pre-election seats and omits unsupported gains and provider numbers", () => {
  const before = structuredClone(world);
  const report = electionReport(world, confirmed(), {basis:"Invented turnout of 11888"});
  assert.match(report.title, /Labour.*parliamentary majority.*East/);
  assert.match(report.digest, /7 of 10.*6/);
  assert.match(report.description, /Labour 7 \(\+3\).*Farmers 3 \(-3\).*Union 0/);
  assert.doesNotMatch(report.description, /Union 0 \(|90001|11888|turnout|cabinet/);
  assert.deepEqual(world, before);
  assert.equal(electionReport(world, {...confirmed(),status:"partial"}), null);
  assert.equal(electionReport(world, confirmed({outcome:"deferred"})), null);
});

test("exactly half does not give a party a majority, even with vacancies", () => {
  const row = confirmed({legislatureIndependentSeats:1, legislatureVacancies:1});
  row.result.results[1].seats = 5;
  const report = electionReport(world, row);
  assert.match(report.digest, /needs allies.*6/);
  assert.match(report.description, /Independents 1.*Vacant 1/);
  row.result.results[1].seats = 3;
  row.result.results[2].seats = 2;
  const tie = electionReport(world, row);
  assert.doesNotMatch(tie.title, /Labour|Farmers/);
  assert.match(tie.digest, /No party won/);
});

test("executive results resolve both leader representations, distinguish offices and suppress simulated counts", () => {
  const row = executive();
  const report = electionReport(world, row);
  assert.match(report.title, /Bela Rose.*presidential.*East/);
  assert.match(report.digest, /Bela Rose \(Labour\).*62.25%/);
  assert.match(report.description, /Ari Hill \(Farmers\).*37.75%.*separate inauguration/);
  assert.doesNotMatch(JSON.stringify(report), /6225|3775|10000|turnout|takes office/);
  const indirect = executive("head-of-government");
  Object.assign(indirect.result, {system:"indirect",winnerId:"inc",totalVotes:7,
    results:[{candidateId:"inc",votes:5},{candidateId:"Bela Rose",votes:2}]});
  const other = electionReport(world, indirect);
  assert.match(other.title, /Ari Hill.*head of government/);
  assert.match(other.digest, /71.43%.*electors/);
});

test("the two failed legacy claim shapes match the right contest, independent of title or array order", () => {
  const parliament = legacy();
  const president = {...legacy("headOfState"), id:"other"};
  const events = [president, parliament];
  const before = structuredClone(events);
  const retained = reconcileElectionReports(events, [notice(confirmed())]);
  assert.equal(retained.length, 1);
  assert.equal(retained[0].id, president.id);
  assert.match(retained[0].title, /Head of state vote/);
  assert.deepEqual(reconcileElectionReports(events,[notice(confirmed()),notice(executive())]), []);
  assert.deepEqual(events, before);
});

test("a named ballot absorbs only its dependent failed inauguration and cannot swallow a different claim", () => {
  const subject = {electionId:"executive"};
  const ballot = pending("election", {subject});
  const inauguration = pending("leadership", {subject:{...subject, act:"inauguration"}});
  const event = placeholder(ballot, inauguration);
  assert.deepEqual(reconcileElectionReports([event], [notice(executive())]), []);
  assert.equal(reconcileElectionReports([event], [notice(confirmed())]).length, 1);
  for (const other of [
    pending("leadership", {subject:{electionId:"other", act:"inauguration"}}),
    pending("leadership", {subject:{...subject, act:"resignation"}}),
    pending("election", {subject:{electionId:"other"}}),
    pending("party-policy", {}), {...ballot, polityKey:"West"}, confirmed(),
  ]) {
    const mixed = placeholder(ballot, other);
    assert.equal(reconcileElectionReports([mixed], [notice(executive())])[0], mixed);
    assert.equal(pendingElectionReport(mixed), null);
  }
});

test("retained events preserve operations, metadata, source references and player orders", () => {
  const original = legacy();
  const events = [
    {scriptedBeat:"beat"}, {orderClaimEvidence:{actionIds:["order"]}}, {warId:"war"}, {combatants:["East"]},
    {impacts:{actionIds:["order"]}}, {impacts:{spyOps:[{}]}}, {impacts:{politicalActorOps:[{}]}},
    {storylineIds:["story"]}, {concerns:["East","West"]}, {source:"manual"}, {id:"pinned"},
    {private:true}, {campaignId:"campaign"}, {sourceEventId:"source"}, {agency:{kind:"decision"}},
    {politicalOutcomes:[{...pending("election", {id:"general"}),status:"partial"}]},
  ].map(patch => ({...original,...patch}));
  const kept = reconcileElectionReports(events, [notice(confirmed())], {protectedIds:new Set(["pinned"])});
  assert.equal(kept.length, events.length);
  kept.forEach((value,i) => assert.equal(value, events[i]));
});

test("no speculative matches across dates, polities, ambiguous contests, or failed and deferred counts", () => {
  for (const rows of [
    [{...confirmed(),date:"2014-04-07"}], [{...confirmed(),polityKey:"West"}],
    [confirmed(),confirmed({id:"other"})], [confirmed({outcome:"deferred"})],
    [{...confirmed(),status:"pending"}],
  ]) {
    const unresolved = reconcileElectionReports([legacy()], rows.map(notice));
    assert.equal(unresolved.length, 1);
    assert.match(unresolved[0].description, /seats/);
  }
  const problem = placeholder(pending("election", {kind:"legislative"}, "Vote totals do not reconcile."));
  assert.match(pendingElectionReport(problem).description, /totals do not add up/);
  assert.equal(pendingElectionReport(placeholder(pending("legacy", {op:"replace-leader"}))), null);
});

test("only trusted incoming segments may omit kind or source before normalization", () => {
  const {kind,source,...incoming} = legacy();
  const receipts = [notice(confirmed())];
  const options = {generatedTimeline:true};
  assert.deepEqual(reconcileElectionReports([incoming], receipts), [incoming]);
  for (const event of [incoming,{...incoming,kind},{...incoming,source}]) {
    assert.deepEqual(reconcileElectionReports([event], receipts, options), []);
  }
  const reserved = [{source:"manual"},{source:"player"},{kind:"war"},{scriptedBeat:"beat"},{id:"pinned"}]
    .map(patch => ({...incoming,...patch}));
  assert.deepEqual(reconcileElectionReports(reserved, receipts, {...options,protectedIds:new Set(["pinned"])}), reserved);
});

test("a residual grouping is never a single majority party", () => {
  const aggregate = structuredClone(world);
  Object.assign(aggregate.politicalActors.byPolity.East.parties[1], {name:"Others",residual:true});
  const report = electionReport(aggregate, confirmed());
  assert.doesNotMatch(report.title, /Others|wins/);
  assert.match(report.description, /Others 7/);
});

test("unresolved native contests explain missing evidence without disclosing raw diagnostics", () => {
  const describe = reason => pendingElectionReport(placeholder(pending("election", {}, reason))).description;
  assert.match(describe("District returns are needed under this election system."), /district results/);
  assert.match(describe("The public candidate roster needs clarification."), /candidates/);
  assert.match(describe("Identify the office on the national ballot."), /office or chamber/);
  assert.doesNotMatch(describe("Untrusted claim of 6000 votes"), /6000/);
});

const capital = {kind:"city",name:"Budapest",lng:19.02218,lat:47.52572};
const storedPair = () => {
  const id = "event-ai-r0004-20140406-005", target = "event-ai-r0004-20140406-007";
  const article = {...placeholder({...pending("legacy", {op:"election"}),eventId:id}),id,places:[capital]};
  const result = {...notice({...confirmed(),eventId:target}),id:target,kind:"politics",source:"ai",concerns:[polityKey]};
  return [article,result];
};

test("a resolved map link follows the confirmed ballot without changing the saved timeline", () => {
  const [article,result] = storedPair();
  const other = {id:"independent",title:"A separate story"};
  const events = [article,other,result];
  const before = structuredClone(events);
  const projected = projectElectionTimeline(events);
  assert.deepEqual(projected,[other,{...result,places:[capital]}]);
  assert.equal(projected[0],other);
  assert.equal(projected[1].politicalOutcomes,result.politicalOutcomes);
  assert.notEqual(projected[1].places[0],capital);
  assert.equal(projectElectionTimeline(projected),projected);
  assert.deepEqual(events,before);
  assert.deepEqual(reconcileElectionReports([article],[result]),[article]);
});

test("projection leaves different rounds, mixed events, broken proof and linked content alone", () => {
  const [article,result] = storedPair();
  const crossRound = "event-ai-r0005-20140406-002";
  const record = result.politicalOutcomes[0];
  const same = (events,options) => assert.equal(projectElectionTimeline(events,options),events);
  same([article,{...result,id:crossRound,politicalOutcomes:[{...record,eventId:crossRound}]}]);
  same([article,{...result,politicalOutcomes:[{...record,eventId:"other"}]}]);
  same([article,{...result,politicalOutcomes:[{...record,result:{...record.result,simulated:false}}]}]);
  same([article,{...result,source:"manual"}]);
  same([article,result,{id:"linked",impacts:{reports:[{sourceEventId:article.id}]}}]);
  same([article,result],{protectedIds:new Set([article.id])});
  same([article,result,{...result,id:"different"}]);
  for (const patch of [
    {warId:"war"},{scriptedBeat:"beat"},{politicalOutcomeIncomplete:false},{source:"manual"},
    {storylineIds:["thread"]},{sourceEventIds:["other"]},{impacts:{actionIds:["order"]}},
    {impacts:{markerOps:[{id:"mark"}]}},{concerns:["West"]},{concerns:[polityKey,"West"]},
    {places:["city: Budapest"]},{places:[{}]},{places:[{...capital,lat:99}]},
    {politicalOutcomes:[...article.politicalOutcomes,...article.politicalOutcomes]},
  ]) same([{...article,...patch},result]);
});

test("location transfer deduplicates exact links and refuses overflow, lost metadata or an ambiguous date", () => {
  const [article,result] = storedPair();
  const another = {kind:"country",name:polityKey};
  const merged = reconcileElectionTimeline([article],[{...result,places:[another,capital]}]);
  assert.deepEqual(merged.retained,[]);
  assert.deepEqual(merged.generated[0].places,[another,capital]);
  for (const places of [[{...capital,lat:47}], ["a","b","c","d"].map(name=>({kind:"country",name}))]) {
    const target = {...result,places};
    assert.deepEqual(reconcileElectionTimeline([article],[target]),{retained:[article],generated:[target]});
  }
  const contests = [{polityKey,latestDate:date,kind:"head-of-state",id:"other"}];
  assert.deepEqual(reconcileElectionTimeline([article],[result],{contests}).retained,[article]);
  const partial = notice({...executive(),status:"partial"});
  assert.deepEqual(reconcileElectionTimeline([article],[result,partial]).retained,[article]);
});

test("two thirds is arithmetic for any chamber, without a country or an AI claim",()=>{
  const counts=seats=>confirmed({legislatureSeats:199,results:[
    {partyId:"a",seats},{partyId:"b",seats:199-seats},{partyId:"c",seats:0}]});
  const yes=electionReport(world,counts(133));
  assert.match(yes.title,/two-thirds parliamentary majority in East/);
  assert.doesNotMatch(yes.description,/National Assembly/);
  assert.doesNotMatch(electionReport(world,counts(132)).title,/two-thirds/);
  assert.match(electionReport(world,counts(132)).title,/parliamentary majority/);
});
