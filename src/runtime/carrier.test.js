/*! erafield | Shared airfields and mobile squadrons. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { syntheticMap } from "./fronts/syntheticMap.js";
import { createFrontRun } from "./fronts/engine.js";
import { runTurnFronts } from "../Game/AI/frontTurn.js";
import { deckId, deckStations } from "./carrier.js";
import { homeAirView } from "./fronts/homeAir.js";
import { normalizeWarSettings } from "./warSettings.js";
import { airBasePlan, applyBasingOrder, normalizeBasing } from "./fronts/airBases.js";
import { applyAirStrikeOp, basedRaidUnits, missionId, militarySites } from "./fronts/airStrikeOps.js";
import { resolveAirStrikes } from "./fronts/airStrike.js";

const player = "Aland", date = "2026-03-01";
const ship = { id:"ship", ownerCode:player, strength:100, name:"Ocean", type:"naval", lng:2, lat:48 };
const site = { id:"west", owner:player, name:"Home", lng:1, lat:50, capacity:40 };
const host = { ...site, owner:"Host", id:"east", name:"East", lng:6, capacity:16 };
const chart = { controllerOf:(lng,lat) => lat < 49 ? "" : lng > 7 ? "Far" : lng > 4 ? "Host" : player,
  sea:(_,lat) => lat < 49, landNear:() => true, coastOff:() => true };
const config = { player, date, chart };
const agreement = { id:"access", parties:[player,"Host"], type:"military_access", status:"active",
  startedDate:date, effects:{ defence:{ air:true } } };
const wars = [{ id:"war", status:"active", sideA:[player], sideB:["Far"] }];
const marker = { id:"station", ownerCode:"Far", name:"Station", kind:"military_base", family:"military", lng:8, lat:50, status:"active" };
const scenario = (deck = true) => ({
  warSettings: normalizeWarSettings({ airBases:{ mode:"placed", bases:[site,host], reach:900,
    carriers: deck ? [{ owner:player, fleetId:ship.id, capacity:12 }] : [],
    countries:[{country:player,wings:[{}]}] }, capabilities:[{ aircraft:24 }] }),
  units:[ship], markers:[marker], wars,
});
const plan = (world, options) => airBasePlan(world, { ...config, ...options });
const wing = world => plan(world).wings[0];
function move(world, baseId) {
  const change = applyBasingOrder(world, { op:"airbase", action:"rebase", wingId:wing(world).id, baseId }, config);
  assert.ifError(change.error);
  return change.world;
}
const raid = world => applyAirStrikeOp(world, { op:"airstrike", kind:"structure", marker:marker.id, unit:missionId(wing(world)) }, config);
function fly(world) {
  const { units, ranges } = basedRaidUnits(world, world.units, { chart, date, reach:900, missions:true });
  return resolveAirStrikes({ units, ranges, orders:world.airStrikeOrders, wars:world.wars,
    markers:world.markers, seed:"air", era:3, date }).strikes[0];
}

test("a moving deck carries the same counted wing, bounded by remaining serviceable capacity", () => {
  const start = scenario(), id = deckId(ship.id);
  assert.equal(wing(start).baseId, site.id);
  const world = move(start, id);
  assert.deepEqual(normalizeBasing(world.airCampaign.basing), world.airCampaign.basing);
  assert.equal(wing(world).baseId, id);
  assert.equal(wing(world).ready, 12);
  assert.equal(wing(world).aircraft, 24);
  assert.equal(plan(world).bases.find(b => b.id === site.id).used, 0);
  const moved = { ...world, units:[{ ...ship, lng:8, strength:50 }] };
  assert.deepEqual([wing(moved).lng, wing(moved).ready], [8,6]);
  assert.equal(wing({ ...world, units:[] }).ready, 0);
  assert.equal(wing({ ...world, units:[{...ship,ownerCode:"Host"}] }).ready, 0);
  assert.equal(plan(world, { naval:false }).wings[0].ready, 0);
  assert.equal(deckStations(moved,date,moved.units,new Set([ship.id]))[0].available,0);
});

test("commissioning needs home waters, time, resources, own hull and enabled naval mechanics", () => {
  const world = scenario(false);
  const buy = (w, options) => applyBasingOrder(w, { op:"airbase", action:"carrier", fleetId:ship.id }, { ...config, ...options });
  for (const options of [{ chart:null }, { naval:false }, { player:"Host" }]) assert.ok(buy(world, options).error);
  assert.ok(buy({ ...world, warResources:[{ country:player, value:2 }] }).error);
  const result = buy(world);
  assert.ifError(result.error);
  const saved = result.world;
  assert.equal(saved.warResources[0].value, 60);
  assert.ok(buy(saved).error);
  assert.equal(deckStations(saved,date)[0].available, 0);
  assert.equal(deckStations(saved,"2026-05-30")[0].available, 48);
});

test("hosting needs a live matching grant and shares runway capacity across both plans", () => {
  const start = scenario();
  assert.ok(!plan(start).bases.find(b => b.id === host.id));
  const world = move({ ...start, agreements:[agreement] }, host.id);
  assert.equal(wing(world).host, "Host");
  assert.equal(wing(world).ready, 8);
  assert.equal(plan(world,{player:"Host"}).bases.find(b => b.id === host.id).available,8);
  assert.equal(wing(world).defensiveOnly,true);
  assert.ok(raid(world).error);
  for (const changes of [{agreements:[]},{agreements:[{...agreement,id:"new"}]},
    {agreements:[{...agreement, endedDate:date}]}, {wars:[{...wars[0], sideB:["Host"]}]}])
    assert.equal(wing({...world,...changes}).ready,0);
  const hostile = { ...chart, controllerOf:() => "Far" };
  assert.equal(plan(world,{ chart:hostile }).wings[0].ready,0);
});

test("a national wing can fly without a ground front, with war and host authority rechecked at departure", () => {
  const world = move({ ...scenario(), agreements:[{ ...agreement, effects:{ defence:{air:true,strikes:true} } }] }, host.id);
  assert.equal(militarySites(world,player).length,1);
  assert.ok(raid({ ...world, wars:[] }).error);
  const result = raid(world);
  assert.ifError(result.error);
  const queued = result.world;
  const report = fly(queued);
  assert.deepEqual(report.from,[host.lng,host.lat]);
  assert.equal(fly({ ...queued,agreements:[agreement] }).outcome,"gone");
  assert.equal(fly({ ...queued,wars:[] }).outcome,"gone");
  assert.equal(fly({ ...queued,markers:[{...marker,family:"landmark",kind:"museum"}] }).outcome,"gone");
  assert.equal(fly({ ...queued,markers:[{...marker,ownerCode:player}] }).outcome,"gone");
});

async function offshore(world) {
  const map = syntheticMap({ layout:["AAA~~~~BBB","AAA~~~~BBB","AAA~~~~BBB","~~~~~~~~~~","~~~~~~~~~~"],
    legend:{A:player,B:"Far","~":null},west:0,north:52,step:1,key:"coast" });
  const baseOwners = new Map(map.regions.map(r => [r.id,map.controllerOf(r.id)]));
  return runTurnFronts({ createFrontRun, world:{ ...world, customRegions:true,
    regionOwnershipOverrides:Object.fromEntries(baseOwners), transports:[], battlefields:[] },
    events:[], frontOrders:[], warStages:[world.wars], map:{ key:"coast", cities:[], flat:false },
    baseOwners, regionIds:map.regions.map(r=>r.id), arenas:new Map(), loadRegions:async()=>map.regions,
    fromDate:date, toDate:"2026-03-02", mechanics:{air:true}, seed:"offshore" });
}

test("a sea-only war charges the national deck wing once and creates no ground unit", async () => {
  const world = move(scenario(),deckId(ship.id));
  const result = raid(world);
  assert.ifError(result.error);
  const turn = await offshore(result.world);
  assert.deepEqual(turn.airStrikes[0].from,[ship.lng,ship.lat]);
  const arm = turn.airCampaign.wings.filter(w=>w.owner===player);
  assert.equal(arm.length,1);
  assert.equal(arm[0].mission,"strike");
  assert.ok(arm[0].flown > 0 && arm[0].flown <= 12);
  assert.equal(arm[0].sorties,1);
  assert.ok(!turn.unitChanges.some(c=>c.unitId===result.order.unit));
  assert.ok(!turn.battlefields?.some(b=>b.status==="active"));
});

test("a counted map wing updates its unit once and the debrief matches the stock ledger", async () => {
  const plane = { type:"air", id:"plane", ownerCode:player, strength:100, lng:1, lat:50, name:"Wave" };
  const world = { ...scenario(), units:[ship,plane] };
  const ordered = raid(world);
  assert.ifError(ordered.error);
  const a = await offshore(ordered.world);
  const b = await offshore(structuredClone(ordered.world));
  assert.deepEqual(a.airCampaign, b.airCampaign);
  const wing = a.airCampaign.wings.find(w => w.id === plane.id);
  const stock = a.airCampaign.stocks.find(s => s.owner === player);
  assert.equal(wing.sorties,1);
  assert.equal(wing.flown,24);
  assert.ok(stock.lost > 0);
  assert.equal(wing.aircraft + stock.lost,24);
  assert.equal(a.airStrikes[0].down,stock.lost);
  const changes = a.unitChanges.filter(c=>c.unitId===plane.id);
  assert.equal(changes.length,1);
  assert.equal(changes[0].strength,Math.round(wing.strength));
});

test("a peaceful patrol from a carrier spends no war sorties", async () => {
  const world = move({ ...scenario(), wars:[] },deckId(ship.id));
  const result = await offshore({ ...world, airCampaign:{ ...world.airCampaign, patrols:[{owner:player}] } });
  const w = result.airCampaign.wings.find(w=>w.owner===player);
  assert.equal(w.mission,"patrol");
  assert.equal(w.flown,2);
  assert.equal(w.sorties,0);
  assert.equal(w.strength,100);
  assert.deepEqual(result.airStrikes,[]);
  const report = homeAirView({ ...world, airCampaign:result.airCampaign }, {
    player, date:result.airCampaign.asOf, chart:{...chart,holds:()=>false},
  });
  assert.equal(report.bases[0].assigned,2);
  assert.equal(report.bases[0].name,ship.name);
});
