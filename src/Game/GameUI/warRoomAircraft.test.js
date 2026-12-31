/*! Open Historia — the war room's Deploy Aircraft: where it is wired: tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/GameUI/warRoomAircraft.test.js
//
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { WAR_ROOM_TOOLS, closeWarRoom, getWarRoom, openWarRoom, setWarRoom, takeTool } from "../Map/warRoomStore.js";
import { PLAYER_REQUESTS } from "../../multiplayer/game/messages.js";
import { validate } from "../../multiplayer/protocol/validate.js";
import { PUBLIC_WORLD_KEYS, projectWorld } from "../../multiplayer/host/projection.js";
import { normalizeAirStrikes, resolveAirStrikes, withTroopHits } from "../../runtime/fronts/airStrike.js";
import { AIR_PRIORITIES } from "../../runtime/fronts/airCampaign.js";
import { airDebrief, airObservedMovement, airPicture } from "./warAirMission.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (relative) => fs.readFileSync(path.join(here, relative), "utf8").replace(/\r\n/g, "\n");
const rail = read("warRoomRail.jsx");
const panel = read("warRoom.jsx");
const plate = read("warRoomAircraft.jsx");
const tools = read("../Map/WarRoomTools.jsx");
const writes = read("../../runtime/warRoomWrites.js");
const host = read("../../multiplayer/host/gameHost.js");

test("Air operations opens without an existing wing and no longer arms a map tool", () => {
  const dock = read("warDock.jsx");
  assert.match(dock, /icon="air" active=\{air\} disabled=\{drafted\}/);
  assert.match(rail, /label="Aircraft" title="Air operations" on=\{aircraftOut\}/);
  assert.match(panel, /const atHome = !record \|\| record\.home;/);
  assert.match(panel, /railShown && !atHome && !draft && !fleetsOut && aircraft && aircraftOut && \(\s*<AircraftPlate/);
  assert.match(panel, /const homeAir = open && !reviewing && atHome && aircraft && !shared && world && activeGame\?\.id;/);
  assert.match(panel, /homeAir && aircraftOut && !draft && !fleetsOut && \(!isMobile \|\| foldedNow\) && \(\s*<HomeAircraftPlate/);
  assert.doesNotMatch(plate + tools + panel + dock + rail, /strikeRadius|strikeKind|data-oh-war-room-aim|takeTool\("aircraft"\)|op: "airstrike"|tool === "aircraft"/);
  assert.ok(!WAR_ROOM_TOOLS.includes("aircraft"));
  openWarRoom("North", 0);
  try {
    takeTool("aircraft");
    assert.equal(getWarRoom().tool, "pan");
    setWarRoom({ aircraft: true, airspace: { front: "North" } });
    setWarRoom({ reviewDay: 0 });
    assert.equal(getWarRoom().aircraft, false);
    assert.equal(getWarRoom().airspace, null);
  } finally { closeWarRoom(); }
});

test("standing priorities and saved cancellations use guarded commands for this game and actor", () => {
  assert.deepEqual([...plate.matchAll(/<option value="(\w+)"/g)].map((match) => match[1]), AIR_PRIORITIES);
  assert.match(plate, /value=\{priority\} disabled=\{locked \|\| !available\}/);
  assert.match(plate, /active && !shared && reach > 0/);
  assert.match(panel, /locked=\{locked \|\| issuingRoutes \|\| !localPlanning\}/);
  assert.match(panel, /orderWith\(sendAirPriorityOp, \{ op: "airpriority", battlefield: record.name, priority \}\)/);
  assert.match(panel, /orderWith\(sendAirStrikeOp, \{ op: "unairstrike", unit \}\)/);
  assert.match(panel, /await send\(op, \{[^}]+expectedActor: actorStamp\(game\), expectedGameId: activeGame\?\.id/);
  assert.match(panel, /normalizeAirStrikeOrders\(world\?\.airStrikeOrders\)\.filter\(mine\)/);
  assert.match(plate, /onCallOff\(order\.unit\)/);
});

test("one side's public power margin and day effects are distinct from a country's turn and assignments", () => {
  const record = {
    name: "Northern Front", sides: [["B"], ["A", "C"]],
    brief: { air: {
      holds: 1, superiority: 0.6, wings: [3, 5], sorties: [4, 5], losses: [10, 4.3],
      missions: ["intercept", "support"], effects: [{ intercept: 0.2 }, { support: 0.1, recon: 0.02 }],
    } },
  };
  const campaign = {
    priorities: [
      { owner: "C", battlefield: "Northern Front", priority: "intercept" },
      { owner: "A", battlefield: "South", priority: "defense" },
      { owner: "a", battlefield: "northern front", priority: "support" },
    ],
    wings: [
      { owner: "B", id: "private", battlefield: "Northern Front", mission: "intercept" },
      { owner: "C", id: "private-ally", battlefield: "Northern Front", mission: "support" },
      { owner: "A", id: "flight", battlefield: "Northern Front", mission: "recon", strength: 68, sorties: 42 },
      { owner: "A", id: "patrol", station: "port", mission: "naval", strength: 71 },
      { owner: "A", id: "standby", mission: "reserve", strength: 0, reason: "depleted" },
    ],
    report: [
      { owner: "A", battlefield: "Northern Front", mission: "support", sorties: 27, loss: 3.2 },
      { owner: "B", station: "private", mission: "defense", sorties: 9, loss: 1.1 },
    ],
  };
  const units = [
    { ownerCode: "A", type: "air", id: "flight", name: "Falcon" },
    { ownerCode: "B", type: "air", id: "flight", name: "private" },
  ];
  const picture = airPicture({ campaign, country: " A ", record, side: 1, units });
  assert.equal(picture.priority, "support");
  assert.deepEqual(picture.sides.map((s) => s.sorties), [5, 4]);
  assert.deepEqual(picture.sides.map((s) => s.loss), [4.3, 10]);
  assert.equal(picture.share, 80);
  assert.deepEqual(picture.effects, { support: 0.1, recon: 0.02 });
  assert.deepEqual(picture.local.map((w) => w.name), ["Falcon"]);
  assert.deepEqual(picture.away.map((w) => w.id), ["patrol", "standby"]);
  assert.equal(picture.away[1].reason, "depleted");
  assert.deepEqual(picture.report.map((r) => r.sorties), [27]);
  assert.ok(!JSON.stringify(picture).includes("private"));
  const opposing = airPicture({ campaign, country: "B", record, side: 0 });
  assert.equal(opposing.priority, "auto");
  assert.equal(opposing.share, 20);
  assert.deepEqual(opposing.sides[1].names, ["A", "C"]);
  record.brief.air.superiority = 0;
  assert.equal(airPicture({ campaign, country: "A", record, side: 1 }).share, 50);
});

test("saves without a daily report or campaign do not invent aircraft or results", () => {
  const picture = airPicture({ country: "A", record: { name: "Front" }, side: 0 });
  assert.equal(picture.priority, "auto");
  assert.equal(picture.share, null);
  assert.equal(picture.effects, null);
  assert.equal(picture.sides[0].sorties, null);
  assert.deepEqual(picture.local, []);
  assert.deepEqual(picture.away, []);
  assert.deepEqual(picture.report, []);
});

test("before the first daily report only known friendly aircraft can be inspected", () => {
  const clean = { ownerCode: "A", id: "flight", type: "air", lng: 1, lat: 2, strength: 95 };
  const picture = airPicture({
    country: "A", record: { name: "Front" }, side: 0,
    units: [clean, { ...clean, ownerCode: "B" }, { ...clean, type: "navy" }, { ...clean, status: "defeated" }],
  });
  assert.equal(picture.away.length, 1);
  assert.equal(picture.away[0].mission, "pending");
  assert.equal(picture.away[0].strength, 95);
  assert.equal(picture.away[0].targetLng, undefined);
});

test("a paid wing appears as training after the daily report without adding national aircraft",()=>{
  const date="2026-01-03", country="A", record={name:"East",asOf:date};
  const wing={type:"air",name:"New wing",id:"unit-9",ownerCode:country,lng:21,lat:56,strength:100,
    frontService:{kind:"wing",readyOn:"2026-01-10"}};
  const campaign={asOf:date,wings:[{owner:"A",id:"flying",aircraft:8,ready:5,battlefield:"East"}]};
  const result=airPicture({campaign,record,country,side:0,units:[wing,wing,{...wing,id:"secret",covert:true},{...wing,id:"foreign",ownerCode:"B"}]});
  assert.equal(result.local.length,1);
  assert.equal(result.away.length,1);
  assert.equal(result.away[0].trainingUntil,"2026-01-10");
  assert.equal(result.away[0].aircraft,undefined);
  assert.equal(airPicture({campaign,record,country,side:0,units:[wing],date:"2026-01-10"}).away[0].trainingUntil,null);
});

test("only successful own reconnaissance can reveal a current movement on this front", () => {
  const date = "2030-07-14";
  const wing = { owner: "A", battlefield: "North", mission: "recon", sorties: 2 };
  const air = { wings: [3, 0], sorties: [2, 0], effects: [{ recon: 0.02 }, {}] };
  const record = { name: "North", asOf: date, status: "active", brief: { air } };
  const campaign = { asOf: date, wings: [wing] };
  const seen = (c = campaign, r = record, day = date) => airObservedMovement(c, r, 0, "a", day);
  assert.equal(seen(), true);
  for (const patch of [{ owner: "Ally" }, { mission: "support" }, { battlefield: "East" }, { sorties: 0 }, { reason: "weather" }]) {
    assert.equal(seen({ ...campaign, wings: [{ ...wing, ...patch }] }), false);
  }
  assert.equal(seen({ ...campaign, asOf: "2030-07-13" }), false);
  assert.equal(seen(campaign, { ...record, asOf: "2030-07-13" }), false);
  assert.equal(seen(campaign, record, "2030-07-15"), false);
  assert.equal(seen(campaign, { ...record, status: "frozen" }), false);
  assert.equal(seen(campaign, { ...record, brief: { air: { ...air, effects: [{ recon: 0 }] } } }), false);
  assert.equal(seen(null), false, "a missing private roster is not evidence of a flight");
  assert.equal(seen(null, { brief: { air: { wings: [1, 0] } } }), true, "legacy report");
  assert.match(panel, /if \(intel.sources.length > 0\) return \{ ...plan, by: "agent" \};[\s\S]*?airObservedMovement/);
  assert.match(panel, /\{ at: plan.at, n: plan.n, by: "air" \}/);
});

test("an order that never flew has no sortie report, a turned-back wing has no ground effects", () => {
  const wing = { id: "bombers", type: "air", ownerCode: "Aland", lng: 21, lat: 51, airRole: "bomber", strength: 20 };
  const order = { id: "s1", unit: wing.id, owner: wing.ownerCode, country: "Borduria", kind: "structure", marker: "m", lng: 23, lat: 51 };
  const result = (units, target = order) => resolveAirStrikes({
    seed: "campaign|2|2024-03-01", wars: [{ sideA: ["Aland"], sideB: ["Borduria"] }],
    units, orders: [target], markers: [{ id: "m", ownerCode: "Borduria", lng: target.lng, lat: target.lat, status: "damaged" }],
  }).strikes[0];
  const gone = result([]);
  const far = result([wing], { ...order, lng: -100 });
  assert.equal(gone.outcome, "gone");
  assert.equal(far.outcome, "out of reach");
  for (const strike of [gone, far]) {
    assert.ok(strike.sorties > 0);
    assert.deepEqual(airDebrief(strike), { flew: false, reached: false, friendly: 0, other: 0 });
  }
  const guards = Array.from({ length: 3 }, (_, at) => ({
    ...wing, id: `guard-${at}`, ownerCode: "Borduria", lng: 23.5, airRole: "fighter", strength: 100,
  }));
  const denied = result([wing, ...guards]);
  assert.equal(denied.outcome, "turned back");
  assert.equal(denied.status, "damaged", "the previous status survives this attempt");
  assert.ok(denied.intercepted.length && denied.lost);
  assert.deepEqual(airDebrief(denied), { flew: true, reached: false, friendly: 0, other: 0 });
  assert.match(plate, /if \(!flew\) return null;/);
  assert.match(plate, /\{reached && <>\s*\{strike\.kind === "structure"/);
});

test("the report counts recorded friendly hits, including collateral hits, without inferring troops from target type", () => {
  const recorded = ["unopposed", "through", "partly"].map((outcome) => ({
    id: outcome, owner: "A", outcome, kind: "city", lng: 21, lat: 51,
  }));
  const notes = recorded.map(({ id }) => ({
    kind: "airstrike", ref: id, hits: [
      { country: "A", n: 1, own: true }, { country: "Ally", n: 3, own: true }, { country: "B", n: 2 },
    ],
  }));
  const strikes = normalizeAirStrikes(withTroopHits(recorded, notes));
  assert.equal(strikes.length, recorded.length);
  for (const strike of strikes) {
    assert.deepEqual(airDebrief(strike), { flew: true, reached: true, friendly: 4, other: 2 });
  }
  assert.match(plate, /<StrikeReport strike=\{strike\}/);
});

test("the seam: the host in a shared game, the write queue otherwise, never while a turn runs; the map read for a city", () => {
  assert.match(writes, /export const sendAirStrikeOp = async \(op, \{ turnRunning = \(\) => false, readChart = async \(\) => null, expectedActor, expectedGameId \} = \{\}\) => \{/);
  assert.match(writes, /const apply = \(world, given, context\) => applyAirStrikeOp\(world, given, \{ \.\.\.context, air: activeWars\(\)\.air \}\);/);
  assert.match(writes, /const city = sent\.op === "airstrike" && sent\.kind === "city";\s*await sendHeldToMap\(sent, \{ request: "airstrike", apply, needsChart: city, needsCities: city \}, \{ turnRunning, readChart \}\);/);
  const mapWrite = writes.slice(writes.indexOf("const sendHeldToMap ="), writes.indexOf("export const sendFortifyOp ="));
  assert.match(mapWrite, /if \(inSharedGame\(\)\) \{\s*const answer = await requestFromHost\(request, \{ op: sent \}\);[\s\S]*?return;\s*\}\s*if \(turnRunning\(\)\) throw new Error\(TURN_RUNNING_REFUSAL\);\s*const \[chart, cityMap\] = await Promise\.all\(\[/);
  assert.match(mapWrite, /needsChart \? Promise\.resolve\(\)\.then\(readChart\)[\s\S]*?needsCities \? readJson\(JSON_URLS\.citiesGeojson,[\s\S]*?\]\);[\s\S]*?if \(turnRunning\(\)\) throw new Error\(TURN_RUNNING_REFUSAL\);\s*const game = await readGameData\(\);[\s\S]*?await mutateWorldState\(\(world\) => \{/);
  const localWrite = writes.slice(writes.indexOf("export const sendWarRoomOp ="), writes.indexOf("const sendHeldToMap ="));
  assert.match(localWrite, /if \(turnRunning\(\)\) throw new Error\(TURN_RUNNING_REFUSAL\);[\s\S]*?await mutateWorldState\(async \(world\) => \{/);
  const strikeWrite = writes.slice(writes.indexOf("export const sendAirStrikeOp ="), writes.indexOf("const sendAirChange ="));
  assert.doesNotMatch(strikeWrite, /mutateWorldState|requestFromHost/, "strikes use the same guarded map write as fleets");
  assert.match(strikeWrite, /sent.op === "unairstrike"[\s\S]*?return sendAirChange\(sent, \{ turnRunning, expectedActor, expectedGameId \}, apply\)/);
  // The host: the seat's own country, its own map, and not in a scenario without
  // air units; in the host's one order, so a strike given while a round is
  // resolved waits behind it and is the next round's (host/worldQueue.js).
  assert.match(host, /airstrike: async \(connection, \{ op \}, seat, \{ store, hold \}\) => \{\s*const sent = cleanAirStrikeOp\(op\);/);
  assert.doesNotMatch(host, /const (?:AT_ONCE|THINKING) = new Set\(\[[^\]]*"airstrike"/, "applied in the queue, as every change to the world is");
  // (The queue's entry names the device it came from, so a player's waiting entries are bounded: host/seatBounds.js.)
  assert.match(host, /queue\.run\(message\.t, \(entry\) => apply\(entry\)(?:, \{ owner: connection\.device \})?\)/);
  assert.match(host, /applyAirStrikeOp\(world, sent, \{ player: seat\.country, date: clean\(game\?\.gameDate\), round: game\?\.round, chart, cities, air: activeWars\(\)\.air \}\)/);
});

test("a shared game carries a strike as a request of its own, held to its size; a strike waiting is its owner's to see", () => {
  const ask = (op) => validate(PLAYER_REQUESTS.airstrike, { t: "airstrike", id: "00000000000000a1", op });
  assert.equal(ask({ op: "airstrike", unit: "u1", kind: "city", to: [21, 57.5], target: "Riga", country: "Latvia" }).ok, true);
  assert.equal(ask({ op: "unairstrike", unit: "u1" }).ok, true);
  assert.equal(ask({ op: "airstrike", unit: "u1", to: [[[21]]] }).ok, false, "nothing nested past what an order has");
  assert.equal(validate(PLAYER_REQUESTS.airstrike, { t: "airstrike", id: "00000000000000a1", op: { op: "unairstrike", unit: "u1" }, extra: 1 }).ok, false, "and nothing beside it");
  assert.ok(PUBLIC_WORLD_KEYS.includes("airStrikes"), "what was struck is known to all");
  const world = {
    units: [],
    airStrikeOrders: [
      { id: "a", unit: "u1", owner: "Russia", kind: "city", lng: 24, lat: 56.9, target: "Riga", country: "Latvia" },
      { id: "b", unit: "u2", owner: "Latvia", kind: "city", lng: 30.3, lat: 59.9, target: "Saint Petersburg", country: "Russia" },
    ],
  };
  assert.deepEqual(projectWorld(world, "Latvia").airStrikeOrders.map((order) => order.id), ["b"], "where Russia's bombers are sent is Russia's to know");
});
