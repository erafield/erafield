import test from "node:test";
import assert from "node:assert/strict";
import { buildPoliticalDashboard, seatMargin, rankedParties } from "./politicalWorldDashboard.js";
import { buildPublicPoliticalView } from "../../runtime/politicalKnowledge.js";

const key = "Coastal Republic", date = "1923-01-19";
const actor = {
  polityKey: key,
  politicalSystem: { type: "parliamentary_republic", representation: "electoral" },
  government: {
    headOfGovernment: { id: "premier", name: "Anna Reed" }, rulingPartyIds: ["a"],
    legislatureSeats: 100, approval: 0, stability: 73, constitution: {
      legislature: "elected", succession: "appointment", authoritySources: ["Assembly"],
      institutions: ["Cabinet"], heir: { name: "Private candidate" },
    },
  },
  parties: [
    { id: "a", name: "Labour", ruling: true, seats: 53, support: { percent: 31 }, hiddenAgenda: "Secret agenda" },
    { id: "b", name: "Agrarian", seats: 47, role: "opposition" },
  ],
};
const record = (kind, result, patch = {}) => ({
  id: kind, eventId: "source-" + kind, date, kind, status: "confirmed", polityKey: key, result, ...patch,
});
const election = record("election", {
  id: "chamber", scope: "national", outcome: "held", kind: "legislative",
  results: [{partyId:"a",seats:52}, {partyId:"b",seats:48}],
}, {date:"1923-01-03"});
function project(records = [], profile = actor, viewerPolity = key) {
  const world = { customRegions:true, ownerCodes:[key], polityOverrides:{ [key]:{name:key,status:"active"} }, politicalActors: { byPolity: { [key]: profile } }, politicalRecords: records };
  const before = structuredClone(world);
  const view = buildPoliticalDashboard({ world, profile: buildPublicPoliticalView(world, key),
    polityKey: key, viewerPolity, date });
  assert.deepEqual(world, before);
  return view;
}

test("all six views are immediate and separate support, seats won, current seats and cabinet", () => {
  const view = project([election, record("formation", { act:"talks", electionId:"chamber",
    partyIds:["b"], summary:"Negotiations opened.", seats:47 })]);
  assert.deepEqual(view.sections, ["government", "parliament", "actors", "society", "elections", "history"]);
  assert.deepEqual(view.parties[0], { name:"Labour", seats:53, lastSeats:52, support:31 });
  assert.equal(view.parties[1].support, null);
  assert.equal(view.chamber.majority, 51);
  assert.equal(view.chamber.governmentSeats, 53);
  assert.equal(view.formation.status, "talks");
  assert.deepEqual(view.formation.actors, ["Agrarian"]);
  assert.equal(view.approval, 0);
  assert.equal(view.next, "formation");
});

test("a monarchy has no invented vote, poll, parliament or succession detail", () => {
  const crown = { polityKey:key, politicalSystem:{ type:"absolute_monarchy", representation:"court_factions" },
    powerBlocs:[{id:"court", name:"Council"}],
    government:{ constitution:{ legislature:"none", succession:"hereditary", authoritySources:["Crown"] } } };
  const view = project([], crown);
  assert.deepEqual(view.sections, ["government", "actors", "society", "history"]);
  assert.equal(view.chamber, null);
  assert.equal(view.hasBlocs, true);
  assert.equal(view.constitution.succession, "hereditary");
  assert.equal(view.stability, null);
  assert.deepEqual(view.contests, []);
  assert.equal(project([], {...crown,government:{}}).constitution.succession, "");
  const presidential = project([], {...actor, politicalSystem:{ type:"presidential_republic", representation:"electoral" }});
  assert.equal(presidential.sections.includes("parliament"), true);
  assert.equal(presidential.formation, null);
});

