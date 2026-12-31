/*! erafield | Dated military effects and native front integration. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { addGameDays } from "./gameDates.js";
import {
  activeMilitaryModifiers, applyMilitaryRatingEffects, militaryCalendar, militaryEffects,
  normalizeMilitaryModifierChanges, normalizeMilitaryModifiers, withMilitaryModifier,
} from "./militaryModifiers.js";
import { normalizeWarSettings } from "./warSettings.js";
import { normalizeWarResources, withTurnResources } from "./warResources.js";
import { seedRosters } from "./nationalRoster.js";
import { rehearseDay, rehearsal, rehearsalBase, rehearsalPacket, runFronts } from "./fronts/engine.js";
import { battlefieldOn } from "./fronts/testKit.js";
import { syntheticMap, frontInput } from "./fronts/syntheticMap.js";
import { runNaval } from "./naval/engine.js";

const owner = "Aland", startDate = "2024-03-01";
const date = day => addGameDays(startDate, day);
const modifier = (effects, extra = {}) => ({ owner, id: "staff", name: "Staff college", effects, ...extra });
const settings = (...militaryModifiers) => ({ militaryModifierStartDate: startDate, warSettings: { militaryModifiers } });
const saved = value => JSON.parse(JSON.stringify(value));

test("war settings preserve only bounded definitions, once, and old scenarios have no modifier data", () => {
  const valid = modifier({ attack: 12, air: -8, source: 500, defence: -52, readiness: 2.5 });
  const raw = [null, {}, { ...valid, owner: "" }, { ...valid, durationDays: -1 }, { ...valid, id: "__proto__" }, valid, valid];
  const clean = normalizeMilitaryModifiers(raw);
  assert.equal(clean.length, 1);
  assert.deepEqual(clean[0].effects, { attack: 12, air: -8 });
  assert.deepEqual(normalizeWarSettings({ militaryModifiers: raw }).militaryModifiers, clean);
  assert.ok(!Object.hasOwn(normalizeWarSettings({}), "militaryModifiers"));
});

test("calendar combines signed effects once and respects caps, start date, exclusive expiry and explicit absence", () => {
  const world = settings(modifier({ land: -30, readiness: 10, attack: 45, supplyUse: -60 }, { durationDays: 3 }),
    modifier({ land: -30, attack: 45, supplyUse: -40 }, { id: "stock" }),
    modifier({ attack: -30 }, { id: "counter" }));
  const fx = militaryEffects(world, owner, date(2), date(2));
  assert.deepEqual(fx, { land: -30, readiness: 10, attack: 50, supplyUse: -75 });
  assert.deepEqual(militaryEffects(world, owner, date(3), date(2)), { land: -30, attack: 15, supplyUse: -40 });
  assert.deepEqual(militaryEffects(world, owner, date(-1)), {});
  assert.deepEqual(militaryEffects(world, "Borduria", date(1)), {});
  assert.deepEqual(applyMilitaryRatingEffects({ land: 0, readiness: 98 }, fx), { land: 0, readiness: 100 });
  assert.deepEqual(applyMilitaryRatingEffects({ land: 15 }, fx), { land: 1 });
  assert.deepEqual(applyMilitaryRatingEffects(null, fx), { land: 20 });
});

test("history is dated, immutable, instance-bound and idempotent after reload", () => {
  const base = settings(modifier({ defence: 20 }, { activation: "event" }));
  const request = { id: "staff", owner, date: date(2), ref: "launch", op: "activate" };
  const enabled = withMilitaryModifier(base, request);
  assert.notEqual(enabled, base);
  assert.equal(withMilitaryModifier(enabled, request), enabled);
  assert.equal(withMilitaryModifier(base, { ...request, owner: "Borduria" }), base);
  const instance = activeMilitaryModifiers(enabled, owner, date(3))[0].instance;
  const remove = { ...request, ref: "project", date: date(5), op: "remove", instance };
  const restored = saved(withMilitaryModifier(enabled, remove));
  assert.equal(withMilitaryModifier(restored, request), restored);
  assert.deepEqual(normalizeMilitaryModifierChanges(restored.militaryModifierChanges), restored.militaryModifierChanges);
  const again = withMilitaryModifier(restored, { ...request, date: date(7), ref: "again" });
  assert.equal(withMilitaryModifier(again, { ...remove, date: date(8), ref: "stale" }), again);
  assert.deepEqual([1, 2, 4, 5, 6, 7].map(i => militaryEffects(again, owner, date(i)).defence ?? 0), [0,20,20,0,0,20]);
  assert.ok(!base.militaryModifierChanges);
});

test("daily upkeep adjusts only existing service costs and uses campaign days across split turns", () => {
  const world = settings(modifier({ supplyUse: 50 }, { durationDays: 4 }));
  const run = (days, monthly = 30) => {
    let day = 0, kept = [{ country: owner, value: 60 }];
    for (const n of days) {
      day += n;
      kept = withTurnResources(kept, { days:n, toDate:date(day), upkeep:militaryCalendar(world),
        costs:new Map([["aland", { country:owner, monthly }]]), rateOf:()=>0 });
      assert.deepEqual(normalizeWarResources(kept), kept);
    }
    return kept;
  };
  assert.deepEqual(run([7]), [{ country:owner, value:51.5 }]);
  assert.deepEqual(run([7]), run([2, 1, 1, 3]));
  assert.deepEqual(run([17], 23), run(Array(17).fill(1), 23));
});

test("standing roster reads the opening bonus without writing back a boosted baseline", () => {
  const raw = { land:60, readiness:50, spending:60 };
  const w = { ...settings(modifier({ readiness: 25 })), rosterPending:true, polityOverrides:{Aland:{}} };
  const rules = { ...w.warSettings, mechanics:{military:true}, standingForces:{overrides:[{country:owner,count:8}]} };
  const next = seedRosters(w, startDate, { peopleOf:()=>10000000, militaryOf:()=>raw }, rules, ()=>10000);
  assert.equal(next.nationalRosters[0].ready, 6);
  assert.equal(raw.readiness, 50);
});

const legend = { A:owner, B:"Borduria" };
function campaign(steps, effects, durationDays = 13) {
  const sheet = syntheticMap({layout:["AABB","AABB"],legend});
  const world = settings(modifier(effects, { durationDays }));
  world.warSettings.sustainedCombat = true;
  world.warSettings.groundEquipment = [{ owner, stock:{armour:60}, templates:{ infantry:{armour:4} } }];
  let battle = battlefieldOn(sheet, {troops:[[{lng:20.5,lat:51.5,strength:80}],[{lng:23.5,lat:51.5}]],pool:[30,30]});
  let paid = 0, groundEquipment;
  for (const days of steps) {
    const input = frontInput(sheet, { ...world, fromDate:battle.asOf, days, battlefields:[battle],
      groundEquipment, militaryAid:[{ donor:"South", recipient:owner, date:startDate, war:"war-1", front:battle.name, kit:"vehicles" }],
      landSeed:"test33", peopleOf:()=>1000000, mechanics:{military:true}, menEach:10000 });
    const out = runFronts(input);
    battle = saved(out.battlefields[0]);
    groundEquipment = saved(out.groundEquipment);
    paid += out.manpower.find(row=>row.name === owner)?.drawn ?? 0;
  }
  return { paid, groundEquipment, pool:battle.pool, queue:battle.brief.carry.replacements };
}
test("a dated equipment delivery and replacement throughput survive split skips and JSON reload", () => {
  const effects = { deliveries:50, reinforcement:50 };
  const run = campaign([20], effects);
  assert.equal(run.groundEquipment.stocks[0].received, 18);
  assert.deepEqual(run, campaign([1,3,7,2,7], effects));
  const expired = campaign([20], effects, 4);
  assert.equal(expired.groundEquipment.stocks[0].received, 12);
  assert.equal(run.paid - expired.paid, 9);
});

test("native land combat uses rating, attack and defence modifiers independently", () => {
  const sheet = syntheticMap({ layout:["AAAABBBB","AAAABBBB","AAAABBBB","AAAABBBB"], legend, west:20, north:52, step:1, stepLat:.5, key:"military" });
  const held = (effects, durationDays, side = owner) => {
    let last;
    runFronts(frontInput(sheet, { ...settings(modifier(effects, { owner:side, durationDays })),
      mechanics:{military:true}, militaryOf:()=>null, staff:true, troops:1, days:20, strengthOf:()=>4,
      staffPolicy:(battle,s)=>({order:battle.sides[s][0] === owner ? "advance" : "hold",sector:"all"}),
      watch:seen=>{ last = seen.holders; } }));
    return last.filter(holder=>holder===0).length;
  };
  const neutral = held({});
  assert.ok(held({ quality:30, technology:25 }) > neutral);
  assert.ok(held({ attack:50 }) > neutral);
  assert.ok(held({ defence:50 }, 0, "Borduria") < neutral);
  assert.equal(held({ attack:50 }, 1), neutral);
});

test("naval combat reads the battle date even if the opening roster had a bonus", () => {
  const fleet = (id, ownerCode, lng, lat) => ({ id, name:id, type:"naval", ownerCode, strength:100, lng, lat, posture:"patrol" });
  const fight = durationDays => {
    const calendar = militaryCalendar(settings(modifier({ sea:30 }, { durationDays })));
    return runNaval({ fromDate:startDate, days:30, seed:"a seed", wars:[{id:"war-1",status:"active",sideA:[owner],sideB:["Borduria"]}],
      units:[fleet("u1",owner,2,56), fleet("u2","Borduria",6,55)], strengthOf:()=>13, militaryOf:()=>null,
      militaryAt:(name,day)=>applyMilitaryRatingEffects(null, calendar.effects(name, day)) });
  };
  const full = fight(0);
  assert.ok(full.battles.length);
  const day = full.battles[0].day;
  assert.ok(day > 1);
  assert.deepEqual(fight(day + 1).fleets, full.fleets);
  assert.notDeepEqual(fight(day).fleets, full.fleets);
});

test("air ratings and readiness in a local or worker staff forecast expire without touching the actual front", () => {
  const sheet = syntheticMap({ layout:["AAAABBBB","AAAABBBB","AAAABBBB"], legend, west:20, north:52, step:1, stepLat:.5 });
  const world = settings(modifier({ air:15, readiness:25, attack:20 }, { durationDays:2 }));
  world.warSettings.readinessMuster = true;
  let checked = false;
  function staffPolicy(battle, side, context, run) {
    if (run && !checked && battle.sides[side][0] === owner) {
      checked = true;
      assert.equal(run.militaryOf(owner).air,65);
      assert.equal(run.musterOf(owner).readinessDuration,175);
      const worker = rehearsalBase(structuredClone(rehearsalPacket(run, battle)));
      for (const trial of [rehearsal(run, battle), rehearsal(worker.run, worker.battle)]) {
        assert.equal(trial.run.militaryOf(owner).air,65);
        rehearseDay(trial, 1, { morning:false });
        rehearseDay(trial, 2);
        assert.equal(trial.run.militaryOf(owner).air,50);
        assert.equal(trial.run.musterOf(owner).readinessDuration,undefined);
        assert.equal(trial.run.modifiersOf(owner).attack,undefined);
        assert.equal(run.militaryOf(owner).air,65);
        assert.equal(run.modifiersOf(owner).attack,20);
      }
    }
    return { order:"hold",sector:"all" };
  }
  runFronts(frontInput(sheet, { ...world, staffPolicy, staff:true, days:4, mechanics:{military:true,muster:true},
    gameBegan:startDate, militaryOf:()=>({air:50,readiness:50}), musterOf:()=>({table:[1],head:0}) }));
  assert.ok(checked);
});
