/*! Open Historia - N031 authored outcome regression tests. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeScriptedEvents } from "../../../server/gameFeatures.js";
import { impactRowProblems, nativeScriptedImpactRows } from "../../../server/scriptedImpacts.js";
import { applyEventImpactsToWorld, normalizeWorldState, normalizeEvents } from "../../runtime/gameState.js";
import { planScriptedEvents, commitScriptedEventPlan } from "./scriptedEventResolution.js";
import { planHistoryEvents } from "./scriptedHistoryPlan.js";
import { ensureScriptedEventsWithImpacts, buildScriptedImpactsInstruction } from "./scriptedEventImpacts.js";
import { partitionPreparedNativeScriptedOutcomes, prepareNativeScriptedOutcomes, bindNativeScriptedOutcomes, verifyNativeScriptedRecords, verifyNativeScriptedOutcomes, remapNativeScriptedOutcomes, verifyNativeScriptedCoverage } from "./scriptedNativeOutcomes.js";
import { settleWarLedger, applyWarUpdates } from "./nativeWarLedger.js";
import { applyDiplomaticUpdates } from "./nativeDiplomaticDirector.js";
import { giveSegmentEventIds, pinLedgersToEvents } from "./ledgerPins.js";
import { journalTurn, truncateTurn } from "./intervene.js";

const world=normalizeWorldState({
 customRegions:true,
 polityOverrides:Object.fromEntries(["Germany","Denmark","France","Belgium"].map(name=>[name,{code:name,name,status:"active"}])),
 regionOwnershipOverrides:{ger:"Germany",den:"Denmark",fra:"France",bel:"Belgium"},
 ownerCodes:["Germany","Denmark","France","Belgium"]
});
const regionCatalog=Object.entries(world.regionOwnershipOverrides).map(([id,country])=>({id,country}));
const date="1914-03-21";
const declaration={type:"start_war",actor:"Germany",opponent:"Denmark",warTitle:"Northern War"};
const install={type:"install_puppet",polity:"Belgium",overlord:"France",kind:"protectorate",loyalty:"45",secrecy:"open"};
const beat=(id,rows,extra={})=>normalizeScriptedEvents([{id,date,text:id+" happens.",impactRows:rows,...extra}])[0];
const prepare=(beats,w=world)=>prepareNativeScriptedOutcomes(beats,w,{regionCatalog});
const founder={type:"independence",name:"Free Republic",from:"Germany",regions:[{id:"ger",name:"Capital"}]};
const civilWar={...declaration,actor:founder.name,opponent:"Germany"};

test("a scripted founding can declare war in the same event, even when the model writes an unrelated event",()=>{
 const beats=[beat("civil",[founder,civilWar])];
 const {requirements,skippedBeats}=partitionPreparedNativeScriptedOutcomes(beats,world,{regionCatalog});
 assert.deepEqual(skippedBeats,[]);
 assert.equal(requirements.length,1);
 const unrelated={id:"other",date,title:"Harvest",description:"The harvest is in."};
 const candidate={
   events:ensureScriptedEventsWithImpacts([unrelated],beats).events,
   warUpdates:[{id:"duplicate",op:"start",actors:["Germany"],opponents:[founder.name],eventIds:["other"]}],
   puppetUpdates:[],
 };
 giveSegmentEventIds(candidate.events);
 const records=bindNativeScriptedOutcomes(candidate,beats,requirements,world);
 settleWarLedger(candidate,{world});
 verifyNativeScriptedRecords(records,candidate,world);
 assert.equal(candidate.events.length,2);
 assert.equal(candidate.warUpdates.length,1);
 assert.notEqual(records[0].eventId,"other");
 assert.deepEqual(candidate.warUpdates[0].eventIds,[records[0].eventId]);
 const next=applyEventImpactsToWorld({world,events:candidate.events,colors:{}});
 const result=applyWarUpdates({world:next.world,updates:candidate.warUpdates,events:candidate.events,stopDate:date,round:2});
 verifyNativeScriptedOutcomes(records,result.world,normalizeEvents(candidate.events));
 assert.equal(result.world.regionOwnershipOverrides.ger,founder.name);
 assert.deepEqual(result.world.wars[0].sideA,[founder.name]);
 assert.deepEqual(result.world.wars[0].sideB,["Germany"]);
 assert.equal(world.regionOwnershipOverrides.ger,"Germany");
 assert.equal(world.polityOverrides[founder.name],undefined);
 const event=candidate.events.find(e=>e.id===records[0].eventId);
 event.impacts.polityChanges=[];
 assert.throws(()=>verifyNativeScriptedRecords(records,candidate,world),/exact authored declaration/);
});

test("war admission rechecks human initiators after resolving a new polity and at binding", () => {
 const civil = beat("found", [founder,civilWar]);
 assert.equal(planScriptedEvents([civil],{world,playerPolities:["Denmark"]}).eligible.length,1);
 assert.equal(prepareNativeScriptedOutcomes([civil],world,{regionCatalog,playerPolities:["Denmark"]}).length,1);
 const war = beat("declared",[declaration]);
 assert.throws(()=>prepareNativeScriptedOutcomes([war],world,{regionCatalog,playerPolities:["Germany"]}), /belongs to a player/);
 const req = prepareNativeScriptedOutcomes([war],world,{regionCatalog,playerPolities:["Denmark"]});
 const {candidate} = pipeline([war],{playerPolities:["Denmark"]});
 assert.throws(()=>bindNativeScriptedOutcomes(candidate,[war],req,world,{playerPolities:["Germany"]}), /belongs to a player/);
});

test("only the chosen branch and the declaring event can supply the new identity",()=>{
 const branch=beat("choice",[civilWar],{outcomes:[
   {id:"yes",text:"Independence.",weight:1,impactRows:[founder]},
   {id:"no",text:"No change.",weight:1,impactRows:[]},
 ]});
 assert.equal(prepare([{...branch,selectedOutcomeId:"yes"}]).length,1);
 const deny=(beats,base=world)=>assert.throws(()=>prepare(beats,base),/Both sides must name different active polities/);
 deny([{...branch,selectedOutcomeId:"no"}]);
 deny([beat("earlier",[founder]),beat("later",[civilWar])]);
 deny([beat("typo",[founder,{...civilWar,actor:"Free Repuublic"}])]);
 assert.throws(()=>prepare([beat("same",[founder,{...civilWar,opponent:founder.name}])]),/invalid start_war fields: opponent/);
 deny([beat("puppet",[founder,{...install,overlord:founder.name}])]);
 deny([beat("inactive",[founder,civilWar])],{...world,polityOverrides:{...world.polityOverrides,
   [founder.name]:{code:founder.name,name:founder.name,status:"dissolved"}}});
 const collision=beat("conflict",[founder,civilWar]);
 collision.impacts.polityChanges.push({operation:"dissolve",code:founder.name});
 deny([collision]);
});
const pipeline=(beats,{base=world,events=[],warUpdates=[],puppetUpdates=[],playerPolities}={})=>{
 const req=prepareNativeScriptedOutcomes(beats,base,{regionCatalog,playerPolities});
 const candidate={events,warUpdates,puppetUpdates};
 pinLedgersToEvents(candidate);
 candidate.events=ensureScriptedEventsWithImpacts(candidate.events,beats).events;
 giveSegmentEventIds(candidate.events);
 const bound=bindNativeScriptedOutcomes(candidate,beats,req,base,{playerPolities});
 settleWarLedger(candidate,{world:base});
 verifyNativeScriptedRecords(bound,candidate,base);
 const war=applyWarUpdates({world:base,updates:candidate.warUpdates,events:candidate.events,stopDate:date,round:2});
 const diplomacy=applyDiplomaticUpdates({world:war.world,puppetUpdates:candidate.puppetUpdates,events:candidate.events,stopDate:date,round:2,regionCatalog});
 verifyNativeScriptedOutcomes(bound,diplomacy.world,normalizeEvents(candidate.events));
 return {candidate,bound,world:diplomacy.world};
};

test("N031 structural rows survive normalization and selected outcome without writing parallel impacts",()=>{
 const event=beat("branch",[declaration],{outcomes:[{id:"yes",text:"Protectorate installed.",weight:1,impactRows:[install]},{id:"no",text:"Nothing changes.",weight:0,impactRows:[{...install,polity:"Denmark"}]}]});
 assert.deepEqual(normalizeScriptedEvents([event]),[event]);
 assert.equal(event.impacts,undefined);
 const plan=planScriptedEvents([event],{ playerPolities: [],world,random:()=>0});
 assert.equal(plan.eligible[0].selectedOutcomeId,"yes");
 assert.deepEqual(nativeScriptedImpactRows(plan.eligible[0]).map(x=>x.row),[declaration,install]);
 assert.match(buildScriptedImpactsInstruction(plan.eligible),/Germany declares war on Denmark/);
 assert.match(buildScriptedImpactsInstruction(plan.eligible),/Belgium becomes the protectorate of France/);
});

test("N031 missing model event gets exact native war and puppet records, source IDs and date",()=>{
 const beats=[beat("war",[declaration]),beat("subordinate",[install])];
 const before=JSON.stringify(world);
 const result=pipeline(beats);
 assert.equal(JSON.stringify(world),before);
 assert.equal(result.world.wars.length,1);
 assert.equal(result.world.wars[0].title,"Northern War");
 assert.equal(result.world.wars[0].status,"active");
 assert.deepEqual(result.world.wars[0].sideA,["Germany"]);
 assert.deepEqual(result.world.wars[0].sideB,["Denmark"]);
 assert.equal(result.world.puppets.length,1);
 assert.equal(result.world.puppets[0].loyalty,45);
 assert.deepEqual(result.world.regionOwnershipOverrides,world.regionOwnershipOverrides);
 const plan=planScriptedEvents(beats,{world});
 const receipt=commitScriptedEventPlan({},plan,{throughDate:date});
 assert.equal(planScriptedEvents(beats,{world:result.world,resolvedState:receipt.state}).eligible.length,0);
});

test("N031 replaces an AI duplicate instead of granting extra belligerents",()=>{
 const events=[{id:"war-card",date:"1914-03-20",title:"War",description:"War begins.",scriptedBeat:"war",warId:"ai-war",combatants:["Germany","Denmark","France"]}];
 const result=pipeline([beat("war",[declaration])],{events,warUpdates:[{id:"ai-war",op:"start",actors:["Germany","France"],opponents:["Denmark"],eventIds:["war-card"]}]});
 assert.equal(result.world.wars.length,1);
 assert.deepEqual(result.world.wars[0].sideA,["Germany"]);
 assert.equal(result.world.wars[0].startedDate,date);
 assert.equal(result.candidate.events[0].warId,result.world.wars[0].id);
});

test("N031 refuses malformed, self, duplicate, landless and competing arrangements before commit",()=>{
 for(const row of [{...declaration,opponent:"Germany"},{...declaration,opponent:"Uninvented country"},{...install,loyalty:"101"},{...install,kind:"unknown"},{...install,overlord:"Belgium"},{...install,secrecy:""}]){
   assert.throws(()=>prepare([beat("invalid",[row])]),/Scripted event/);
 }
 assert.ok(impactRowProblems({...install,loyalty:""}).includes("loyalty"));
 assert.throws(()=>prepare([beat("two-wars",[declaration,{...declaration,actor:"France"}])]),/Only one war/);
 const live=pipeline([beat("war",[declaration]),beat("subordinate",[install])]).world;
 assert.throws(()=>prepare([beat("again",[declaration])],live),/already opposing/);
 assert.throws(()=>prepare([beat("again",[install])],live),/already has an overlord/);
 assert.throws(()=>prepare([beat("cycle",[{...install,polity:"France",overlord:"Belgium"}])],live),/already has an overlord/);
 assert.throws(()=>prepareNativeScriptedOutcomes([beat("unmapped",[install])],world),/retain territory/);
});

test("N031 skipped event and territory contest alone create no war; final proof refuses missing receipts",()=>{
 const event=beat("war",[declaration],{trigger:{mode:"rules",operator:"all",percent:100,conditions:[{type:"polity_not_player_controlled",polityId:"Germany"}]}});
 const plan=planScriptedEvents([event],{world,playerPolities:["Germany"]});
 assert.equal(plan.eligible.length,0);
 assert.deepEqual(prepare(plan.eligible),[]);
 assert.equal(pipeline([beat("contest",[{type:"contest",actor:"Germany",regions:[{id:"den",name:"Denmark"}]}])]).world.wars.length,0);
 const result=pipeline([beat("war",[declaration])]);
 assert.throws(()=>verifyNativeScriptedOutcomes(result.bound,world,result.candidate.events),/not applied/);
 assert.throws(()=>verifyNativeScriptedOutcomes(result.bound,result.world,[]),/missing/);
 assert.throws(()=>remapNativeScriptedOutcomes(result.bound,new Map()),/discarded/);
 assert.throws(()=>verifyNativeScriptedRecords(result.bound,{...result.candidate,warUpdates:[]},world),/did not retain/);
});

test("N031 requires exact native receipts for every fired selected row",()=>{
 const beats=[beat("war",[declaration]),beat("subordinate",[install])];
 const {bound}=pipeline(beats);
 verifyNativeScriptedCoverage(beats,bound);
 assert.throws(()=>verifyNativeScriptedCoverage(beats,[]),/missing/);
 assert.throws(()=>verifyNativeScriptedCoverage(beats,[bound[0],bound[0],bound[1]]),/missing/);
 assert.throws(()=>verifyNativeScriptedCoverage([],bound),/unexpected/);
});

test("N031 Intervene keeps a native outcome and its once-only receipt together",()=>{
 const result=pipeline([beat("war",[declaration])]);
 const source=result.candidate.events[0];
 const journal=journalTurn({events:[{id:"earlier",date:"1914-03-20"},source,{id:"later",date:"1914-03-22"}],warUpdates:result.candidate.warUpdates,scriptedNativeOutcomes:result.bound,scriptedEventState:{war:{date,outcome:"fired",mode:"rules"}}});
 const before=truncateTurn(journal,1,{originDate:"1914-03-19"});
 assert.equal(before.result.warUpdates.length,0);
 assert.deepEqual(before.result.scriptedEventState,{});
 const after=truncateTurn(journal,2,{originDate:"1914-03-19"});
 assert.equal(after.result.warUpdates.length,1);
 assert.equal(after.result.scriptedEventState.war.outcome,"fired");
 assert.equal(after.result.scriptedNativeOutcomes.length,1);
 assert.throws(()=>truncateTurn({...journal,events:[{id:"same-day",date},source]},1,{originDate:"1914-03-19"}),/cannot split a day/);
});

test("N031 partitionPreparedNativeScriptedOutcomes skips inapplicable beats on world-state drift without blocking valid beats", async () => {
  const { partitionPreparedNativeScriptedOutcomes } = await import("./scriptedNativeOutcomes.js");
  const live = pipeline([beat("existing-war", [declaration])]).world;
  const driftedBeat = beat("drifted-war", [declaration]);
  const validBeat = beat("valid-subordinate", [install]);
  const partitioned = partitionPreparedNativeScriptedOutcomes([driftedBeat, validBeat], live, { regionCatalog });
  assert.equal(partitioned.skippedBeats.length, 1);
  assert.equal(partitioned.skippedBeats[0].beat.id, "drifted-war");
  assert.equal(partitioned.eligibleBeats.length, 1);
  assert.equal(partitioned.eligibleBeats[0].id, "valid-subordinate");
  assert.equal(partitioned.requirements.length, 1);
  assert.equal(partitioned.requirements[0].beatId, "valid-subordinate");

  // Running ensureScriptedEventsWithImpacts + bindNativeScriptedOutcomes on activeDue (eligibleBeats)
  // never force-inserts the skipped beat into candidate.events.
  const candidate = { events: [], warUpdates: [], puppetUpdates: [] };
  candidate.events = ensureScriptedEventsWithImpacts(candidate.events, partitioned.eligibleBeats).events;
  giveSegmentEventIds(candidate.events);
  const bound = bindNativeScriptedOutcomes(candidate, partitioned.eligibleBeats, partitioned.requirements, live);
  assert.equal(candidate.events.length, 1);
  assert.equal(candidate.events[0].scriptedBeat, "valid-subordinate");
  assert.equal(bound.length, 1);
  verifyNativeScriptedCoverage(partitioned.eligibleBeats, bound);
});

test("N031 replanAfterSkippedScriptedBeats re-evaluates same-segment scripted_event_fired chains without rerolling unrelated beats", async () => {
  const { replanAfterSkippedScriptedBeats } = await import("./scriptedEventResolution.js");
  const { partitionPreparedNativeScriptedOutcomes } = await import("./scriptedNativeOutcomes.js");
  const live = pipeline([beat("existing-war", [declaration])]).world;
  const drifted = beat("drifted-war", [declaration]);
  const dependentFired = beat("follows-war", [], {
    date: "1914-03-22",
    trigger: { mode: "conditional", operator: "all", conditions: [{ type: "scripted_event_fired", eventId: "drifted-war" }] },
  });
  const dependentSkipped = beat("fallback-after-skip", [], {
    date: "1914-03-22",
    trigger: { mode: "conditional", operator: "all", conditions: [{ type: "scripted_event_skipped", eventId: "drifted-war" }] },
  });
  const unrelatedChance = beat("coin-flip", [], {
    date: "1914-03-23",
    trigger: { mode: "chance", percent: 50 },
  });

  const events = [drifted, dependentFired, dependentSkipped, unrelatedChance];
  const initialPlan = planScriptedEvents(events, { playerPolities: [], world: live, random: () => 0.1 });
  assert.deepEqual(initialPlan.eligible.map((e) => e.id), ["drifted-war", "follows-war", "coin-flip"]);

  const partitioned = partitionPreparedNativeScriptedOutcomes(initialPlan.eligible, live, { regionCatalog });
  assert.equal(partitioned.skippedBeats.length, 1);

  // Replan with random=() => 0.99 to prove unrelatedChance keeps its cached 0.1 roll!
  const reconciled = replanAfterSkippedScriptedBeats(events, initialPlan, partitioned.skippedBeats, { playerPolities: [],
    world: live,
    random: () => 0.99,
  });
  assert.deepEqual(reconciled.eligible.map((e) => e.id), ["fallback-after-skip", "coin-flip"]);
  const committed = commitScriptedEventPlan({}, reconciled, { throughDate: "1914-03-25" });
  assert.equal(committed.state["drifted-war"].outcome, "skipped");
  assert.equal(committed.state["follows-war"].outcome, "skipped");
  assert.equal(committed.state["fallback-after-skip"].outcome, "fired");
  assert.equal(committed.state["coin-flip"].outcome, "fired");
});

test("N031 replanAfterSkippedScriptedBeats preserves cached Chance/weighted rolls on auto early-stop when dependencies match", async () => {
  const { replanAfterSkippedScriptedBeats } = await import("./scriptedEventResolution.js");
  const { partitionPreparedNativeScriptedOutcomes } = await import("./scriptedNativeOutcomes.js");
  const live = pipeline([beat("existing-war", [declaration])]).world;

  // Two drifted beats on different dates, plus a Chance beat gated on the first one.
  const driftedEarly = beat("drifted-early", [declaration], { date: "1914-03-10" });
  const dependentChance = beat("chance-after-early", [], {
    date: "1914-03-15",
    trigger: {
      mode: "rules",
      operator: "all",
      percent: 50,
      conditions: [{ type: "scripted_event_skipped", eventId: "drifted-early" }],
    },
  });
  const driftedLate = beat("drifted-late", [declaration], { date: "1914-03-25" });

  const events = [driftedEarly, dependentChance, driftedLate];
  const initialPlan = planScriptedEvents(events, { playerPolities: [], world: live, random: () => 0.1 });
  const prePartition = partitionPreparedNativeScriptedOutcomes(initialPlan.eligible, live, { regionCatalog });
  assert.equal(prePartition.skippedBeats.length, 2);

  // Pre-prompt fixpoint replanning unlocks dependentChance with random=0.1 -> fired.
  const preReconciled = replanAfterSkippedScriptedBeats(events, initialPlan, prePartition.skippedBeats, { playerPolities: [],
    world: live,
    random: () => 0.1,
  });
  assert.deepEqual(preReconciled.eligible.map((e) => e.id), ["chance-after-early"]);

  // Auto mode stops at 1914-03-20 (between driftedEarly and driftedLate).
  // Re-running with random=0.99 and preservedPending MUST NOT re-roll dependentChance!
  const earlyCommitPlan = replanAfterSkippedScriptedBeats(events, initialPlan, [prePartition.skippedBeats[0]], { playerPolities: [],
    world: live,
    random: () => 0.99,
    preservedPending: preReconciled.pendingState,
  });
  assert.equal(earlyCommitPlan.eligible.some((e) => e.id === "chance-after-early"), true);
  const committed = commitScriptedEventPlan({}, earlyCommitPlan, { throughDate: "1914-03-20" });
  assert.equal(committed.state["drifted-early"].outcome, "skipped");
  assert.equal(committed.state["chance-after-early"].outcome, "fired");
  assert.equal(committed.state["drifted-late"], undefined);
});

test("N031 priorRequirements partitions cross-segment relocate_capital conflicts and replan handles scripted_outcome_selected chains", async () => {
  const { replanAfterSkippedScriptedBeats } = await import("./scriptedEventResolution.js");
  const { partitionPreparedNativeScriptedOutcomes } = await import("./scriptedNativeOutcomes.js");
  const { capitalCityId } = await import("../../runtime/capitalSeats.js");
  const { buildLookupContext } = await import("./lookupTools.js");

  // 1) Cross-segment priorRequirements blocks a second relocate_capital for the same polity in segment 1.
  const polygon = (x, y) => ({ type: "Polygon", coordinates: [[[x - 1, y - 1], [x + 1, y - 1], [x + 1, y + 1], [x - 1, y + 1], [x - 1, y - 1]]] });
  const capRegions = [
    { id: "berlin", country: "Germany", geometry: polygon(13, 52) },
    { id: "munich", country: "Germany", geometry: polygon(11, 48) },
    { id: "hamburg", country: "Germany", geometry: polygon(10, 53) },
  ];
  const capWorld = normalizeWorldState({
    customRegions: true,
    customCities: true,
    polityOverrides: { Germany: { code: "Germany", name: "Germany", status: "active" } },
    regionOwnershipOverrides: { berlin: "Germany", munich: "Germany", hamburg: "Germany" },
    countryStats: { Germany: { capital: "Berlin" } },
  });
  const cityContext = buildLookupContext({
    world: capWorld,
    regions: capRegions,
    cities: [
      { name: "Berlin", aliases: [], coordinates: [13, 52], capital: "primary", population: 1000 },
      { name: "Munich", aliases: [], coordinates: [11, 48], capital: "", population: 500 },
      { name: "Hamburg", aliases: [], coordinates: [10, 53], capital: "", population: 900 },
    ],
  });
  const seg0Beat = beat("move-munich", [{ type: "relocate_capital", polity: "Germany", cityId: capitalCityId("Munich", [11, 48]), cityName: "Munich" }], { date: "1914-03-10" });
  const seg1Beat = beat("move-hamburg", [{ type: "relocate_capital", polity: "Germany", cityId: capitalCityId("Hamburg", [10, 53]), cityName: "Hamburg" }], { date: "1914-03-20" });
  const seg0 = partitionPreparedNativeScriptedOutcomes([seg0Beat], capWorld, { regionCatalog: capRegions, cityContext });
  assert.equal(seg0.eligibleBeats.length, 1);
  assert.equal(seg0.requirements.length, 1);
  const seg1 = partitionPreparedNativeScriptedOutcomes([seg1Beat], capWorld, {
    regionCatalog: capRegions,
    cityContext,
    priorRequirements: seg0.requirements,
  });
  assert.equal(seg1.eligibleBeats.length, 0);
  assert.equal(seg1.skippedBeats.length, 1);
  assert.match(seg1.skippedBeats[0].reason, /Only one capital relocation/);

  // 2) replanAfterSkippedScriptedBeats re-evaluates scripted_outcome_selected & scripted_outcome_not_selected.
  const live = pipeline([beat("existing-war", [declaration])]).world;
  const branchedDrifted = beat("branched-war", [], {
    date: "1914-03-10",
    outcomes: [
      { id: "opt1", text: "War starts.", weight: 1, impactRows: [declaration] },
    ],
  });
  const needsOpt1 = beat("after-opt1", [], {
    date: "1914-03-12",
    trigger: { mode: "conditional", operator: "all", conditions: [{ type: "scripted_outcome_selected", eventId: "branched-war", outcomeId: "opt1" }] },
  });
  const needsNotOpt1 = beat("after-not-opt1", [], {
    date: "1914-03-12",
    trigger: { mode: "conditional", operator: "all", conditions: [{ type: "scripted_outcome_not_selected", eventId: "branched-war", outcomeId: "opt1" }] },
  });
  const events = [branchedDrifted, needsOpt1, needsNotOpt1];
  const initialPlan = planScriptedEvents(events, { playerPolities: [], world: live, random: () => 0 });
  assert.deepEqual(initialPlan.eligible.map((e) => e.id), ["branched-war", "after-opt1"]);
  const part = partitionPreparedNativeScriptedOutcomes(initialPlan.eligible, live, { regionCatalog });
  const replanned = replanAfterSkippedScriptedBeats(events, initialPlan, part.skippedBeats, { playerPolities: [], world: live });
  assert.deepEqual(replanned.eligible.map((e) => e.id), ["after-not-opt1"]);
});

const coalition = { type:"start_war", warTitle:"Northern War", sides:[["Germany","France"],["Denmark","Belgium"]], rivalries:[[0,1]] };

test("a chosen scripted coalition reaches one war, with all members verified on their authored sides", () => {
  const branch = beat("choice", [], { outcomes: [
    { id:"peace", text:"No intervention.", weight:0 },
    { id:"war", text:"A continental war.", weight:1, impactRows:[coalition] },
  ] });
  assert.deepEqual(normalizeScriptedEvents([branch]), [branch]);
  assert.equal(prepare([{ ...branch, selectedOutcomeId:"peace" }]).length, 0);
  const {eligible} = planScriptedEvents([branch], { playerPolities: [],world, random:()=>0.5});
  const result = pipeline(eligible, {
    events:[{id:"dispatch", date, title:"Fighting begins", description:"War.", scriptedBeat:"choice"}],
    warUpdates:[{id:"echo",op:"start",actors:["Belgium"],opponents:["France"],eventIds:["dispatch"]}],
  });
  const {candidate, bound} = result;
  assert.equal(result.world.wars.length, 1);
  assert.deepEqual(result.world.wars[0].sideA, ["Germany","France"]);
  assert.deepEqual(result.world.wars[0].sideB, ["Denmark","Belgium"]);
  assert.equal(result.world.wars[0].title, "Northern War");
  assert.deepEqual(new Set(candidate.events[0].combatants), new Set(["Germany","France","Denmark","Belgium"]));
  verifyNativeScriptedCoverage(eligible, bound);
  assert.throws(()=>verifyNativeScriptedCoverage(eligible, [{...bound[0],authoredSides:[["Germany"],["Denmark"]]}]), /missing an exact/);
  candidate.warUpdates[0].opponents.pop();
  assert.throws(()=>verifyNativeScriptedRecords(bound,candidate,world),/exact authored declaration/);
  result.world.wars[0].sideA.pop();
  assert.throws(()=>verifyNativeScriptedOutcomes(bound,result.world,candidate.events),/as authored/);
});

test("scripted allies cannot disappear, duplicate a country, fight themselves or start a duplicate live war",()=>{
  for (const actorAllies of [["Denmark"], ["France","France"], ["Belgium"], ["UNKNOWN-COUNTRY"], ["France", ""], ["x".repeat(161)], "France", [null], Array(64).fill("a")]) {
    assert.throws(()=>prepare([beat("invalid",[{...coalition,sides:[Array.isArray(actorAllies)?["Germany",...actorAllies]:actorAllies,["Denmark","Belgium"]]}])]),/Scripted event/);
  }
  const live=pipeline([beat("prior",[{...declaration,actor:"France",opponent:"Belgium"}])]).world;
  assert.throws(()=>prepare([beat("duplicate",[coalition])],live),/already opposing/);
  assert.equal(prepare([beat("founded-ally",[founder,{...coalition,sides:[["Germany",founder.name],["Denmark","Belgium"]]}])]).length,1);
  const aliasWorld=structuredClone(world);
  aliasWorld.polityOverrides.France.aliases=["FR-ally"];
  assert.throws(()=>prepare([beat("alias",[{...coalition,sides:[["Germany","France"],["Denmark","FR-ally"]]}])],aliasWorld),/different active polities/);
});

const factions = {...coalition, sides:[["Germany","France"],["Denmark"],["Belgium"]], rivalries:[[0,1],[0,2]]};

test("a shared enemy produces two linked wars, without an alliance or a third rivalry",()=>{
  const beats = [beat("civil",[factions])];
  const {candidate,bound,world:result} = pipeline(beats, {
    events:[{id:"dispatch", date, title:"War", description:"War.", scriptedBeat:"civil"}],
    warUpdates:[{id:"echo",op:"start",actors:["Belgium"],opponents:["France"],eventIds:["dispatch"]}],
  });
  assert.equal(candidate.events.length,1);
  assert.deepEqual(result.wars.toSorted((a,b)=>b.sideB[0].localeCompare(a.sideB[0])).map(w=>[w.sideA,w.sideB]), [
    [["Germany","France"],["Denmark"]], [["Germany","France"],["Belgium"]],
  ]);
  assert.ok(result.wars.every(w=>w.title===factions.warTitle && w.sourceEventIds.includes(candidate.events[0].id)));
  verifyNativeScriptedCoverage(beats,bound);
  assert.throws(()=>verifyNativeScriptedCoverage(beats,[{...bound[0],conflicts:bound[0].conflicts.slice(0,1)}]),/missing an exact/);
  candidate.warUpdates.pop();
  assert.throws(()=>verifyNativeScriptedRecords(bound,candidate,world),/exact authored declaration/);
  result.wars.pop();
  assert.throws(()=>verifyNativeScriptedOutcomes(bound,result,candidate.events),/as authored/);
});

test("a genuine three-way war requires all three explicit rivalries",()=>{
  const result = pipeline([beat("three",[{...factions,rivalries:[[0,1],[0,2],[1,2]]}])]);
  assert.equal(result.world.wars.length,3);
  assert.deepEqual(result.world.wars.find(w=>w.sideA[0]==="Denmark")?.sideB,["Belgium"]);
  for (const rivalries of [[],[[0,1]],[[0,0],[1,2]],[[0,1],[1,0],[1,2]],[[1,2],[0,3]],[[1,2],["0",1]],[[0,1],[0,2],null]]) {
    assert.throws(()=>prepare([beat("bad",[{...factions,rivalries}])]),/Scripted event/);
  }
  const live=pipeline([beat("prior",[{...declaration,actor:"France",opponent:"Belgium"}])]).world;
  assert.throws(()=>prepare([beat("conflict",[factions])],live),/already opposing/);
  assert.equal(live.wars.length,1);
});

test("later reports on the secondary front do not move its scripted start date",()=>{
  const beats = [beat("civil",[factions])];
  const result = pipeline(beats, {
    events:[
      {id:"dispatch", date, title:"War", description:"War.", scriptedBeat:"civil"},
      {id:"later",date:"1914-03-22",title:"New fighting",description:"Fighting continues.",warId:"echo",combatants:["Germany","Belgium"]},
    ],
    warUpdates:[{id:"echo",op:"start",actors:["Belgium"],opponents:["France"],eventIds:["dispatch"]}],
  });
  const second = result.world.wars.find(w=>w.sideB.includes("Belgium"));
  assert.equal(second.startedDate,date);
  assert.equal(second.id,result.candidate.events[1].warId);
  assert.ok(second.sourceEventIds.includes(result.candidate.events[0].id));
});

const entry = {type:"join_war", actor:"France", ally:"Germany", opponent:"Denmark"};
const tomorrow = "1914-03-22";
const warCards = () => [
  {id:"first",date,title:"War",description:"The war begins.",scriptedBeat:"opening",warId:"echo"},
  {id:"second",date:tomorrow,title:"Entry",description:"The war widens.",scriptedBeat:"entry"},
];
const echoStart = {id:"echo",op:"start",actors:["Germany"],opponents:["Denmark"],eventIds:["first"]};

test("a declaration does not admit an extra belligerent on its own card when the turn ends that day", () => {
  const opening = pipeline([beat("opening",[declaration])],{
    events:warCards().slice(0,1),
    warUpdates:[echoStart,{id:"echo",op:"join-a",actors:["France"],opponents:[],eventIds:["first"]}],
  });
  assert.deepEqual(opening.world.wars[0].sideA,["Germany"]);
  const next = pipeline([beat("entry",[entry],{date:tomorrow})],{base:opening.world});
  assert.equal(next.world.wars.length,1);
  assert.deepEqual(next.world.wars[0].sideA,["Germany","France"]);
});

test("a generated coalition join cannot preempt a separate declaration against the same opponents", () => {
  const opening = beat("opening",[declaration]);
  const later = beat("entry",[{...declaration,actor:"France"}],{date:tomorrow});
  for (const op of ["join", "join-a", "join-b"]) {
    const {world:final,candidate} = pipeline([opening,later], {
      events:[...warCards(), {id:"support",date,title:"Support",description:"Reinforcements arrive.",warId:"echo"}],
      warUpdates:[echoStart,{id:"echo",op,actors:["France","Belgium"],opponents:["Denmark"],eventIds:["support"]}],
    });
    const first = final.wars.find(w => w.startedDate === date);
    assert.deepEqual(first.sideA,["Germany","Belgium"]);
    assert.deepEqual(final.wars.find(w => w.startedDate === tomorrow).sideA,["France"]);
    assert.equal(candidate.warUpdates.filter(row=>row.actors.includes("France")).length,1);
  }
});

test("a scripted entry joins the original war on its own date even with a competing AI declaration and early join", () => {
  const beats = [beat("opening",[declaration]),beat("entry",[entry],{date:tomorrow})];
  const {world:final,bound,candidate} = pipeline(beats,{
    events:warCards(),
    warUpdates:[echoStart,{id:"other",op:"start",actors:["France"],opponents:["Denmark"],eventIds:["second"]},
      {id:"echo",op:"join-a",actors:["France"],opponents:[],eventIds:["first"]}],
  });
  assert.equal(final.wars.length,1);
  assert.deepEqual(final.wars[0].sideA,["Germany","France"]);
  assert.equal(final.wars[0].startedDate,date);
  assert.equal(candidate.events[0].warId,candidate.events[1].warId);
  assert.deepEqual(candidate.warUpdates.map(row=>[row.op,row.eventIds]),[["start",["first"]],["join-a",["second"]]]);
  const opening = applyWarUpdates({world,updates:candidate.warUpdates.slice(0,1),events:candidate.events,stopDate:date});
  assert.deepEqual(opening.wars[0].sideA,["Germany"]);
  verifyNativeScriptedCoverage(beats,bound);
  assert.throws(()=>verifyNativeScriptedCoverage(beats,[bound[0],{...bound[1],authoredMembers:[]}]), /exact native/);
  candidate.warUpdates[1].op="join-b";
  assert.throws(()=>verifyNativeScriptedRecords(bound,candidate,world),/was changed/);
  final.wars[0].sideA.pop();
  assert.throws(()=>verifyNativeScriptedOutcomes(bound,final,candidate.events),/did not join/);
});

test("selected entry supports side B after reload, without suppressing a legitimate second front", () => {
  const live = JSON.parse(JSON.stringify(pipeline([beat("opening",[declaration])]).world));
  const choice = beat("choice",[],{date:tomorrow,outcomes:[
    {id:"no",text:"Stay out."},{id:"yes",text:"Intervene.",impactRows:[{...entry,ally:"Denmark",opponent:"Germany"}]},
  ]});
  assert.equal(prepare([{...choice,selectedOutcomeId:"no"}],live).length,0);
  const beats = [{...choice,selectedOutcomeId:"yes"}];
  const {world:final,bound} = pipeline(beats,{base:live,
    events:[{id:"unrelated",date:tomorrow,title:"New war",description:"Another war.",warId:"other"}],
    warUpdates:[{id:"other",op:"start",actors:["France"],opponents:["Belgium"],eventIds:["unrelated"]}],
  });
  assert.equal(bound[0].op,"join-b");
  assert.deepEqual(final.wars.find(w=>w.id===live.wars[0].id).sideB,["Denmark","France"]);
  assert.deepEqual(final.wars.find(w=>w.id==="other").sideA,["France"]);
});

test("entries never guess a war, invent a participant or silently change sides", () => {
  const live = pipeline([beat("opening",[declaration])]).world;
  const join = beat("join",[entry],{date:tomorrow});
  const war = live.wars[0];
  for (const wars of [[],[{...war,status:"ended"}],[{...war,status:"ceasefire"}],
      [{...war,startedDate:"1914-03-23"}],[war,{...war,id:"ambiguous"}]]) {
    assert.equal(partitionPreparedNativeScriptedOutcomes([join],{...live,wars},{regionCatalog}).skippedBeats.length,1);
  }
  for(const actor of ["Germany","Denmark",null,["France"],"x".repeat(161),"Unknown"]) {
    assert.throws(()=>prepare([beat("bad",[{...entry,actor}],{date:tomorrow})],live),/Scripted event/);
  }
  assert.throws(()=>prepare([beat("bad",[declaration,entry])]),/Only one war/);
  const joined = pipeline([join],{base:live}).world;
  assert.throws(()=>prepare([join],joined),/already in this war/);
});

test("a country can still join a different war against another opponent", () => {
  const unrelated = {...declaration, opponent:"Belgium"};
  const live = pipeline([beat("other",[unrelated])]).world;
  const [war] = live.wars;
  const result = pipeline([beat("opening",[declaration]),beat("entry",[entry],{date:tomorrow})],{
    base:live,
    events:[...warCards(), {id:"separate",date,title:"Intervention",description:"A second front.",warId:war.id}],
    warUpdates:[echoStart,{id:war.id,op:"join-a",actors:["France"],opponents:["Belgium"],eventIds:["separate"]}],
  });
  assert.equal(result.world.wars.length,2);
  assert.ok(result.world.wars.every(w=>w.sideA.includes("France")));
  assert.deepEqual(result.candidate.warUpdates.find(row=>row.id===war.id).eventIds,["separate"]);
});

const cease = { type: "ceasefire_war", actor: "Denmark", opponent: "Germany" };
const thaw = { ...cease, type: "resume_war" };
const peace = { ...cease, type: "end_war" };
const coalitionWorld = () => pipeline([beat("three", [{
  type: "start_war", sides: [["Germany", "France"], ["Denmark"], ["Belgium"]], rivalries: [[0, 1], [1, 2]],
}])]).world;

test("scripted war changes affect just the chosen rivalry on the correct dates, even in one jump", () => {
  const base = coalitionWorld();
  const affected = base.wars.find(w => w.sideA.includes("France"));
  const other = base.wars.find(w => w !== affected);
  const beats = [beat("pause", [{ ...cease, days: "12" }], { date: tomorrow }),
    beat("break", [thaw], { date: "1914-03-24" }), beat("peace", [peace], { date: "1914-03-25" })];
  const options = { base, playerPolities: ["Belgium"] };
  const paused = pipeline([beats[0]], options);
  assert.equal(paused.world.wars.find(w => w.id === affected.id).truceUntil, "1914-04-03");
  assert.equal(paused.candidate.warUpdates[0].truceDays, 12);
  assert.equal(paused.candidate.warUpdates[0].op, "ceasefire");
  const { candidate, bound, world: settled } = pipeline(beats, options);
  assert.deepEqual(candidate.warUpdates.map(row => row.op), ["ceasefire", "resume", "end"]);
  assert.ok(candidate.warUpdates.every(row => row.id === affected.id && row.eventIds.length === 1));
  assert.equal(settled.wars.find(w => w.id === affected.id).endedDate, "1914-03-25");
  assert.equal(settled.wars.find(w => w.id === other.id).status, "active");
  verifyNativeScriptedCoverage(beats, bound);
  assert.throws(() => verifyNativeScriptedCoverage(beats, [{ ...bound[0], truceDays: 11 }, ...bound.slice(1)]));
  candidate.warUpdates[0].truceDays = 1;
  assert.throws(() => verifyNativeScriptedRecords(bound, candidate, base), /removed or altered/);
});

test("players choose settlements even as allies, while an opponent can break a ceasefire against them", () => {
  const base = coalitionWorld();
  const attempt = (row, playerPolities, state = base) =>
    partitionPreparedNativeScriptedOutcomes([beat("pause", [row], { date: tomorrow })], state, { regionCatalog, playerPolities });
  for (const seats of [["Denmark"], ["France"], ["Germany"], ["Belgium", "France"], ["Unknown"], undefined]) {
    for (const row of [cease, peace]) assert.equal(attempt(row, seats).skippedBeats.length, 1);
  }
  const paused = pipeline([beat("pause", [cease], { date: tomorrow })], { base, playerPolities: ["Belgium"] }).world;
  const frozen = paused.wars.find(w => w.status === "ceasefire");
  assert.ok(frozen && !frozen.truceUntil);
  assert.equal(attempt(thaw, ["Denmark"], paused).skippedBeats.length, 1);
  assert.equal(attempt(thaw, ["France"], paused).requirements[0].op, "resume");
  const instigator = { ...thaw, actor: "France", opponent: "Denmark" };
  const broken = pipeline([beat("break", [instigator], { date: "1914-03-23" })],
    { base: paused, playerPolities: ["Denmark"] });
  assert.deepEqual(broken.candidate.warUpdates[0].actors, ["France"]);
  assert.equal(broken.world.wars.find(w => w.id === frozen.id).status, "active");
  const forced = [beat("break", [instigator], { date: "1914-03-23" })];
  const ready = prepareNativeScriptedOutcomes(forced, paused, { regionCatalog, playerPolities: ["Denmark"] });
  assert.throws(() => bindNativeScriptedOutcomes(broken.candidate, forced, ready, paused,
    { playerPolities: ["Germany"] }), /belongs to a player/);
  assert.equal(attempt(cease, ["Belgium"], paused).skippedBeats.length, 1);
  assert.equal(attempt(thaw, ["Belgium"]).skippedBeats.length, 1);
  assert.equal(attempt({ ...cease, actor: "France" }, ["Belgium"]).skippedBeats.length, 1);
  assert.equal(attempt(cease, ["Belgium"], { ...base, wars: [...base.wars, { ...frozen, id: "ambiguous" }] }).skippedBeats.length, 1);
});

test("player settlements cannot win weighted rolls or become indefinite via an invalid duration", () => {
  const base = coalitionWorld();
  const event = beat("decision", [], { date: tomorrow, outcomes: [
    { id: "sign", text: "They sign.", weight: 99, impactRows: [peace] },
    { id: "talk", text: "They talk.", weight: 1 },
  ] });
  const result = planScriptedEvents([event], { world: base, playerPolities: ["France"], random: () => 0 });
  assert.equal(result.eligible[0].selectedOutcomeId, "talk");
  assert.deepEqual(result.pendingState.decision.effectiveWeights, { talk: 1 });
  for (const days of [true, null, [], "  ", 0, -1, 36501, "1e2", "0.5", 2.2, "01"]) {
    const row = beat("invalid", [{ ...cease, days }]).impactRows[0];
    assert.deepEqual(impactRowProblems(row), ["days"]);
  }
  assert.equal(beat("indefinite", [{ ...cease, days: "" }]).impactRows[0].days, undefined);
});

test("protected war changes are removed before a history assessment or any chance roll", async () => {
  const base = coalitionWorld();
  const options = { world: base, playerPolities: ["France"], random: assert.fail, judge: assert.fail };
  const trigger = { mode: "history", percent: 40 };
  const stop = beat("stop", [cease], { date: tomorrow, trigger });
  const result = await planHistoryEvents([stop], options);
  assert.equal(result.pendingState.stop.history.disposition, "player-consent");
  const event = beat("talks", [], { date: tomorrow, trigger, outcomes: [
    { id: "stop", text: "Fighting ends.", weight: 99, impactRows: [peace] },
    { id: "talk", text: "Talks continue.", weight: 1 },
  ] });
  const positive = { verdict: "justified", refs: ["event:diplomacy"] };
  const decision = await planHistoryEvents([event], { ...options, random: () => 0, judge: ([candidate]) => {
    assert.deepEqual(candidate.outcomes.map(row => row.id), ["talk"]);
    return { talks: { ...positive, outcomes: { talk: positive } } };
  } });
  assert.equal(decision.eligible[0].selectedOutcomeId, "talk");
});

test("generated duplicates cannot replace an authored truce with a wider settlement", () => {
  const base = coalitionWorld();
  const ours = base.wars.find(w => w.sideA.includes("France"));
  const other = base.wars.find(w => w !== ours);
  const { world: result, candidate } = pipeline([beat("stop", [cease], { date: tomorrow })], {
    base, playerPolities: ["Belgium"],
    events: [{ id: "signed", date: tomorrow, title: "Agreement", description: "An agreement.", scriptedBeat: "stop" }],
    warUpdates: [ours, other].map(war => ({ id: war.id, op: "end", eventIds: ["signed"] })),
  });
  assert.equal(candidate.warUpdates.length, 1);
  assert.equal(result.wars.find(war => war.id === ours.id).status, "ceasefire");
  assert.equal(result.wars.find(war => war.id === other.id).status, "active");
});

test("even a fixed-date vacancy respects an authored incumbent and still permits unconditional vacancies",()=>{
  const w=normalizeWorldState({...world,politicalActors:{byPolity:{Belgium:{polityKey:"Belgium",government:{
    headOfState:{id:"current",name:"Current officeholder"}
  }}}}});
  const vacancy=expectedIncumbent=>prepare([beat("vacancy",[{type:"vacate_office",polity:"Belgium",office:"headOfState",expectedIncumbent}])],w);
  assert.throws(()=>vacancy("other"),/expected officeholder/i);
  assert.equal(vacancy("current")[0].expectedIncumbent,"current");
  assert.equal(vacancy(undefined)[0].expectedIncumbent,undefined);
});