test("the public projection excludes withheld results, raw reasons and domestic-only details", () => {
  const secret = { name:"Secret draft" };
  const records = [
    record("decision", secret, { secret:true }), record("decision", secret, { audience:[key] }),
    record("decision", secret, { date:"1923-01-20" }), record("decision", secret, { polityKey:"Another country" }),
    record("decision", {...secret,private:true}), record("decision",secret,{status:"pending",reason:"Secret technical issue"}),
    record("reaction", { actorId:"a",objective:"Secret demand",stance:"oppose" }, { classified:true }),
  ];
  const foreign = project(records,actor,"Other");
  assert.doesNotMatch(JSON.stringify(foreign), /Secret|Private candidate|source-decision/);
  assert.equal(foreign.approval, null);
  assert.deepEqual(foreign.constitution.sources, []);
  assert.deepEqual(foreign.history, [{kind:"decision",date,status:"pending"}]);
  assert.equal(foreign.demands.length, 0);
});

test("a partial accession leaves the previous legislature and shows a separate confirmed measure", () => {
  const view = project([election,
    record("decision", {name:"Harbour fund",disposition:"enacted"}),
    record("election", {scope:"national",kind:"head-of-government",winnerId:"premier",
      results:[{candidateId:"premier",votes:1246}]}, {status:"partial",id:"national"}),
  ]);
  assert.equal(view.history[0].accession, true);
  assert.equal(view.pending.length, 1);
  assert.equal(view.history[0].returns[0].name, "Anna Reed");
  assert.equal(view.history[1].subject, "Harbour fund");
  assert.equal(view.lastVoteDate, election.date);
  assert.equal(view.chamber.governmentSeats, 53);
});

test("a dated public demand can close without erasing its history or repeating a task", () => {
  const demand = {actorId:"b",issue:"reform",stance:"oppose",intensity:"major",objective:"Reduce levies"};
  const first = record("reaction",demand,{date:"1923-01-07"});
  const campaign = record("campaign",{act:"debate",partyIds:["a"],summary:"Harbour debate."});
  const firstView = project([first,campaign]);
  assert.equal(firstView.demands[0].actor, "Agrarian");
  assert.equal(firstView.activities[0].summary, "Harbour debate.");
  const later = project([first,campaign,record("reaction",{...demand,stance:"resolved"},{id:"closed"})]);
  assert.equal(later.demands.length, 0);
  assert.equal(later.history.length, 3);
  assert.equal(later.pending.length, 0);
});

test("the public calendar surfaces a missed deadline without inventing a failed election", () => {
  const vote = { ...actor, government:{ ...actor.government, nextElection:"1923-01-10", nextElectionKind:"legislative",
    electionRules:{system:"pr",method:"dhondt",thresholdPercent:5} } };
  const view = project([],vote);
  assert.equal(view.contests[0].status, "overdue");
  assert.equal(view.contests[0].rules.thresholdPercent, 5);
  assert.equal(view.next, "overdue");
  assert.deepEqual(view.history, []);
  const campaign = project([], { ...vote, government:{...vote.government,nextElection:"1923-03-19"} });
  assert.equal(campaign.contests[0].status, "approaching");
  assert.equal(campaign.next, "campaign");
});

test("public results show election-day names and shares without inventing turnout", () => {
  const vote = record("election", {id:"president",scope:"national",kind:"head-of-state",outcome:"held",
    simulated:true,totalVotes:10000,voteScale:10000,winnerId:"person-1",
    results:[{candidateId:"person-1",candidateName:"Ana Vale",votes:5093},
      {candidateId:"person-2",candidateName:"Bea Reed",votes:4907}]});
  const result = project([vote],actor,"Other").history[0];
  assert.equal(result.simulated,true);
  assert.equal(result.shares,true);
  assert.deepEqual(result.returns.map(r=>[r.name,r.share,r.won]),[["Ana Vale",50.93,true],["Bea Reed",49.07,false]]);
  assert.doesNotMatch(JSON.stringify(result),/person-|5093|4907/);
  const reported = project([record("election",{results:[{candidateId:"premier",votes:164823}]})]).history[0];
  assert.equal(reported.returns[0].votes,164823);
  assert.equal(reported.shares,undefined);
});

