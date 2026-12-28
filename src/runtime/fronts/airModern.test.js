/*! erafield - air inventory, regional scouting and interdiction. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { beginAirDay, skyOfWings, wearWings } from "./air.js";
import { campaignSnapshot, normalizeAirCampaign } from "./airCampaign.js";
import { applyAirPriority } from "./airPriority.js";
import { readMilitary } from "./military.js";
import { airObservedMovement, airPicture } from "../../Game/GameUI/warAirMission.js";
import { addGameDays } from "../gameDates.js";
import { runFronts } from "./engine.js";
import { syntheticMap, frontInput } from "./syntheticMap.js";

const owner = "Aland", enemy = "Borduria", date = "2024-03-02";
const own = row => row.owner === owner;
const sum = (rows, field) => rows.filter(own).reduce((n, w) => n + (w[field] ?? 0), 0);
const reload = value => normalizeAirCampaign(JSON.parse(JSON.stringify(value)));
const field = name => ({
  name, warId: "war", status: "active", sides: [[owner], [enemy]], orders: [], gone: [new Set(), new Set()],
  field: { cols: 40, rows: 40 }, place: { toLngLat: () => [22, 51] },
  troops: [0, 1].map(() => [{ owner: 0, strength: 100, x: 10, y: 10 }]),
});
const wing = id => ({ id, owner, arm: true, strength: 100, lng: 22, lat: 51 });
function fly({ airCampaign = {}, names = ["East"], day = 0, defence = 0, aid = 0, units = [],
  aircraft = 0, drones = 0, missiles = 0, airEffect = 1, airDefence = 0, era = 3 } = {}) {
  const warSettings = { capabilities: [
    { country: owner, aircraft, drones, missiles, airEffect }, { country: enemy, aircraft: 0, airDefence: defence },
  ] };
  const run = {
    input: { warSettings, airCampaign, units, airArms: true,
      airAidForDay: who => who === owner ? { aircraft: aid } : { airDefence } },
    mech: { air: true }, era, day: 1, dateOf: () => addGameDays(date, day),
    wars: new Map([["war", { status: "active", sides: [[owner], [enemy]] }]]),
    battles: names.map(field), militaryOf: () => readMilitary(null),
  };
  beginAirDay(run, 1);
  beginAirDay(run, 1);
  const effects = run.battles.map(b => {
    const sky = skyOfWings(run, b, 1);
    wearWings(run, b);
    return sky;
  });
  const result = campaignSnapshot(run);
  assert.deepEqual(reload(result), result);
  return { result, effects, stock: result.stocks?.find(own) };
}

test("two national wings plus one delivery share a finite inventory across reload, losses, a new base and a split", () => {
  const start = { wings: [wing("one"), wing("two")] };
  const config = { aircraft: 200, aid: 100, defence: 1 };
  const { result, stock } = fly({ ...config, airCampaign: start });
  assert.equal(result.wings.filter(own).length, 3);
  assert.equal(sum(result.wings, "flown"), 300);
  assert.ok(stock.lost > 0 && stock.aidLost > 0);
  assert.equal(sum(result.wings, "aircraft") + stock.lost + stock.aidLost, 300);
  assert.equal(sum(result.report, "aircraftLost"), stock.lost + stock.aidLost);
  const second = fly({ ...config, day: 1, names: ["West", "East"], airCampaign: reload(result),
    units: [{ ...wing("map"), type: "air", ownerCode: owner }] });
  assert.equal(second.result.wings.filter(own).length, 4);
  assert.equal(sum(second.result.wings, "aircraft") + second.stock.lost + second.stock.aidLost, 300);
  assert.equal(new Set(second.result.wings.filter(own).map(w => w.battlefield)).size, 2);
  assert.equal(second.stock.delivered, 100);
  assert.equal(second.result.wings.filter(w => w.delivery).length, 1);
});

test("historic strength loss never counts as aircraft lost. Dated support and full defence alter actual combat", () => {
  const airCampaign = { wings: [{ ...wing("one"), loss: 66.5, strength: 20 }],
    priorities: [{ owner, battlefield: "East", priority: "support" }] };
  const config = { airCampaign, aircraft: 50 };
  const enabled = fly(config), defended = fly({ ...config, airDefence: 1 });
  assert.equal(enabled.stock.lost, 0);
  assert.equal(sum(enabled.result.wings, "flown"), 10);
  assert.ok(enabled.effects[0].punch[0] > 1);
  assert.equal(defended.effects[0].punch[0], 1);
  assert.equal(fly({ ...config, airEffect: 0 }).effects[0], null);
  assert.equal(fly({ ...config, era: 1, missiles: 4, drones: 4 }).effects[0], null);
});

test("one national patrol and one salvo, partial defence, timely private evidence, repairs and exhaustion", () => {
  const config = { drones: 6, missiles: 4, defence: .5, names: ["West", "East"] };
  const { result, effects, stock } = fly(config);
  const [op] = result.operations;
  assert.equal(result.operations.length, 1);
  assert.equal(op.battlefield, "East");
  assert.equal(op.intercepted, 2);
  assert.equal(stock.launches, 4);
  assert.equal(effects[1].legs[1], 1 - op.disruption);
  assert.equal(effects[1].punch[0], 1 + op.recon);
  assert.equal(effects[0], null);
  const record = { ...field("East"), asOf: date };
  assert.ok(airObservedMovement(result, record, 0, owner, date));
  assert.equal(airObservedMovement(result, record, 0, enemy, date), false);
  assert.equal(airObservedMovement(result, record, 0, owner, addGameDays(date, 1)), false);
  assert.equal(airPicture({ campaign: result, record, country: enemy, side: 1 }).operation, undefined);
  const next = fly({ ...config, day: 1, airCampaign: reload(result) });
  assert.equal(next.stock.launches, 4);
  assert.ok(next.effects[1].legs[1] < 1 && next.stock.droneLosses > 0);
  const repaired = fly({ ...config, day: 3, airCampaign: reload(next.result) });
  assert.equal(repaired.effects[1].legs[1], 1);
  const denied = fly({ ...config, defence: 1 });
  assert.equal(denied.effects[1], null);
  assert.equal(denied.result.operations[0].intercepted, 4);
});

test("standing controls are independent, actor-bound and survive ordinary priority changes", () => {
  const world = { battlefields: [field("East")], wars: [{ id: "war", sideA: [owner], sideB: [enemy], status: "active" }] };
  const request = (w, values) => applyAirPriority(w, { op: "airpriority", battlefield: "East", priority: "auto",
    owner: enemy, ...values }, { player: owner, date });
  assert.ok(request(world, { drones: "on" }).error);
  const off = request(world, { drones: false }).world;
  const config = { drones: 5, missiles: 2 };
  const change = request(off, { priority: "support" }).world;
  const result = fly({ ...config, airCampaign: reload(change.airCampaign) }).result;
  assert.equal(result.operations[0].drones, 0);
  assert.equal(result.operations[0].missiles, 2);
  const swap = request(change, { drones: true, missiles: false }).world;
  const swapped = fly({ ...config, airCampaign: reload(swap.airCampaign) });
  assert.equal(swapped.stock.launches, 0);
  assert.equal(swapped.result.operations[0].drones, 5);
});

test("real front snapshots keep the same national stocks across a split turn", () => {
  const map = syntheticMap({ layout: Array(4).fill("AAAABBBB"), legend: { A: owner, B: enemy },
    west: 20, north: 52, step: 1, stepLat: .5, key: "modern-campaign" });
  const run = (days, extra = {}) => runFronts(frontInput(map, {
    days, airArms: true, airCampaign: {}, steering: { weather: "clear" }, landSeed: "air",
    warSettings: { capabilities: [{ preset: "drones" }] }, mechanics: { air: true, military: true }, ...extra,
  }));
  const full = run(5), first = run(2);
  const second = run(3, { fromDate: first.airCampaign.asOf, airCampaign: reload(first.airCampaign), battlefields: first.battlefields });
  assert.ok(full.airCampaign.stocks.every(s => s.launches === 8));
  assert.deepEqual(second.airCampaign.stocks, full.airCampaign.stocks);
  assert.deepEqual(second.airCampaign.operations, full.airCampaign.operations);
});

test("the turn bridge fields one air shipment only after preparation, alongside the configured air arm", async () => {
  const { runTurnFronts } = await import("../../Game/AI/frontTurn.js");
  const { createFrontRun } = await import("./engine.js");
  const map = syntheticMap({ layout: Array(4).fill("AAAABBBB"), legend: { A: owner, B: enemy },
    west: 20, north: 52, step: 1, stepLat: .5, key: "modern-turn" });
  const bases = new Map(map.regions.map(r => [r.id, map.controllerOf(r.id)]));
  const order = { donor: "Neutral", recipient: owner, kit: "aircraft", date, war: "war", front: "East" };
  const world = {
    wars: [{ id: "war", title: "Test", status: "active", sideA: [owner], sideB: [enemy] }],
    customRegions: true, regionOwnershipOverrides: Object.fromEntries(bases),
    polityOverrides: Object.fromEntries([owner, enemy].map(name => [name, { code: name, name }])),
    units: [], battlefields: [], militaryAid: [order, order], warSettings: { capabilities: [{ preset: "drones" }] },
  };
  const run = days => runTurnFronts({
    createFrontRun, world, warStages: [world.wars], fromDate: date, toDate: addGameDays(date, days),
    map: { key: "air", cities: [], flat: false }, baseOwners: bases, regionIds: [...bases.keys()],
    arenas: new Map(), loadRegions: async () => map.regions, staff: false, naval: false,
    mechanics: { air: true }, seed: "modern-air",
  });
  const before = (await run(6)).airCampaign;
  const after = (await run(7)).airCampaign;
  assert.equal(before.stocks.find(own).delivered, 0);
  assert.equal(after.stocks.find(own).delivered, 6);
  assert.equal(after.wings.filter(w => w.delivery).length, 1);
  assert.equal(sum(after.wings, "aircraft") + sum(after.stocks, "lost") + sum(after.stocks, "aidLost"), 102);
  assert.ok(after.stocks.find(own).launches > 0);
});

test("destroyed aircraft and depleted deliveries stay gone on duplicate claims", () => {
  const unit = { ...wing("map"), type: "air", ownerCode: owner };
  const config = { aircraft: 10, aid: 6, units: [unit] };
  const first = fly(config);
  const spent = reload(first.result);
  const delivery = spent.wings.find(w => w.delivery);
  delivery.strength = 0;
  delivery.aircraft = delivery.ready = 0;
  spent.stocks.find(own).aidLost = 6;
  const dead = fly({ ...config, airCampaign: spent, units: [{ ...unit, status: "defeated" }] });
  assert.equal(sum(dead.result.wings, "flown"), 0);
  assert.equal(dead.stock.lost, 10);
  const again = fly({ ...config, airCampaign: reload(dead.result), units: [{ ...unit, status: "defeated" }] });
  assert.equal(again.stock.lost, 10);
  assert.equal(again.stock.aidLost, 6);
  assert.equal(sum(again.result.wings, "aircraft"), 0);
  const fresh = fly({ ...config, aid: 12, airCampaign: reload(again.result) });
  assert.equal(sum(fresh.result.wings, "aircraft"), 6);
});
