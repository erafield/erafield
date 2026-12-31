// Private offline land exercise. The store is imported only after isolation.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { groupOpening } from "../tools/e009/landContact.js";
import { planLandTurn } from "../tools/e009/landTurn.js";
import { normalizeForces } from "../src/runtime/forces/state.js";
import { applyForcesOp } from "../src/runtime/forces/ops.js";
const dir = mkdtempSync(join(tmpdir(), "e009-authority-"));
process.env.OH_DATA_DIR = dir;
const { sample, initialize, current, session, advance, publish, undo } = await import("../tools/e009/landTurnFixture.js");
after(() => rmSync(dir, { recursive: true, force: true }));
const player = sample.viewer;
const armyId = sample.army.id;
const ids = ["f1", "f2", "f3"];
const opening = groupOpening(sample);
const forces = normalizeForces(opening.forces);
for (const f of forces.formations) if (ids.includes(f.id)) f.kind = "armor";
const reserve = applyForcesOp(forces, { op: "army", name: "Reserve", units: ["f4"] }, { player });
assert.ok(reserve.army);
opening.forces = JSON.parse(JSON.stringify(reserve.forces));
opening.sector = { armyId, viewer: player, visible: opening.regions.map(r => r.id) };
initialize(opening);
const latest = s => s.world.landProof.receipts.at(-1)?.command;
const execute = (s, action) => planLandTurn(s, advance(s, 1), session, () => ({}), null, null, null, action);
test("three armoured divisions start under personal control despite the general", () => {
  const s = current();
  const next = execute(s, { kind: "continue", revision: s.game.canonicalCommitRevision });
  assert.deepEqual(latest(next)?.manual, ids);
});
import { queueGeneral, sectorView, span } from "../tools/e009/landCommand.js";
const view = s => sectorView(s, session);
const stroke = [[20.75,51.98],[20.75,51.57],[20.75,51.02]];
const delegate = s => ({ kind: "delegate", revision: view(s).revision, stroke,
  refs: span(view(s),stroke), goal: [[21.62,51.92],[21.62,51.08]] });