test("the chamber margin is relative to the majority threshold and never guesses missing affiliations",()=>{
  const chamber = {seats:100, majority:51, governmentSeats:53, standing:"majority"};
  assert.equal(seatMargin(chamber),2);
  assert.equal(seatMargin({...chamber,governmentSeats:51}),0);
  assert.equal(seatMargin({...chamber,governmentSeats:49,standing:"minority"}),-2);
  for(const patch of [{standing:"caretaker"},{standing:"unknown"},{majority:50},{governmentSeats:null},
      {seats:0},{governmentSeats:110},{governmentSeats:2}])assert.equal(seatMargin({...chamber,...patch}),null);
  assert.equal(seatMargin(null),null);
});

test("political party comparisons keep ties, unknown readings and zero distinct without changing the source",()=>{
  const input = [{name:"North",seats:30},{name:"A",support:0,seats:40},
    {name:"B",nameNative:"Zemnieki",support:22,seats:10},{name:"C",shortName:"SAP",support:22,seats:0}];
  const saved = structuredClone(input);
  assert.deepEqual(rankedParties(input).map(p=>p.name),["B","C","A","North"]);
  assert.deepEqual(rankedParties(input,"seats").map(p=>p.name),["A","North","B","C"]);
  assert.equal(rankedParties(input,"seats","  zemn ")[0].name,"B");
  assert.equal(rankedParties(input,"support","sap")[0].name,"C");
  assert.deepEqual(input,saved);
});

test("a private return cannot leak through the public seat comparison",()=>{
  const ballot = structuredClone(election);
  ballot.result.results[0].classified = true;
  const view = project([ballot],actor,"Other");
  assert.equal(view.parties[0].lastSeats,undefined);
  assert.equal(view.parties[1].lastSeats,48);
  assert.equal(view.history[0].returns.length,1);
});

test("an unresolved measure can name its order for the player who issued it, without adopting it",()=>{
  const eventId = "event-ai-r0002-19230118-001", actionId = "harbour";
  const decision = record("decision",{name:"Unverified law"},{
    id:"decision:"+JSON.stringify([key,actionId]),eventId,date:"1923-01-18",actionId,
    reason:"unverified-order",status:"pending",
  });
  const action = {id:actionId,title:"Consult the shipbuilders",kind:"action",ownerCode:key,
    text:"Private negotiations",rawInput:"Private instructions",status:"planned"};
  const turn = {source:"ai",round:2,fromDate:"1923-01-17",toDate:date,eventIds:[eventId],plannedActions:[action]};
  const row = ({viewerPolity=key,record=decision,history=[turn]}={})=>{
    const world={politicalActors:{byPolity:{[key]:actor}},politicalRecords:[record],simulationHistory:history};
    const before=structuredClone(world);
    const view=buildPoliticalDashboard({world,profile:actor,polityKey:key,date,viewerPolity});
    assert.deepEqual(world,before);
    assert.deepEqual(view.unconfirmed,view.history);
    assert.deepEqual(view.pending,[]);
    assert.doesNotMatch(JSON.stringify(view),/Unverified law|Private negotiations|Private instructions|unverified-order/);
    if (viewerPolity !== key) assert.doesNotMatch(JSON.stringify(view),/Consult the shipbuilders|event-ai-r0002/);
    return view.history[0];
  };
  assert.deepEqual(row(),{kind:"decision",status:"pending",date:"1923-01-18",subject:action.title,issue:"order",reportId:eventId});
  assert.equal(row({viewerPolity:"Other"}).subject,undefined);
  assert.equal(row({viewerPolity:"Other"}).reportId,undefined);
  assert.equal(row({viewerPolity:""}).subject,undefined);
  const clipped = row({history:[{...turn,plannedActions:[{...action,title:action.text}]}]});
  assert.equal(clipped.reportId,eventId);
  assert.equal(clipped.subject,undefined);
  assert.equal(row({record:{...decision,reason:"unverified-mandate"}}).issue,"authority");
  assert.equal(row({record:{...decision,reason:"invalid-decision"}}).issue,"terms");
  for (const history of [[],[turn,turn], ...[
    {round:3},{toDate:"1923-01-20"},{fromDate:date},{toDate:"1923-01-17"},{eventIds:[eventId,eventId]},
    {secret:true},{source:"fallback"},{eventIds:["other"]},{plannedActions:[action,action]},
  ].map(patch=>[{...turn,...patch}])]) {
    assert.equal(row({history}).subject,undefined);
    if (history[0]?.plannedActions?.length !== 2) assert.equal(row({history}).reportId,undefined);
  }
  for (const patch of [{id:"mismatch"},{date:"1923-01-17"},{actionId:"elsewhere"}])
    assert.equal(row({record:{...decision,...patch}}).subject,undefined);
  for (const patch of [{visibleTo:["Other"]},{stale:true},{result:{visibleTo:["Other"]}},{result:{status:"draft"}}])
    assert.equal(row({record:{...decision,...patch}}),undefined);
  for (const patch of [{kind:"chat"},{ownerCode:"Other"},{hidden:true},{audience:["Other"]},{visibleTo:["Other"]},
    {title:action.text},{title:action.rawInput},{title:"Private\ninstructions"},{status:"resolved"},{unitRevert:{}}])
    assert.equal(row({history:[{...turn,plannedActions:[{...action,...patch}]}]}).subject,undefined);
});

