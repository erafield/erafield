/*! Open Historia — unit orders reach the next jump, or say they did not: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/Map/unitsController.test.js
//
// Needs a full install: gameState.js -> assets.js -> maplibre-gl.
//
// A deploy, a disband and a request for orders each change what the next time
// skip is told (actions.json) and, for the first two, what is on the map
// (world.units). The card's Disband used to take the unit off the map without
// queueing any order, so the AI never heard of it; every write failure was
// swallowed, so the card said "Queued" for an order that was never saved, and a
// deploy whose unit could not be saved still queued its request.

import test from "node:test";
import assert from "node:assert/strict";
import { setRuntimeAssetEndpoints } from "../../runtime/assets.js";
import { setActiveFeatures } from "../../runtime/gameFeatures.js";
import { refreshLibraryCatalog } from "../../runtime/library.js";
import { applyUnitOrderCommit } from "../../../server/runtimeUnitOrder.js";
import { actorOwnerResolver } from "../../runtime/playerControlOwnership.js";
import { isSimulationBusy } from "../AI/simulationStatus.js";
import {
  ORDER_NOT_SAVED,
  deployUnit,
  disbandUnit,
  getUnitById,
  requestUnitOrders,
  revertUnitOrder,
  withdrawUnitOrder,
  startUnitsSync,
  getPlayerCode,
  getUnitOwnershipView,
  captureUnitAdminTarget,
  unitAdminTargetCurrent,
  reloadUnitAdminView,
  setUnitsOverride,
  partitionUnitOwnership,
  UNIT_TYPE_NOT_ALLOWED,
  unitReadyOn,
  warRoomManaged,
  getInteractionMode,
  setInteractionMode,
  placeUnitAdmin,
  updateUnitAdmin,
  isDeployableType,
} from "./unitsController.js";

// The local server's JSON routes, in memory, with a switch to fail a write.
const store = new Map();
const failing = new Set();
globalThis.fetch = async (url, init = {}) => {
  if (String(url).endsWith("/api/library")) return new Response(JSON.stringify({activeGameId:"unit-fixture",games:[{id:"unit-fixture",name:"Unit test"}],token:"units-controller"}),{status:200});
  if (String(url).endsWith("/api/runtime/turn-commit")) {
    if(failing.has("world")||failing.has("actions"))return new Response("disk full",{status:500});
    try {
      const assets=applyUnitOrderCommit(JSON.parse(init.body),"unit-fixture",JSON.parse(store.get("game")),JSON.parse(store.get("actions")),JSON.parse(store.get("world")));
      for (const [key,value] of Object.entries(assets)) {store.set(key,JSON.stringify(value));}
      return new Response(JSON.stringify({transactionId:"unit-fixture-commit",assets}),{status:200});
    } catch(error) {return new Response(error.message,{status:400});}
  }
  const match = /\/api\/runtime\/json\/(\w+)/.exec(String(url));
  if (!match) return new Response("not found", { status: 404 });
  const key = match[1];
  if (String(init.method || "GET").toUpperCase() === "PUT") {
    if (failing.has(key)) return new Response("disk full", { status: 500 });
    store.set(key, String(init.body));
    return new Response(String(init.body), { status: 200, headers: { "Content-Type": "application/json" } });
  }
  if (failing.has("read-"+key)) return new Response("read failed", { status: 500 });
  if (!store.has(key)) return new Response("missing", { status: 404 });
  return new Response(store.get(key), { status: 200, headers: { "Content-Type": "application/json" } });
};

const fleet = {
  id: "fleet-1", name: "Home Fleet", type: "naval", ownerCode: "United Kingdom", strength: 90, lng: -3, lat: 56, status: "idle",
};
const read = (key) => JSON.parse(store.get(key) ?? "null");
const savedUnits = () => read("world")?.units ?? [];
const savedActions = () => read("actions") ?? [];

let started = false;
let stopSync = () => {};
const reset = async () => {
  failing.clear();
  store.set("game", JSON.stringify({ country: "United Kingdom", round: 3, gameDate: "1940-06-01" }));
  // A scenario with no air power: the list is read when the map starts.
  store.set("world", JSON.stringify({ units: [fleet], allowedUnitTypes: ["infantry", "armor", "naval", "artillery", "garrison"] }));
  store.set("actions", JSON.stringify([]));
  if (!started) {
    await refreshLibraryCatalog({force:true});
    started = true;
    setRuntimeAssetEndpoints({ token: "units-controller" });
    stopSync = startUnitsSync();
    for (let tries = 0; tries < 100 && !(getPlayerCode() && getUnitById("fleet-1")); tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
  // Loading the library also refreshes its feature defaults.
  setActiveFeatures({ fronts:{battlefields:false} },{});
  // The controller's list follows each save; one round trip puts the fleet back.
  if (!getUnitById("fleet-1")) await revertUnitOrder({ unitId: "fleet-1", restore: fleet });
  store.set("world", JSON.stringify({ units: [fleet], allowedUnitTypes: ["infantry", "armor", "naval", "artillery", "garrison"] }));
};

const deployment = { type: "infantry", strength: 80, name: "1st Division", composition: "", lng: 1, lat: 50 };

test("read-side unit groups use native aliases and do not assign unknown or ambiguous owners",()=>{
  const rows=[{id:"exact",ownerCode:"France"},{id:"iso",ownerCode:"FRA"},{id:"alias",ownerCode:"French Republic"},{id:"foreign",ownerCode:"Spain"},{id:"ambiguous",ownerCode:"Common name"},{id:"missing",ownerCode:""}];
  const world={polityOverrides:{France:{code:"France",name:"French Republic",aliases:["Common name"]},Spain:{code:"Spain",name:"Spain",aliases:["Common name"]}}};
  const before=structuredClone(rows),resolve=actorOwnerResolver(world);
  const {myUnits,otherUnits}=partitionUnitOwnership(rows,"French Republic",resolve);
  assert.deepEqual(myUnits.map(u=>u.id),["exact","iso","alias"]);
  assert.deepEqual(otherUnits.map(u=>u.id),["foreign","ambiguous","missing"]);
  assert.deepEqual(partitionUnitOwnership(rows,"",resolve).myUnits,[]);
  assert.deepEqual(partitionUnitOwnership(rows,"Spain",resolve).myUnits.map(u=>u.id),["foreign"]);
  assert.deepEqual(rows,before,"projection never mutates ownership");
});

test("War Fronts blocks stale narrative controls, disabled branches and unsupported formations",async()=>{
  await reset();
  setActiveFeatures({fronts:{battlefields:true,navies:false,air:false}},{});
  for (const type of [" naval ","AIR","ghost",""]) {
    assert.deepEqual(await deployUnit({...deployment,type}),{ok:false,error:UNIT_TYPE_NOT_ALLOWED});
  }
  assert.match((await requestUnitOrders("fleet-1","Patrol")).error,/War Room/);
  assert.match((await disbandUnit("fleet-1")).error,/War Room/);
  assert.equal(warRoomManaged({...fleet,committedTo:"Northern Front"}),true);
  assert.equal(warRoomManaged({...fleet,type:"air",frontService:{kind:"wing"}}),true);
  assert.equal(savedUnits().length,1);
  assert.deepEqual(savedActions(),[]);
});

test("War Fronts rejects unavailable native commands without queueing a fallback formation",async()=>{
  await reset();
  setActiveFeatures({fronts:{battlefields:true}},{});
  for (const type of ["Infantry","NAVAL"]) {
    const reply=await deployUnit({...deployment,type,lng:NaN});
    assert.equal(reply.ok,false);
    assert.ok(reply.error);
  }
  assert.equal(savedUnits().length,1);
  assert.deepEqual(savedActions(),[]);
});

test("Training and fitting out end on the native readiness date",async()=>{
  await reset();
  setActiveFeatures({fronts:{battlefields:true}},{});
  const wing={type:"air",commissionedOn:"1940-06-01"};
  const guard={type:"infantry",frontService:{kind:"recruit",readyOn:"1940-06-04"}};
  assert.equal(unitReadyOn(wing,"1940-06-02"),"1940-06-08");
  assert.equal(unitReadyOn(wing,"1940-06-08"),null);
  assert.equal(unitReadyOn({...fleet,commissionedOn:"1940-06-01"},"1940-06-02"),"1940-06-11");
  assert.equal(unitReadyOn(guard,"1940-06-03"),"1940-06-04");
  assert.equal(unitReadyOn(guard,"1940-06-04"),null);
  setActiveFeatures({fronts:{battlefields:false}},{});
  assert.equal(unitReadyOn(wing,"1940-06-02"),null);
});

test("Naval falls back to one pending request only when War Fronts is off",async()=>{
  await reset();
  assert.deepEqual(await deployUnit({...deployment,type:" NAVAL ",name:"South Fleet"}),{ok:true});
  assert.equal(savedUnits().length,2);
  assert.equal(savedUnits()[1].type,"naval");
  assert.equal(savedUnits()[1].status,"pending");
  assert.equal(savedActions().length,1);
});

test("with battlefields disabled, deployment queues the pending unit and request", async () => {
  await reset();
  assert.deepEqual(await deployUnit(deployment), { ok: true });
  const unit = savedUnits().find((entry) => entry.name === "1st Division");
  assert.equal(unit?.status, "pending");
  assert.ok(getUnitOwnershipView().myUnits.some(entry=>entry.id===unit.id));
  const [request] = savedActions();
  assert.match(request.text, /^Deploy request: 1st Division/);
  assert.deepEqual(request.unitRevert, { unitId: unit.id, remove: true });
});

test("a deploy whose unit cannot be saved leaves no request behind", async () => {
  await reset();
  failing.add("world");
  assert.deepEqual(await deployUnit(deployment), { ok: false, error: ORDER_NOT_SAVED });
  assert.deepEqual(savedActions(), [], "neither half was committed");
  assert.equal(savedUnits().some((entry) => entry.name === "1st Division"), false);
});

test("a deploy whose request cannot be saved leaves no unit behind", async () => {
  await reset();
  failing.add("actions");
  assert.equal((await deployUnit(deployment)).ok, false);
  assert.equal(savedUnits().some((entry) => entry.name === "1st Division"), false);
});

test("disbanding a unit tells the next jump, and deleting that order brings the unit back", async () => {
  await reset();
  assert.deepEqual(await disbandUnit("fleet-1"), { ok: true });
  assert.equal(savedUnits().some((entry) => entry.id === "fleet-1"), false, "it leaves the map now");
  const [order] = savedActions();
  assert.match(order.text, /^Disband order: Home Fleet/);
  assert.equal(order.status, "planned");
  assert.equal(order.unitRevert.restore.name, "Home Fleet", "the order carries the unit as it was");

  assert.ok(await withdrawUnitOrder(order.id));
  assert.deepEqual(savedActions(),[],"withdrawal and map restoration are atomic");
  const back = savedUnits().find((entry) => entry.id === "fleet-1");
  assert.equal(back?.name, "Home Fleet");
  assert.equal(back?.strength, 90);
  assert.deepEqual([back.lng, back.lat], [-3, 56]);
});

test("a unit brought back from a disband is not left marching under an order that went with it", async () => {
  await reset();
  const marching = { ...fleet, status: "moving", posture: "advancing", orderId: "order-1" };
  assert.deepEqual(await disbandUnit("fleet-1"), { ok: true });
  assert.equal(await revertUnitOrder({ unitId: "fleet-1", restore: marching }), true);
  const back = savedUnits().find((entry) => entry.id === "fleet-1");
  assert.equal(back?.status, "idle");
  assert.equal(back?.orderId, "");
  assert.equal(back?.posture, "");
});

test("a disband that cannot be saved keeps the unit and queues nothing", async () => {
  await reset();
  failing.add("world");
  assert.deepEqual(await disbandUnit("fleet-1"), { ok: false, error: ORDER_NOT_SAVED });
  assert.deepEqual(savedActions(), []);
  assert.ok(savedUnits().some((entry) => entry.id === "fleet-1"));
});

test("disbanding a unit not yet confirmed withdraws its deploy request instead", async () => {
  await reset();
  await deployUnit(deployment);
  const pending = savedUnits().find((entry) => entry.name === "1st Division");
  assert.deepEqual(await disbandUnit(pending.id), { ok: true });
  assert.equal(savedUnits().some((entry) => entry.id === pending.id), false);
  assert.deepEqual(savedActions(), [], "no request to raise it again, and no disband order for a unit never raised");
});

test("a request for orders says whether it was saved, and why not", async () => {
  await reset();
  assert.deepEqual(await requestUnitOrders("fleet-1", "Shadow the enemy squadron"), { ok: true });
  assert.match(savedActions()[0].text, /^Orders requested for Home Fleet/);
  failing.add("actions");
  assert.deepEqual(await requestUnitOrders("fleet-1", "Return to Scapa Flow"), { ok: false, error: ORDER_NOT_SAVED });
  assert.equal(savedActions().length, 1);
  assert.equal((await requestUnitOrders("no-such-unit", "Anything")).ok, false);
});

// In a shared game the order is the host's to take, and its refusal is the card's to show: the card said the order
// could not be saved whatever the host had answered (the gap audit of 2026-11-18).
test("in a shared game a request for orders is asked of the host, and comes back with the host's reason", async () => {
  await reset();
  const { setSharedRequester } = await import("../../multiplayer/client/sharedGameBridge.js");
  const { startRemoteRuntime, stopRemoteRuntime } = await import("../../multiplayer/client/remoteRuntime.js");
  const asked = [];
  setSharedRequester(async (t, fields) => {
    asked.push({ t, ...fields });
    return asked.length === 1 ? { ok: true, error: "" } : { ok: false, error: "At most 12 orders a round." };
  });
  startRemoteRuntime({ publish: () => {}, urlFor: () => "" });
  try {
    assert.deepEqual(await requestUnitOrders("fleet-1", "Shadow the enemy squadron"), { ok: true });
    assert.deepEqual(await requestUnitOrders("fleet-1", "Return to Scapa Flow"), { ok: false, error: "At most 12 orders a round." });
    assert.deepEqual(asked.map((entry) => entry.t), ["order", "order"]);
    assert.match(asked[1].text, /^Orders requested for Home Fleet .*Return to Scapa Flow/);
  } finally {
    stopRemoteRuntime();
    setSharedRequester(null);
  }
});

test("a deploy of a type the scenario does not allow is refused, whoever asks", async () => {
  await reset();
  assert.deepEqual(await deployUnit({ ...deployment, type: "air", name: "1st Air Wing" }), { ok: false, error: UNIT_TYPE_NOT_ALLOWED });
  assert.deepEqual(savedActions(), []);
  assert.equal(savedUnits().some((entry) => entry.name === "1st Air Wing"), false);
});

test("the Force Manager's edits and hand placements say whether they were saved", async () => {
  await reset();
  const edited = await updateUnitAdmin("fleet-1", { name: "Home Fleet (repaired)", strength: 100, status: "idle", note: "Refitted at Rosyth" });
  assert.equal(edited?.name, "Home Fleet (repaired)");
  assert.equal(savedUnits()[0].note, "Refitted at Rosyth");
  assert.deepEqual(savedActions(), [], "an edit is not an order");
  assert.deepEqual([(await placeUnitAdmin("fleet-1", -1.5, 55))?.lng, savedUnits()[0].lat], [-1.5, 55]);

  failing.add("world");
  assert.equal(await updateUnitAdmin("fleet-1", { name: "Lost" }), null);
  assert.equal(await placeUnitAdmin("fleet-1", 0, 50), null);
  assert.equal(savedUnits()[0].name, "Home Fleet (repaired)");
});

// deployUnit refuses a type the scenario does not allow, whoever calls it: the
// advisor's one-click deployments could place an air wing in a scenario that
// allows only infantry and garrison (B201).
test("a scenario's allowed troop types bind every deployment", () => {
  assert.equal(isDeployableType("air", ["infantry", "garrison"]), false);
  assert.equal(isDeployableType("infantry", ["infantry", "garrison"]), true);
  assert.equal(isDeployableType("Infantry", ["infantry", "garrison"]), true);
});

test("no list, or an empty one, allows every type", () => {
  assert.equal(isDeployableType("air", null), true);
  assert.equal(isDeployableType("air", []), true);
});

test("admin repair uses fresh exact formation state and preserves explicit zero and unrelated fields",async()=>{
  await reset();assert.equal(await reloadUnitAdminView(),true);
  const unit=getUnitById("fleet-1"),target=captureUnitAdminTarget(unit);
  assert.ok(target);assert.ok(unitAdminTargetCurrent(target));
  const saved=await updateUnitAdmin(unit.id,{strength:0},target);
  assert.equal(saved?.strength,0);assert.equal(saved.ownerCode,unit.ownerCode);assert.equal(saved.name,unit.name);
  assert.equal(savedUnits()[0].strength,0);assert.deepEqual(savedActions(),[]);
  assert.equal(unitAdminTargetCurrent(target),false);
});
test("stale persisted formation and missing strict read refuse without writing",async()=>{
  await reset();assert.equal(await reloadUnitAdminView(),true);
  const target=captureUnitAdminTarget(getUnitById("fleet-1"));assert.ok(target);
  const world=read("world");world.units[0].note="Fresh native note";store.set("world",JSON.stringify(world));
  const before=store.get("world");
  assert.equal(await updateUnitAdmin("fleet-1",{name:"Stale edit"},target),null);
  assert.equal(store.get("world"),before);
  assert.equal(await reloadUnitAdminView(),true);
  const fresh=captureUnitAdminTarget(getUnitById("fleet-1"));assert.ok(fresh);
  failing.add("read-world");
  assert.equal(await updateUnitAdmin("fleet-1",{name:"Read error"},fresh),null);
  assert.equal(store.get("world"),before);failing.clear();
});
test("admin repair and relocation reject invalid fields or duplicate work before a native write",async()=>{
  await reset();assert.equal(await reloadUnitAdminView(),true);
  const target=captureUnitAdminTarget(getUnitById("fleet-1")),before=store.get("world");
  for(const patch of [{strength:NaN},{strength:101},{strength:-1},{strength:0.5},{name:" "},{ownerCode:"France"},{lng:3},{status:"invented"}])assert.equal(await updateUnitAdmin("fleet-1",patch,target),null);
  assert.equal(await placeUnitAdmin("fleet-1",null,50,target),null);
  assert.equal(await placeUnitAdmin("fleet-1",0,0,target),null);
  assert.equal(await placeUnitAdmin("fleet-1",3,100,target),null);
  assert.equal(store.get("world"),before);
  const task=updateUnitAdmin("fleet-1",{note:"First repair"},target);
  assert.equal(isSimulationBusy(),true);
  assert.equal(await updateUnitAdmin("fleet-1",{note:"Second repair"},target),null);
  assert.equal((await task)?.note,"First repair");
  assert.equal(isSimulationBusy(),false);
});
test("pending player deployment and its Action remain paired under administrative repair",async()=>{
  await reset();assert.deepEqual(await deployUnit(deployment),{ok:true});
  const pending=savedUnits().find(unit=>unit.name===deployment.name);assert.equal(pending.status,"pending");
  const beforeWorld=store.get("world"),beforeActions=store.get("actions");
  assert.equal(captureUnitAdminTarget(getUnitById(pending.id)),null);
  assert.equal(await updateUnitAdmin(pending.id,{status:"idle"}),null);
  assert.equal(await placeUnitAdmin(pending.id,10,20),null);
  assert.equal(await updateUnitAdmin("fleet-1",{status:"pending"}),null);
  assert.equal(store.get("world"),beforeWorld);assert.equal(store.get("actions"),beforeActions);
});
test("repair type changes obey scenario base type and custom owner restrictions",async()=>{
  await reset();const world=read("world");
  world.unitTypes=[{id:"royal-fleet",name:"Royal Fleet",base:"naval",owners:["United Kingdom"]},{id:"foreign-fleet",name:"Foreign Fleet",base:"naval",owners:["France"]},{id:"air-wing",name:"Wing",base:"air",owners:[]}];
  store.set("world",JSON.stringify(world));assert.equal(await reloadUnitAdminView(),true);
  const target=captureUnitAdminTarget(getUnitById("fleet-1")),before=store.get("world");
  assert.equal(await updateUnitAdmin("fleet-1",{type:"naval",unitType:"foreign-fleet"},target),null);
  assert.equal(await updateUnitAdmin("fleet-1",{type:"air",unitType:"air-wing"},target),null);
  assert.equal(await updateUnitAdmin("fleet-1",{type:"naval",unitType:"missing"},target),null);
  assert.equal(store.get("world"),before);
  const result=await updateUnitAdmin("fleet-1",{type:"naval",unitType:"royal-fleet"},target);
  assert.equal(result?.unitType,"royal-fleet");assert.equal(result?.type,"naval");
});
test("staged reveal is inspectable but not writable; the live target survives only unchanged",async()=>{
  await reset();assert.equal(await reloadUnitAdminView(),true);
  const live=getUnitById("fleet-1"),target=captureUnitAdminTarget(live),before=store.get("world");
  setUnitsOverride([{...live,name:"Earlier fleet",strength:40}]);
  try{
    assert.equal(getUnitOwnershipView().myUnits[0].name,"Earlier fleet");
    assert.equal(captureUnitAdminTarget(getUnitById("fleet-1")),null);
    assert.equal(unitAdminTargetCurrent(target),false);
    assert.equal(await updateUnitAdmin("fleet-1",{name:"Historical write"},target),null);
    assert.equal(store.get("world"),before);
  }finally{setUnitsOverride(null);}
  assert.equal(unitAdminTargetCurrent(target),true);
});
test("same campaign actor clock drift is refused in the fresh native queue",async()=>{
  await reset();assert.equal(await reloadUnitAdminView(),true);
  const target=captureUnitAdminTarget(getUnitById("fleet-1")),before=store.get("world");
  const game=read("game");store.set("game",JSON.stringify({...game,round:4,gameDate:"1940-06-02"}));
  assert.equal(await updateUnitAdmin("fleet-1",{note:"Old clock"},target),null);
  assert.equal(store.get("world"),before);
  store.set("game",JSON.stringify(game));
});
test("shared guest and registered host cannot use the solo administrative writer",async()=>{
  await reset();assert.equal(await reloadUnitAdminView(),true);
  const {setSharedGameRole}=await import("../../multiplayer/client/sharedGameBridge.js");
  const {startRemoteRuntime,stopRemoteRuntime}=await import("../../multiplayer/client/remoteRuntime.js");
  const target=captureUnitAdminTarget(getUnitById("fleet-1")),before=store.get("world");
  setSharedGameRole("host");
  try{assert.equal(await updateUnitAdmin("fleet-1",{name:"Host edit"},target),null);assert.equal(captureUnitAdminTarget(getUnitById("fleet-1")),null);}finally{setSharedGameRole("");}
  startRemoteRuntime({publish:()=>{},urlFor:()=>""});
  try{assert.equal(await updateUnitAdmin("fleet-1",{name:"Guest edit"},target),null);}finally{stopRemoteRuntime();}
  assert.equal(store.get("world"),before);
});

// Last: it stops the controller's sync.
test("a placement left armed ends with the map", () => {
  setInteractionMode({ kind: "deploy", params: deployment });
  stopSync();
  assert.equal(getInteractionMode().kind, "idle");
});

test("a failed withdrawal retains both the unit removal and its pending action",async()=>{
  await reset();
  assert.equal((await disbandUnit("fleet-1")).ok,true);
  const before=structuredClone(savedActions());
  failing.add("world");
  assert.equal(await withdrawUnitOrder(before[0].id),null);
  assert.deepEqual(savedActions(),before);
  assert.equal(savedUnits().some(unit=>unit.id==="fleet-1"),false);
  failing.clear();
  assert.ok(await withdrawUnitOrder(before[0].id));
  assert.deepEqual(savedActions(),[]);
  assert.equal(savedUnits().some(unit=>unit.id==="fleet-1"),true);
});
