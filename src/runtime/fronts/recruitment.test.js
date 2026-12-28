/*! erafield | Home recruitment and deployment. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { frontInput, syntheticMap } from "./syntheticMap.js";
import { raiseHomeDivision, runFronts } from "./engine.js";
import { readDivisionSuggestions } from "../../Game/AI/recruitNaming.js";
import { renameRecruit, recruitDraft, trainingOf, trainedForDuty, equipFormation, formationPlan, formationPower, serviceCosts, trainFormation } from "./recruitment.js";
import { withTurnResources } from "../warResources.js";
import { decodeTroops } from "./codec.js";
import { applyWarRoomOp } from "./warRoomOps.js";

const sheet = syntheticMap({ layout: Array(6).fill("AAAABBBB"), legend: { A: "Aland", B: "Borduria" },
  west: 20, north: 53, step: 1, stepLat: 0.5, cities: [{ name: "Port", lng: 23.6, lat: 51.4, population: 600_000 }], key: "division" });
const input = extra => frontInput(sheet, { days: 0, wars: [], players: ["Aland"], peopleOf: () => 1_000_000,
  mechanics: { marching: true }, landSeed: "home", ...extra });
const choice = { base: "armor", specialty: "breakthrough", support: "engineers" };
const raise = extra => raiseHomeDivision(input(extra), "Aland", choice);
test("controlled call-up, restore, separate declaration and single handover", () => {
  const { battlefields, manpower } = raise();
  const [home] = JSON.parse(JSON.stringify(battlefields));
  assert.equal(home.status, "standing");
  assert.equal(decodeTroops(home.troops[0])[0].kind, 1);
  assert.ok(manpower[0].drawn > 0);
  const sameDay = raise({ battlefields });
  assert.equal(decodeTroops(sameDay.battlefields[0].troops[0]).length, 2);
  assert.equal(sameDay.manpower[0].drawn, manpower[0].drawn);
  assert.throws(() => raise({ peopleOf: () => 1 }), /Too few/);
  const moved = applyWarRoomOp([home], { op: "route", battlefield: home.name, troops: [0], way: [[23.6, 51.4], [23.8, 51.4]] }, { player: "Aland" });
  assert.ok(!moved.error, moved.error);
  const peace = runFronts(input({ battlefields: [moved.record], days: 28 }));
  assert.equal(peace.starts.length, 0);
  const [ready] = peace.battlefields;
  ready.brief.carry.generals = [["Ozols"], []];
  const another = raise({ battlefields: [ready], fromDate: ready.asOf });
  assert.equal(another.battlefields[0].brief.carry.recruits[0].length, 2);
  const war = runFronts(input({ fromDate: ready.asOf, battlefields: [ready], wars: frontInput(sheet).wars, days: 1 }));
  const front = war.battlefields.find(b => b.status === "active");
  const carry = front.brief.carry;
  const slot = carry.recruits[0].findIndex(Boolean);
  assert.deepEqual(carry.recruits[0][slot], { ...choice, raised: home.asOf });
  assert.equal(carry.generals[0][carry.command[0][slot]], "Ozols");
  assert.equal(serviceCosts(war.battlefields).get("aland").monthly, 18);
  const later = runFronts(input({ fromDate: front.asOf, battlefields: war.battlefields, wars: frontInput(sheet).wars, days: 1 }));
  assert.equal(serviceCosts(later.battlefields).get("aland").monthly, 18);
});
test("equipment, recurring costs, training and shortages limit breakthrough armour", () => {
  const plan = formationPlan(choice);
  const kept = [{ country: "Borduria", value: 31 }];
  const resources = equipFormation(kept, "Aland", plan);
  assert.deepEqual(resources, [...kept, { country: "Aland", value: 61 }]);
  assert.throws(() => equipFormation(resources, "Borduria", plan));
  const costs = serviceCosts(raise().battlefields);
  const after = withTurnResources(resources, { costs, days: 30 });
  assert.equal(after.find(row => row.country === "Aland").value, 58);
  const troop = { recruit: { ...choice, raised: "2024-03-01" } };
  trainFormation(troop, "2024-03-01");
  assert.ok(1.6 * formationPower(troop, true) < 1);
  trainFormation(troop, "2024-03-29");
  assert.ok(1.6 * formationPower(troop, true) > 2);
  troop.supply = 0.4;
  assert.ok(1.6 * formationPower(troop, true) < 1);
});

const batch = { base: "infantry", specialty: "line", support: "none", count: 3, pending: 2, name: "Rīga", point: [22, 51.4] };
test("paid batches, pending plan, ownership and date-gated deployment survive save and restore", () => {
  const { battlefields } = raiseHomeDivision(input(), "Aland", batch);
  const [home] = JSON.parse(JSON.stringify(battlefields));
  const rows = home.brief.carry.recruits[0];
  assert.deepEqual(rows.map(row => row.name), ["1. Rīga", "2. Rīga", "3. Rīga"]);
  assert.deepEqual(home.brief.carry.recruitDraft, recruitDraft({...batch, count: 2, command: 0}));
  assert.equal(trainingOf(rows[0], home.asOf).days, 7);
  assert.equal(trainedForDuty({recruit:rows[0]}, home.asOf), false);
  assert.equal(trainedForDuty({recruit:rows[0]}, trainingOf(rows[0], home.asOf).ready), true);
  assert.equal(serviceCosts([home]).get("aland").monthly, 9);
  assert.equal(equipFormation([], "Aland", formationPlan(batch), 3)[0].value, 76);
  assert.throws(() => equipFormation([], "Aland", formationPlan(batch), 13), /Insufficient/);
  assert.throws(() => renameRecruit(home, "Borduria", 0, 0, "Rangers"), /Choose one/);
  const renamed = renameRecruit(home, "Aland", 0, 0, "  Latvian   Rifles  ");
  assert.equal(rows[0].name, "1. Rīga");
  assert.equal(renamed.brief.carry.recruits[0][0].name, "Latvian Rifles");
  const next = raiseHomeDivision(input({battlefields:[renamed]}), "Aland", home.brief.carry.recruitDraft);
  const [saved] = next.battlefields;
  assert.equal(saved.brief.carry.recruitDraft, undefined);
  assert.deepEqual(saved.brief.carry.recruits[0].map(row => row.name), ["Latvian Rifles", "2. Rīga", "3. Rīga", "4. Rīga", "5. Rīga"]);
  const moved = applyWarRoomOp([saved], { op:"route", battlefield:saved.name, troops:[0], way:[[22,51.4],[23.6,51.4]] }, {player:"Aland"});
  assert.ok(!moved.error, moved.error);
  const [waiting] = runFronts(input({ battlefields:[moved.record], days:5 })).battlefields;
  assert.deepEqual(decodeTroops(waiting.troops[0])[0],decodeTroops(saved.troops[0])[0]);
  assert.equal(trainingOf(waiting.brief.carry.recruits[0][0],waiting.asOf).days,2);
});
test("reject invalid training sites, bad counts, unaffordable manpower and unavailable armies before raising", () => {
  const attempt = (overrides, env = {}) => raiseHomeDivision(input(env),"Aland",{...batch,...overrides});
  assert.throws(() => attempt({point:[24.5,52]}), /own land/);
  assert.throws(() => attempt({point:[NaN,52]}), /own land/);
  assert.throws(() => attempt({count:0}), /between/);
  assert.throws(() => attempt({count:1.5}), /between/);
  assert.throws(() => attempt({command:1}), /army/);
  assert.throws(() => attempt({},{peopleOf:()=>100}), /Too few/);
});
test("division name suggestions require a bounded, unique, complete list", () => {
  const parse = names => readDivisionSuggestions(JSON.stringify({names}),2);
  assert.deepEqual(parse(["Vidzeme","Latgale"]),["Vidzeme","Latgale"]);
  assert.deepEqual(parse(["Vidzeme","vidzeme"]),[]);
  assert.deepEqual(parse(["Vidzeme"]),[]);
  assert.deepEqual(parse(["Vidzeme","https://example.test"]),[]);
  assert.deepEqual(readDivisionSuggestions("no reply",1),[]);
});

test("remaining suggested names persist in an unfunded draft with no manpower or equipment debit", () => {
  const names = ["Rangers","Forest Guard","Harbour Guard","Light Foot","Old Guard"];
  const [home] = raiseHomeDivision(input(),"Aland",{...batch,names}).battlefields;
  const [saved] = runFronts(input({battlefields:[home],days:2})).battlefields;
  assert.deepEqual(saved.brief.carry.recruitDraft.names,names.slice(3));
  assert.deepEqual(saved.brief.carry.recruits[0].map(row=>row.name),names.slice(0,3));
  assert.equal(serviceCosts([saved]).get("aland").monthly,9);
});

test("wartime recruitment counts other fronts without treating their rosters as live battles", () => {
  const wars = frontInput(sheet).wars;
  for (const [country, lng] of [["Aland", 23.6], ["Borduria", 24.5]]) {
    const wartime = opts => input({ players: [country], wars, peopleOf: () => 50_000_000, ...opts });
    const { battlefields } = runFronts(wartime({ days: 1 }));
    const front = battlefields.find(b => b.status === "active");
    assert.ok(front);
    const before = structuredClone(front);
    const draft = { ...choice, count: 2, point: [lng, 51.4] };
    const recruit = (wave, extra) => raiseHomeDivision(wartime({
      fromDate: front.asOf, battlefields: wave, ...extra,
    }), country, draft);
    const first = recruit(battlefields);
    assert.deepEqual(front, before);
    const home = first.battlefields.find(b => b.home && b.sides[0][0] === country);
    assert.equal(home.brief.carry.recruits[0].filter(Boolean).length, 2);
    assert.deepEqual(first.battlefields.find(b => b.name === front.name).troops, front.troops);
    const restored = JSON.parse(JSON.stringify(first.battlefields));
    const more = recruit(restored);
    assert.equal(more.battlefields.find(b => b.name === home.name).brief.carry.recruits[0].filter(Boolean).length, 4);
    assert.throws(() => recruit(restored, { peopleOf: () => 1 }), /Too few/);
    const after = runFronts(wartime({ fromDate: front.asOf, battlefields: restored, days: 28 }));
    const recruits = after.battlefields.flatMap(b => (b.brief.carry.recruits ?? []).flat()).filter(Boolean);
    assert.equal(recruits.length, 2);
    assert.ok(recruits.every(recruit => trainedForDuty({ recruit }, after.battlefields[0].asOf)));
  }
});