test("incomplete changes identify the affected topic without exposing technical reasons or new officeholders",()=>{
  const pending=(result,reason)=>project([record("legacy",result,{status:"pending",reason})]).history[0];
  assert.deepEqual(pending({op:"replace-leader",name:"Unverified successor"},"Private diagnostic"),{
    kind:"legacy",status:"pending",date,category:"leadership",
  });
  assert.equal(pending({op:"set-strategy"},"Private diagnostic").category,"strategy");
  assert.equal(pending({expected:["Private diagnostic"]},"election-schedule").category,"calendar");
  assert.equal(pending({op:"form-coalition"},"").category,"coalition");
  assert.deepEqual(pending({op:"toString"},"Private diagnostic"),{kind:"legacy",status:"pending",date});
});

test("closed responses remain visible, unconfirmed reports stay accessible and open procedures keep their place",()=>{
  const eventId="event-ai-r0002-19230119-001";
  const measure=(actionId,reason)=>record("decision",{orderOutcome:"unverified"},{
    id:"decision:"+JSON.stringify([key,actionId]),actionId,eventId,reason,status:"pending",
  });
  const evidence=[
    measure("a","unverified-order"),measure("b","contact-unverified"),
    record("legacy",{op:"set-strategy"},{status:"pending"}),
    record("decision",{name:"Unverified law"},{id:"other",status:"pending"}),
    record("election",{kind:"head-of-government",winnerId:"premier"},{status:"partial"}),
    record("decision",{name:"Public works"},{id:"adopted"}),
  ];
  const view=project(evidence);
  assert.equal(view.history.length,6);
  assert.deepEqual(view.unconfirmed.map(row=>row.kind),["decision","legacy"]);
  assert.deepEqual(view.pending.map(row=>row.kind),["election"]);
  assert.deepEqual(view.history.filter(row=>row.status==="confirmed").map(row=>row.subject),["Public works"]);
  assert.equal(view.history.filter(row=>row.status==="not-enacted").length,1);
  assert.equal(view.history.filter(row=>row.status==="contact-unverified").length,1);
  assert.doesNotMatch(JSON.stringify(view),/Unverified law/);
  const old=project([record("legacy",{op:"set-strategy"},{status:"pending"}),record("decision",{}, {status:"pending"})]);
  assert.equal(old.pending.length,0);
  assert.equal(old.unconfirmed.length,2);
});
