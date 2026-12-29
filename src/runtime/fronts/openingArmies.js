/*! erafield | Admit each scenario army once, before the first turn. AGPL-3.0-or-later (see LICENSE). */
import { MAX_COMMANDS } from "./constants.js";
import { followArmyPlans, planOnGround } from "./armyPlans.js";
import { terrain } from "./armyGeometry.js";

// A country's seat and a formation's index can change when a coalition is
// assembled. Always resolve the designer's IDs against the admitted troops.
export function assembleOpeningArmies(battle, armies) {
  if (!armies?.some(rows => rows.length)) return;
  battle.openingArmies = [[],[]];
  for (const side of [0,1]) {
    const named = new Map(battle.named.filter(entry => entry.s === side).map(entry => [entry.unitId, battle.troops[side][entry.i]]));
    for (const [command, army] of armies[side].entries()) {
      const members = army.ids.map(id=>named.get(id)).filter(Boolean);
      if (!members.length || members.some(t=>t.owner !== members[0].owner || t.command >= 0)) continue;
      for (const troop of members) troop.command = command;
      battle.generals[side][command] = army.general;
      battle.armies[side][command] = army.name;
      battle.openingArmies[side].push({command, by:battle.sides[side][members[0].owner], army});
    }
  }
}

// The original sector orders and all generated troops are present now.
// Keep the generated complement out of manually specified rosters. A
// generated swarm already has a command allocated by the engine.
export function orderOpeningArmies(run, battle) {
  if (!battle.openingArmies) return;
  for (const side of [0,1]) {
    const rows = battle.openingArmies[side];
    if (!rows.length) continue;
    const available = Array.from({length:MAX_COMMANDS},(_,i)=>i).filter(i =>
      !battle.swarms[side].has(i) && !battle.troops[side].some(t=>t.command===i));
    const issued = new Map();
    for (const troop of battle.troops[side]) {
      if (troop.command >= 0) continue;
      if (!issued.has(troop.owner) && available.length) issued.set(troop.owner,available.shift());
      if (issued.has(troop.owner)) troop.command = issued.get(troop.owner);
    }
    if (!rows.some(({army})=>army.line?.length || army.attack?.length)) continue;
    const area = terrain(battle,side);
    for (const {army,by,command} of rows) {
      let prior;
      if (army.line?.length) {
        const result = planOnGround(battle,area,by,{command,kind:army.kind ?? "front",way:army.line});
        if (!result.plan) continue;
        prior = result.plan;
      }
      if (army.attack?.length) {
        const result = planOnGround(battle,area,by,{command,kind:"offensive",way:army.attack},prior);
        if (result.plan) {
          prior = result.plan;
          if (army.execute) prior = planOnGround(battle,area,by,{command,kind:"execute"},prior).plan ?? prior;
        }
      }
      if (!prior) continue;
      battle.armyPlans ??= [[],[]];
      battle.armyPlans[side].push(prior);
    }
  }
  if (battle.armyPlans) followArmyPlans(run,battle,0);
}