import { execFileSync } from "node:child_process";
function reopen() {
  const src = "import {current,session} from './tools/e009/landTurnFixture.js';" +
    "import {sectorView} from './tools/e009/landCommand.js';" +
    "console.log(JSON.stringify(sectorView(current(),session)))";
  return JSON.parse(execFileSync(process.execPath,["--input-type=module","-e",src],{encoding:"utf8"}).trim().split("\n").at(-1));
}
const report = (stage,s) => {
  const v = view(s);
  console.log("VIEW",JSON.stringify({stage,...v}));
  const own = normalizeForces(s.world.forces);
  const units = v.units.map(t => [t.id,t.at,t.authority,t.order,own.orders.find(o=>o.id===t.order)?.by]);
  console.log(stage, JSON.stringify({ revision:v.revision, units, dispatch:latest(s).dispatch }));
  return units;
};
test("manual takeover, persistent exclusion, stale general rejected, deliberate hand-back", () => {
  const start = current();
  const first = delegate(start);
  console.log("VIEW",JSON.stringify({stage:"opening",...view(start)}));
  assert.equal(first.refs.length,7);
  const payload = execute(start,first);
  publish(payload);
  const commanded = current();
  const all = report("plan",commanded);
  assert.ok(all.every(t=>t[4]==="general"));
  assert.equal(executeRetry(commanded,start,first).status,"duplicate");
  const pending = queueGeneral(commanded,session);
  const take = { kind:"take", unit:"f3", destination:[20.075,51.925],
    revision:view(commanded).revision, planId:view(commanded).plan.id };
  publish(execute(commanded,take));
  const split = current();
  const mix = report("take",split);
  assert.deepEqual(reopen(),view(split));
  assert.throws(()=>execute(split,{kind:"return",unit:"f4",planId:pending.planId,revision:view(split).revision}),/hand-back/);
  assert.deepEqual(mix.map(t=>t[4]),["general","general","player"]);
  assert.deepEqual(mix.slice(0,2).map(t=>t[3]),all.slice(0,2).map(t=>t[3]));
  assert.throws(()=>execute(split,pending),/stale/);
  assert.throws(()=>execute(split,{...pending,revision:view(split).revision}),/unbound/);
  assert.equal(view(split).paths.length>1,true);
  const partial = queueGeneral(split,session);
  assert.deepEqual(partial.units.map(t=>t.id),["f1","f2"]);
  assert.throws(()=>execute(split,partial),/front changed/);
  const updated = [[21.5,51.8],[21.5,51.46]];
  const revise = {kind:"revise", stroke:updated, refs:span(view(split),updated), goal:[[21.91,51.82],[21.91,51.43]],
    planId:view(split).plan.id, revision:view(split).revision};
  publish(execute(split,revise));
  const resumed = current();
  const renewed = report("mixed",resumed);
  assert.equal(renewed[2][3],mix[2][3]);
  assert.ok(renewed.slice(0,2).every((t,i)=>t[3]!==mix[i][3] && t[4]==="general"));
  assert.notDeepEqual(renewed[2][1],all[2][1]);
  const south = [[21.1,51.4],[21.44,51.4]];
  const release = { kind:"return", unit:"f3", revision:view(resumed).revision, planId:view(resumed).plan.id };
  assert.throws(()=>execute(resumed,release),/front changed/);
  release.redraw = { stroke:south, refs:span(view(resumed),south), goal:[[21.72,51.34],[21.72,51.15]] };
  publish(execute(resumed,release));
  const end = current();
  const back = report("hand",end);
  assert.deepEqual(reopen(),view(end));
  assert.equal(back[2][4],"general");
  assert.deepEqual(latest(end).dispatch[0].from,renewed[2][1]);
  assert.deepEqual(latest(end).dispatch.map(d=>d.id),["f3"]);
  assert.throws(()=>execute(end,pending),/stale/);
  assert.throws(()=>execute(end,partial),/stale/);
  undo(0);
  assert.deepEqual(latest(current()),latest(resumed));
  assert.throws(()=>execute(current(),release),/stale/);
  undo(2);
  assert.deepEqual(current().world,start.world);
});
function executeRetry(s,prior,a) {
  return planLandTurn(s,advance(prior,1),session,()=>({}),null,null,null,a);
}
test("unknown, disconnected, wrong-side, forged, stale or unrelated requests do not publish", () => {
  const s = current(), v = view(s), first = delegate(s);
  assert.throws(()=>span(v,[[20.3,51.57],[20.75,51.22]]),/off front/);
  assert.deepEqual(span(v,[...stroke].reverse()),[...first.refs].reverse());
  const gap = structuredClone(s);
  gap.world.landProof.opening.sector.visible = gap.world.landProof.opening.sector.visible.filter(id=>id!=="A3-4");
  const limited = view(gap);
  assert.equal(limited.gaps,"unknown");
  assert.equal(limited.paths.length,2);
  assert.throws(()=>span(limited,[stroke[0],stroke.at(-1)]),/disconnected/);
  assert.throws(()=>sectorView(s,{...session,country:sample.parties[1]}),/viewer/);
  assert.throws(()=>execute(s,{...first,goal:[[20.4,51.6],[20.4,51.2]]}),/objective/);
  assert.throws(()=>execute(s,{...first,refs:first.refs.slice(1)}),/selection/);
  assert.throws(()=>execute(s,{...first,revision:0}),/stale/);
  assert.throws(()=>execute(s,{...first,kind:"replan"}),/unbound/);
  assert.throws(()=>planLandTurn(s,advance(s,1),session,()=>({})),/wrong command path/);
  assert.deepEqual(current(),s);
});
test("moving a damaged unit changes only its army, without implicitly delegating", () => {
  const original = normalizeForces(current().world.forces);
  const old = original.formations.find(f=>f.id==="f2");
  const injured = {...old,strength:63,stock:4,tired:0.31};
  const source = normalizeForces({...original,formations:original.formations.map(f=>f.id===old.id?injured:f)});
  const saved = source.formations.find(f=>f.id===old.id);
  const move = (from,army) => applyForcesOp(from,{op:"army",army,units:[old.id]}, {player}).forces;
  const changed = move(source,reserve.army.id);
  assert.deepEqual(changed.formations.filter(f=>f.id===old.id),[{...saved,army:reserve.army.id}]);
  assert.deepEqual(move(changed,armyId).formations,source.formations);
  assert.ok(original.armies.find(a=>a.id===armyId).general);
  assert.ok(view(current()).units.every(t=>t.authority==="player"));
});
test("second location uses current region geometry, never opening coordinates", () => {
  const shifted = current();
  for (const r of shifted.world.landProof.opening.regions)
    for (const p of r.geometry.coordinates[0]) p[0] -= 18;
  const v = view(shifted);
  assert.throws(()=>span(v,stroke),/off front/);
  assert.equal(span(v,stroke.map(([x,y])=>[x-18,y])).length,7);
});
test("a general can remain appointed while the whole army follows the player", () => {
  const s = current();
  const order = { kind:"direct",unit:"f1",destination:[20.075,51.925],revision:view(s).revision };
  publish(execute(s,order));
  const next = current();
  const v = reopen();
  assert.ok(v.general && !v.plan);
  assert.deepEqual(v.units.map(u=>u.authority),["player","player","player"]);
  const orderId = v.units.find(t=>t.id==="f1").order;
  assert.equal(normalizeForces(next.world.forces).orders.find(o=>o.id===orderId)?.by,"player");
  assert.throws(()=>execute(next,queueGeneral(next,session)),/unbound/);
  const a = {kind:"continue",revision:v.revision};
  publish(planLandTurn(next, advance(next,2), session, ()=>({}),null,null,null,a));
  assert.deepEqual(reopen().units.map(u=>u.authority),["player","player","player"]);
  undo(1);
});
test("a fresh mixed order survives a two-day skip without issuing another AI order", () => {
  const s = current();
  publish(execute(s,delegate(s)));
  const d = current();
  const queued = queueGeneral(d,session);
  publish(execute(d,{kind:"take",unit:"f3",destination:[20.075,51.925],
    revision:view(d).revision,planId:queued.planId}));
  const next = current();
  publish(planLandTurn(next, advance(next,2), session, ()=>({}), null,null,null,
    {kind:"continue",revision:view(next).revision}));
  assert.deepEqual(reopen().units.map(u=>u.authority),["general","general","player"]);
  assert.throws(()=>execute(current(),queued),/stale/);
  assert.deepEqual(latest(current()).dispatch,[]);
  undo(2);
});
