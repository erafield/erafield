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

test("a same-day count cannot settle another scope, party, actor or contradictory ballot identity",()=>{
  const [article,result]=storedPair();
  const bare=article.politicalOutcomes[0];
  const claim={...bare,kind:"election",result:{subject:{electionId:"general"}}};
  const keep=rows=>{
    const incoming={...article,politicalOutcomes:rows};
    const events=[incoming,result];
    assert.equal(projectElectionTimeline(events),events);
    assert.deepEqual(reconcileElectionTimeline([incoming],[result]).retained,[incoming]);
  };
  for (const result of [{scope:"local"},{subject:{scope:"local"}},{partyId:"farmers"},
    {subject:{actorId:"union"}},{kind:"head-of-state",subject:{electionKind:"legislative"}},
    {id:"different",subject:{electionId:"general"}}]) {
    keep([{...claim,result}]);
  }
  keep([claim,{...bare,result:{op:"election",subject:{electionId:"other"}}}]);
  keep([{...bare,result:{op:"election",subject:{partyId:"labour"}}}]);
  keep([bare,{...bare,kind:"reaction",result:{subject:{actorId:"labour"}}}]);
  const exact={...article,politicalOutcomes:[claim]};
  assert.equal(projectElectionTimeline([exact,result]).length,1);
});

test("incomplete competing cards count toward ambiguity, private evidence cannot settle or obstruct a public ballot",()=>{
  const [article,result]=storedPair();
  const id="event-ai-r0004-20140406-009";
  const record=result.politicalOutcomes[0];
  const pending={...article.politicalOutcomes[0],kind:"election",eventId:id,result:{subject:{electionId:"other"}}};
  const different={...article,id,politicalOutcomes:[pending]};
  const mixed={...result,id,politicalOutcomeIncomplete:true,politicalOutcomes:[
    {...record,eventId:id},{...pending,kind:"reaction",result:{subject:{actorId:"farmers"}}}]};
  for (const third of [different,mixed]) {
    const events=[article,result,third];
    assert.equal(projectElectionTimeline(events),events);
    assert.equal(projectElectionTimeline([article,result,{...third,private:true}]).length,2);
  }
  for (const change of [{private:true},{stale:true},{result:{...record.result,hidden:true}}]) {
    const events=[article,{...result,politicalOutcomes:[{...record,...change}]}];
    assert.equal(projectElectionTimeline(events),events);
  }
  const secret={...article,politicalOutcomes:[{...article.politicalOutcomes[0],private:true}]};
  assert.deepEqual(projectElectionTimeline([secret,result]),[secret,result]);
});

test("a sole national return displaces a contradictory unbound result bulletin only at admission", () => {
  const count = {...confirmed(),eventId:"certified"};
  const result = {...notice(count),kind:"politics",source:"ai",concerns:[polityKey]};
  const dispatch = {id:"dispatch",date,kind:"world",source:"ai",tags:["Politics"],concerns:[polityKey],
    title:"East Elections Confirm Farmers Landslide Victory",
    description:"The final results of the general elections have confirmed a decisive victory for Farmers.",
    digest:"Farmers wins a landslide victory in the general elections.",impacts:{}};
  const options = {world,generatedTimeline:true};
  const run = (input,target=result,extra={}) => reconcileElectionTimeline([input],[target],{...options,...extra});
  const before = structuredClone([dispatch,result]);
  assert.deepEqual(run(dispatch),{retained:[],generated:[result]});
  assert.deepEqual([dispatch,result],before);
  assert.deepEqual(projectElectionTimeline([dispatch,result]),[dispatch,result]);
  for (const change of [
    {title:"Farmers criticise election reforms"}, {title:"Farmers denies a landslide victory"},
    {title:"Municipal ballot gives Farmers a local victory"}, {title:"Farmers holds a press conference"},
    {digest:"A poll predicts Farmers will win a majority."}, {description:"Protesters complain about delays."},
    {title:"East Elections Confirm Farmers2 Landslide Victory"},
    {date:"2014-04-05"}, {concerns:["West"]}, {concerns:[polityKey,"West"]},
    {tags:["Politics","Diplomacy"]}, {agency:{principal:"East"}}, {source:"manual"},
    {impacts:{politicalPressureSignals:[{}]}}, {impacts:{actionIds:["order"]}},
    {scriptedBeat:"official"}, {playerRelated:true}, {visibleTo:["East"]}, {private:true},
  ]) {
    const input = {...dispatch,...change};
    assert.deepEqual(run(input).retained,[input],JSON.stringify(change));
  }
  for (const change of [{eventId:"retired"},{date:"2014-04-07"},{private:true},
      {result:{...count.result,scope:"local"}},{result:{...count.result,simulated:false}},
      {result:{...count.result,legislatureSeats:9}},
      {result:{...count.result,results:[{partyId:"a",seats:8},{partyId:"b",seats:2}]}}]) {
    const target = {...result,politicalOutcomes:[{...count,...change}]};
    assert.deepEqual(run(dispatch,target).retained,[dispatch]);
  }
  for (const extra of [{protectedIds:new Set(["dispatch"])},{generatedTimeline:false},{world:null},
    {contests:[{polityKey,id:"another",latestDate:date}]}])
    assert.deepEqual(run(dispatch,result,extra).retained,[dispatch]);
});

