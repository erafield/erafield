/*! erafield | Scripted military modifiers and campaign portability. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { normalizeScriptedEvents } from "./gameFeatures.js";
import { normalizeImpactRow, impactRowProblems } from "./scriptedImpacts.js";
import { normalizeWorldState, normalizeEvents } from "../src/runtime/gameState.js";
import { syntheticMap, frontInput } from "../src/runtime/fronts/syntheticMap.js";
import { runFronts } from "../src/runtime/fronts/engine.js";
import { militaryEffects } from "../src/runtime/militaryModifiers.js";
import { buildScriptedImpactsInstruction, ensureScriptedEventsWithImpacts, scriptedBeatWrittenNote } from "../src/Game/AI/scriptedEventImpacts.js";
import { giveSegmentEventIds } from "../src/Game/AI/ledgerPins.js";
import { prepareNativeScriptedOutcomes, bindNativeScriptedOutcomes, verifyNativeScriptedRecords,
  verifyNativeScriptedOutcomes, verifyNativeScriptedCoverage, partitionPreparedNativeScriptedOutcomes,
  scriptedMilitaryBattleWorld, applyScriptedMilitaryModifiers, remapNativeScriptedOutcomes } from "../src/Game/AI/scriptedNativeOutcomes.js";

const startDate="2026-01-01", date="2026-01-05", later="2026-01-08", country="Eastland";
const modifier={id:"mud",name:"Spring mud",owner:country,activation:"event",effects:{attack:-15},durationDays:7};
const row={type:"military_modifier",polity:country,modifierId:"mud",operation:"activate"};
const remove={...row,operation:"remove"};
const world = (template=modifier) => normalizeWorldState({
  customRegions:true, ownerCodes:[template.owner],
  polityOverrides:{[template.owner]:{name:template.owner,code:template.owner,status:"active",formerNames:[country]}},
  regionOwnershipOverrides:{east:template.owner}, warSettings:{militaryModifiers:[template]},
});
function beat(id, operation, day=date) {
  return normalizeScriptedEvents([{id,date:day,text:"Weather report",impactRows:[operation]}])[0];
}
function execute(beats,w) {
  const req=prepareNativeScriptedOutcomes(beats,w,{startDate});
  const candidate={events:ensureScriptedEventsWithImpacts([],beats).events};
  giveSegmentEventIds(candidate.events);
  const bound=bindNativeScriptedOutcomes(candidate,beats,req,w);
  verifyNativeScriptedCoverage(beats,bound);
  verifyNativeScriptedRecords(bound,candidate,w);
  const ids=new Map(candidate.events.map((e,i)=>[e.id,"canonical-"+i]));
  const receipts=remapNativeScriptedOutcomes(bound,ids);
  const events=normalizeEvents(candidate.events.map(event=>({...event,id:ids.get(event.id)})));
  const next=applyScriptedMilitaryModifiers(receipts,w,startDate);
  verifyNativeScriptedOutcomes(receipts,next,events);
  return {next,receipts,events};
}

test("event and selected outcome activate and remove on their dates, including after a rename",()=>{
  const changed=world({...modifier,owner:"New Eastland"});
  const chosen=normalizeScriptedEvents([{id:"storm",date,text:"Weather",outcomes:[
    {id:"wet",text:"Rain",impactRows:[row]},{id:"dry",text:"Sunshine",impactRows:[remove]}]}])[0];
  const beats=[{...chosen,selectedOutcomeId:chosen.outcomes[0].id},beat("clears",remove,later)];
  assert.match(buildScriptedImpactsInstruction(beats,changed), /New Eastland gains the military modifier "Spring mud"/);
  assert.match(scriptedBeatWrittenNote(beats[1],{world:changed}), /New Eastland loses the military modifier "Spring mud"/);
  const {next,receipts,events}=execute(beats,changed);
  assert.deepEqual(militaryEffects(next,"New Eastland",date),{attack:-15});
  assert.deepEqual(militaryEffects(next,"New Eastland",later),{});
  assert.equal(next.militaryModifierChanges.length,2);
  assert.throws(()=>verifyNativeScriptedCoverage(beats,[{...receipts[0],operation:"remove"},receipts[1]]));
  assert.throws(()=>verifyNativeScriptedOutcomes(receipts,changed,events));
  assert.throws(()=>applyScriptedMilitaryModifiers(receipts,next,startDate));
});

test("the final battle uses only accepted dated carriers, independently of a stale forecast", () => {
  const owner = "Aland";
  const combat = world({ ...modifier, owner, effects: { attack: 50 }, durationDays: 0 });
  const game = { startDate, gameDate: startDate, round: 1 };
  const onset = beat("storm", { ...row, polity: owner }, "2026-01-03");
  const { receipts, events, next } = execute([onset], combat);
  const simulate = (req = receipts, carriers = events, toDate = "2026-01-21", state = combat, clock = game) =>
    scriptedMilitaryBattleWorld(req, state, carriers, clock, toDate);
  const projected = simulate();
  assert.equal(simulate([]), combat);
  assert.deepEqual(projected.militaryModifierChanges, next.militaryModifierChanges);
  assert.deepEqual(militaryEffects(projected, owner, "2026-01-02"), {});
  assert.deepEqual(militaryEffects(projected, owner, "2026-01-03"), { attack: 50 });
  assert.equal(combat.militaryModifierChanges?.length ?? 0, 0);
  assert.throws(() => simulate(receipts, []), /matching event/);
  assert.throws(() => simulate(receipts, [...events, ...events]), /matching event/);
  assert.throws(() => simulate(receipts, events, "2026-01-02"), /matching event/);
  assert.throws(() => simulate(receipts, events, later, projected));
  assert.throws(() => simulate(receipts, events, later, combat, { ...game, round: 2, gameDate: onset.date }));
  assert.throws(() => simulate(receipts, [{ ...events[0], scriptedBeat: "other" }]), /matching event/);
  const { receipts: first, events: opening } = execute([{ ...onset, date: startDate }], combat);
  assert.deepEqual(militaryEffects(simulate(first, opening), owner, startDate), { attack: 50 });
  const sheet = syntheticMap({ layout:["AAAABBBB","AAAABBBB","AAAABBBB","AAAABBBB"],
    legend:{ A:owner, B:"Borduria" }, west:20, north:52, step:1, stepLat:.5, key:"military" });
  const held = ({ warSettings, militaryModifierChanges, militaryModifierStartDate }) => {
    let last;
    runFronts(frontInput(sheet, { warSettings, militaryModifierChanges, militaryModifierStartDate,
      fromDate:startDate, mechanics:{military:true}, militaryOf:()=>null, staff:true, troops:1, days:20, strengthOf:()=>4,
      staffPolicy:(battle,s)=>({order:battle.sides[s][0] === owner ? "advance" : "hold",sector:"all"}),
      watch:seen=>{ last = seen.holders; } }));
    return last.filter(holder=>holder===0).length;
  };
  assert.ok(held(projected) > held(combat));
  assert.equal(held(projected), held(next));
});

test("inapplicable and contradictory changes are skipped before claiming the beat",()=>{
  for (const bad of [remove,{...row,polity:"Other"},{...row,modifierId:"other"},{...row,operation:"enable"}]) {
    const planned=partitionPreparedNativeScriptedOutcomes([beat("check",bad)],world(),{startDate});
    assert.equal(planned.requirements.length,0);
    assert.equal(planned.skippedBeats.length,1);
  }
  assert.ok(impactRowProblems(normalizeImpactRow({...row,modifierId:"x".repeat(165)})).length);
  assert.ok(impactRowProblems(normalizeImpactRow({...row,polity:[country]})).length);
  const conflict={...beat("conflict",row),impactRows:[row,remove]};
  assert.throws(()=>prepareNativeScriptedOutcomes([conflict],world(),{startDate}));
  const initial=world({...modifier,activation:"start"});
  const {next}=execute([beat("early",remove)],initial);
  assert.equal(militaryEffects(next,country,startDate).attack,-15);
  assert.deepEqual(militaryEffects(next,country,date),{});
});

test("scenario and save round trips keep definitions, authored impacts and the dated change independently",async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"ef-modifiers-"));
  process.env.OH_DATA_DIR=dir;
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const store=await import("./libraryStore.js");
  const scenario=store.createScenario({name:"Modifier QA"}).scenario.id;
  const bundle=store.exportScenarioBundle(scenario);
  const effects={attack:10000,defence:-120,deliveries:250,readiness:75};
  bundle.data.world=world({...modifier,effects});
  bundle.data.game={country,startDate,gameDate:startDate,round:1};
  bundle.scenario.features={worldDirection:{scriptedEvents:[beat("storm",row)]}};
  store.updateScenarioFromBundle(scenario,bundle);
  const exported=store.exportScenarioBundle(scenario);
  const restored=store.importScenarioBundle(JSON.parse(JSON.stringify(exported))).scenario.id;
  const copy=store.exportScenarioBundle(restored);
  const beats=copy.scenario.features.worldDirection.scriptedEvents;
  assert.deepEqual(beats[0].impactRows,[row]);
  assert.equal(copy.data.world.warSettings.militaryModifiers[0].name,"Spring mud");
  const id=store.createGame({name:"Weather test",scenarioId:restored,setActive:true}).game.id;
  const before=store.getGameDetails(id).data;
  const {next,events,receipts}=execute(beats,before.world);
  store.writeRuntimeTurnState({actions:[],chat:[],colors:{},game:{...before.game,round:2,gameDate:date},events,world:next});
  const game=store.importGameBundle(JSON.parse(JSON.stringify(store.exportGameBundle(id)))).game.id;
  const after=store.exportGameBundle(game).data;
  verifyNativeScriptedOutcomes(receipts,normalizeWorldState(after.world),after.events);
  assert.deepEqual(militaryEffects(after.world,country,date),effects);
  assert.deepEqual(militaryEffects(after.world,country,"2026-01-12"),{});
  assert.deepEqual(militaryEffects(before.world,country,date),{});
});