test("a party-first bulletin requires an independent national result assertion and one public chamber count",()=>{
  const check = ({key,party,day,title,digest,description}) => {
    const localWorld = {politicalActors:{byPolity:{[key]:{polityKey:key,parties:[
      {id:"a",...party},{id:"b",name:"Civic Alliance"},{id:"c",name:"Labour"},{id:"d",name:"Reform"},
    ]}}}};
    const count = {...confirmed({legislatureSeats:543,results:[
      {partyId:"a",seats:127},{partyId:"b",seats:184},{partyId:"c",seats:123},{partyId:"d",seats:109},
    ]}),eventId:"certified",polityKey:key,date:day};
    const receipt = {...notice(count),date:day,kind:"politics",source:"ai",concerns:[key]};
    const dispatch = {id:"dispatch",date:day,kind:"politics",source:"ai",tags:[],concerns:[key],
      title,digest,description,impacts:{}};
    const run = (input,targets=[receipt])=>reconcileElectionTimeline([input],targets,{world:localWorld,generatedTimeline:true});
    for (const fields of [{},{digest:""},{description:""},{tags:["Politics"]}]) {
      assert.deepEqual(run({...dispatch,...fields}),{retained:[],generated:[receipt]});
    }
    for (const fields of [
      {kind:"world"},{tags:["Diplomacy"]},{digest:"",description:title},{digest:"",description:""},
      {concerns:[]},{concerns:["Different"]},{date:"2011-02-01"},{source:"manual"},
      {description:"Protesters discussed a result."},{digest:"Labour wins a landslide victory."},
      {title:title.replace(party.shortName,party.shortName+"2")},{title:title+"?"},
      {title:title.replace("Elections","Elections in Municipal Districts")},
      {title:"If "+title},{title:party.shortName+" Denies Victory in General Elections"},
      {title:title.replace("Victory","Victory in Local Races")},{digest:"A survey predicts "+digest},
      {description:"A regional poll suggests "+description},{digest:"It is not true that "+digest},
      {impacts:{politicalActorOps:[{}]}},{playerRelated:true},{scriptedBeat:"official"},
    ]) {
      const input = {...dispatch,...fields};
      assert.deepEqual(run(input).retained,[input],JSON.stringify(fields));
    }
    assert.deepEqual(run(dispatch,[]).retained,[dispatch]);
    assert.deepEqual(run(dispatch,[receipt,receipt]).retained,[dispatch]);
  };
  check({key:"Republic of India",day:"2014-05-31",party:{name:"Bharatiya Janata Party",shortName:"BJP"},
    title:"BJP Secures Landslide Victory in Indian General Elections",
    digest:"Narendra Modi\u2019s BJP wins a landslide victory in India, ending years of coalition-dependent governance.",
    description:"The Indian legislative elections concluded with a historic victory for the Bharatiya Janata Party (BJP) led by Narendra Modi."});
  check({key:"Meridia",day:date,party:{name:"New Union",shortName:"NUP"},
    title:"NUP Wins Decisive Victory in Parliamentary Elections",
    digest:"New Union secured an outright majority.",
    description:"The national elections ended with a clear victory for New Union."});
});
