/*! Open Historia — fronts a scenario begins with © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A scenario can begin with its fronts in place: the Western Front in a game
// that opens in 1916, a fortified border in a cold war. Its author lists them
// (the Workshop's Fronts tab, GameUI/ScenarioFrontsPanel.jsx) and they are kept
// with the scenario's world as `scenarioFronts`:
//
//   { name, sides: [[names], [names], ...], war, troops: [n, ...], stance: [word, ...],
//     generals: [[names], [names]], forms?: [form, form], deployment?: [plan, plan], armies?: [[army], [army]] }
//
//   war       true: every pair of opposing sides is at war from the first day (a war
//             between them is written into the ledger if there is none);
//             false: a border the two have fortified, at peace
//   troops    how many formations each side begins with; 0 leaves it to the
//             game, which counts them by the sides' size and the line's length
//   deployment  null for proximity, or { mode: "placed" | "fill", ids: [unitId] } per side
//   stance    what each side's troops are told from the first day
//   generals  what each side's generals are called, in the order of their
//             commands (the northernmost or westernmost body first)
//   forms     how each side's troops stand there (swarms.js): "front" along
//             the line, "swarm" in swarms behind it, each under a general of its
//             own; "" (or none at all) as the scenario's wars are fought
//             (runtime/warSettings.js warfare)
//
// The line itself is not drawn by the author: it runs where the two sides'
// ground meets on the scenario's map, which is where the engine opens a
// battlefield anyway. When a game made from the scenario is first opened the
// engine builds the battlefields (AI/frontScenario.js), with no request to any
// model, and the list is then cleared from the game's world: it has been used.
//
// Pure, and runs in bare node.

import { frontLimitOf, MAX_FRONT_LIMIT } from "../warfareLimits.js";
import { readStartingArmies } from "../startingArmies.js";
import { nameGenerals } from "./command.js";
import { operationalFronts } from "./scenarioConflicts.js";
import { mintWarId } from "../warRecord.js";
import { DEPLOY_FORMS } from "./swarms.js";
import {
  BATTLEFIELD_NAME_MAX,
  GENERAL_NAME_MAX,
  HOLDER_SIDE_A,
  HOLDER_SIDE_B,
  MAX_COMMANDS,
  MAX_NAMED_TROOPS,
  MAX_SIDE_MEMBERS,
  MAX_TROOPS_PER_SIDE,
  SCENARIO_MARK,
} from "./constants.js";

// One authored war can require several independently simulated borders.
export const MAX_SCENARIO_FRONTS = MAX_FRONT_LIMIT;
export const MAX_SCENARIO_SIDES = 6;
export const scenarioFrontLimit = frontLimitOf;
export function scenarioFrontCost(front) {
  const count = front?.war === false ? 2 : Math.max(2,front?.sides?.length ?? 0);
  return count * (count - 1) / 2;
}
// What a side may be told from the first day. An attack is for a front where
// there is a war; a border at peace is held or dug in on.
export const SCENARIO_STANCES = Object.freeze(["hold", "dig in", "advance"]);
export const SCENARIO_FRONTS_EVENT = "scenario-fronts";

const clean = (value, most = 200) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most).trim();
const fold = (value) => clean(value).toLowerCase();
const list = (value) => (Array.isArray(value) ? value : []);
const SIDES = [HOLDER_SIDE_A, HOLDER_SIDE_B];

// An absent plan retains the legacy combination of generation and proximity.
// Unit ids are case sensitive. Reserve a map formation for at most one side.
const readDeployment = (raw, claimed, sides) => {
  let remaining = MAX_NAMED_TROOPS;
  return sides.map((_,side) => {
    const plan = raw?.[side];
    if (!["placed", "fill"].includes(plan?.mode)) return null;
    const ids = [];
    for (const id of list(plan.ids)) {
      if (!remaining || ids.length >= MAX_TROOPS_PER_SIDE) break;
      if (typeof id !== "string" || !id || clean(id, 120) !== id || claimed.has(id)) continue;
      claimed.add(id);
      ids.push(id);
      remaining--;
    }
    return { mode: plan.mode, ids };
  });
};

export const authoredDeployment = (fronts, sides, field = "deployment") => {
  const members = sides.map(side => side.map(fold));
  for (const front of list(fronts)) {
    if (!front.deployment) continue;
    for (const first of SIDES) {
      if (SIDES.every(side => front.sides[side].some(name => members[side ^ first].includes(fold(name))))) {
        return front[field] ? [front[field][first], front[field][1 - first]] : null;
      }
    }
  }
  return null;
};

const members = (value, taken) => {
  const names = [];
  for (const raw of list(value)) {
    const name = clean(raw, 120);
    if (!name || taken.has(fold(name)) || names.some((other) => fold(other) === fold(name))) continue;
    names.push(name);
    if (names.length >= MAX_SIDE_MEMBERS) break;
  }
  return names;
};

// One front, checked; null for one that names nobody on a side.
//   draft   true while it is being written: a front with a side still empty is
//           kept, so the author does not lose the row he is filling in
const normalizeFront = (raw, { draft = false } = {}) => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const war = raw.war !== false;
  const armistice = war && raw.armistice === true;
  const count = Math.max(2, list(raw.sides).length);
  if (count > MAX_SCENARIO_SIDES || (!war && count !== 2)) return null;
  const taken = new Set();
  const indices = Array.from({length:count}, (_,i) => i);
  const sides = indices.map(i => {
    const names = members(raw.sides?.[i], taken);
    for (const name of names) taken.add(fold(name));
    return war ? names : names.slice(0,1);
  });
  if (!draft && sides.some(side => !side.length)) return null;
  const stance = indices.map((side) => {
    const word = fold(raw.stance?.[side]);
    if (!SCENARIO_STANCES.includes(word)) return "hold";
    return (!war || armistice) && word === "advance" ? "hold" : word;
  });
  const forms = indices.map((side) => (DEPLOY_FORMS.includes(fold(raw.forms?.[side])) ? fold(raw.forms[side]) : ""));
  return {
    name: clean(raw.name, BATTLEFIELD_NAME_MAX),
    sides,
    war,
    ...(armistice && {armistice:true}),
    troops: indices.map((side) => Math.max(0, Math.min(MAX_TROOPS_PER_SIDE, Math.round(Number(raw.troops?.[side]) || 0)))),
    stance,
    generals: indices.map((side) => list(raw.generals?.[side]).slice(0, MAX_COMMANDS).map((name) => clean(name, GENERAL_NAME_MAX))),
    // (Kept only where a side is laid out otherwise than the scenario's wars are fought.)
    ...(forms.some(Boolean) ? { forms } : {}),
  };
};

export const normalizeScenarioFronts = (value, options) => {
  const fronts = [];
  const claimed = new Set();
  for (const raw of list(value)) {
    const front = normalizeFront(raw, options);
    if (front) {
      const deployment = readDeployment(raw.deployment, claimed, front.sides);
      if (deployment.some(Boolean)) front.deployment = deployment;
      const armies = readStartingArmies(raw.armies,front);
      if (armies) front.armies = armies;
      fronts.push(front);
    }
    if (fronts.length >= MAX_SCENARIO_FRONTS) break;
  }
  return fronts;
};

// An empty front, as the Workshop adds one.
export const blankScenarioFront = () => ({ name: "", sides: [[], []], war: true, troops: [0, 0], stance: ["hold", "hold"], generals: [[], []] });

// ---- at the first opening of a game ---------------------------------------------------

const opposed = (war, front) => {
  const a = list(war?.sideA).map(fold);
  const b = list(war?.sideB).map(fold);
  const left = front.sides[0].map(fold);
  const right = front.sides[1].map(fold);
  const across = (one, two) => left.some((name) => one.includes(name)) && right.some((name) => two.includes(name));
  return across(a, b) || across(b, a);
};

// The wars a scenario's fronts are fought in that the ledger does not hold
// yet, as ledger entries: one a front that is at war with no war under way
// between its sides. `wars` is the ledger as it stands, `date` the game's.
export const scenarioFrontWars = (fronts, wars, date) =>
  scenarioWarLedger(fronts,wars,date).slice(list(wars).length);

// Existing prehistory rows keep their IDs, dates and ceasefires. Each
// hostile pair can settle separately while retaining a common conflict.
export const scenarioWarLedger = (fronts, wars, date) => {
  const ledger = list(wars).slice();
  const used = new Set(ledger.map(w => w?.conflict?.id).filter(Boolean));
  const groups = new Map();
  // (An id no war of the ledger has held, ended ones included: runtime/warRecord.js.)
  const taken = new Set(list(wars).map((war) => clean(war?.id)).filter(Boolean));
  const opening = operationalFronts(fronts);
  const participants = new Map();
  for (const front of opening) {
    if (!front.conflict) continue;
    const key = front.conflict.id;
    if (!participants.has(key)) participants.set(key, new Set());
    for (const name of front.sides.flat()) participants.get(key).add(fold(name));
  }
  opening.forEach((front, index) => {
    if (!front.war) return;
    const at = ledger.findIndex(w => fold(w?.status) !== "ended" && opposed(w,front));
    let conflict;
    if (front.conflict) {
      const key = front.conflict.id;
      if (!groups.has(key)) {
        const prior = ledger.find(w => w.conflict && fold(w.status) !== "ended" && opposed(w,front));
        const id = prior?.conflict.id ?? mintWarId(key,used);
        groups.set(key,id);
        used.add(id);
      }
      conflict = {...front.conflict, id:groups.get(key)};
    }
    if (at >= 0) {
      const prior = ledger[at];
      if (front.armistice && prior.status !== "ceasefire") {
        ledger[at] = { ...prior, status:"ceasefire", lastUpdatedDate:clean(date,40) };
      }
      if (conflict && !prior.conflict) {
        const reverse = front.sides[0].some(a=>prior.sideB.some(b=>fold(a)===fold(b)));
        if (reverse) conflict.pair = conflict.pair.slice().reverse();
        // A prehistory coalition may include a faction the author has
        // since made independent. Keep the prior date, truce and unrelated
        // allies while letting the authored factions determine membership.
        const listed = participants.get(front.conflict.id);
        const members = (side,allies) => [...front.sides[side], ...allies.filter(name=>!listed.has(fold(name)))].slice(0,MAX_SIDE_MEMBERS);
        ledger[at] = {...ledger[at],conflict,
          sideA:members(reverse ? 1 : 0, prior.sideA),
          sideB:members(reverse ? 0 : 1, prior.sideB),
        };
      }
      return;
    }
    const id = mintWarId(conflict ? "war-" + conflict.id + "-" + conflict.pair.join("-") : `war-scenario-front-${index + 1}`, taken);
    taken.add(id);
    ledger.push({
      ...(conflict && {conflict}),
      id,
      title: front.name,
      status: front.armistice ? "ceasefire" : "active",
      sideA: front.sides[0].slice(),
      sideB: front.sides[1].slice(),
      startedDate: clean(date, 40),
      endedDate: "",
      lastUpdatedDate: clean(date, 40),
      cause: "",
      note: "",
      sourceEventIds: [],
      storylineIds: [],
      createdRound: 1,
      updatedRound: 1,
    });
  });
  return ledger;
};

// What each side of each front is told on the first day, as front orders
// resting on one event of that day (frontTurn.js planFrontMoments). An order
// names its border: between two at war that is every battlefield they share,
// and between two at peace it opens the fortified border.
export const scenarioFrontOrders = (fronts) => {
  const orders = [];
  operationalFronts(fronts).forEach((front, index) => {
    const border = `border: ${front.sides[0][0]} / ${front.sides[1][0]}`;
    for (const side of SIDES) {
      // Every side is told, one that holds as much as one that digs in or
      // attacks: what it is told is what its author made the front, and it
      // stands as that (SCENARIO_MARK) until an event changes it. A side left
      // with no order at all was the story's, and its own staff's, to send
      // forward the first day.
      orders.push({
        mark: SCENARIO_MARK,
        id: `scenario-front-${index}-${side}`,
        battlefield: border,
        side: front.sides[side][0],
        order: front.stance[side],
        sector: "all",
        objective: "",
        result: "",
        effort: "",
        eventIds: [SCENARIO_FRONTS_EVENT],
        eventIndexes: [],
      });
    }
  });
  return orders;
};

// How many troops each side of a battle begins with where a scenario says, as
// the engine asks while it raises them (battle.js raiseTroops): [a, b] in the
// battle's own order of sides, 0 for a side the scenario leaves to the game;
// null for a battle no front speaks of.
export const authoredTroops = (fronts, sides) => {
  const left = list(sides?.[0]).map(fold);
  const right = list(sides?.[1]).map(fold);
  for (const front of list(fronts)) {
    const a = front.sides[0].map(fold);
    const b = front.sides[1].map(fold);
    const same = (one, two) => one.some((name) => two.includes(name));
    if (same(a, left) && same(b, right)) return front.troops.slice();
    if (same(a, right) && same(b, left)) return [front.troops[1], front.troops[0]];
  }
  return null;
};

// How each side of a battle stands where a scenario says (swarms.js), as the
// engine asks while it raises its troops (battle.js raiseTroops): [a, b] in the
// battle's own order of sides, each "front", "swarm" or "" for a side the
// scenario leaves to how its wars are fought; null for a battle no front speaks of.
export const authoredForms = (fronts, sides) => {
  const left = list(sides?.[0]).map(fold);
  const right = list(sides?.[1]).map(fold);
  const formsOf = (front) => (Array.isArray(front.forms) ? front.forms : ["", ""]);
  for (const front of list(fronts)) {
    const a = front.sides[0].map(fold);
    const b = front.sides[1].map(fold);
    const same = (one, two) => one.some((name) => two.includes(name));
    if (same(a, left) && same(b, right)) return formsOf(front).slice();
    if (same(a, right) && same(b, left)) return [formsOf(front)[1], formsOf(front)[0]];
  }
  return null;
};

// What a battle between two sides is to be called where a scenario says: the
// name its author gave the front, as the engine asks when it opens one for a
// war (engine.js nameFor). "" for a battle no front speaks of, and for a
// border at peace, which keeps the name the engine knows it by.
export const authoredName = (fronts, sides) => {
  const left = list(sides?.[0]).map(fold);
  const right = list(sides?.[1]).map(fold);
  const same = (one, two) => one.some((name) => two.includes(name));
  for (const front of list(fronts)) {
    if (!front.war || !front.name) continue;
    const a = front.sides[0].map(fold);
    const b = front.sides[1].map(fold);
    if ((same(a, left) && same(b, right)) || (same(a, right) && same(b, left))) return front.name;
  }
  return "";
};

// The battlefields the engine opened with their generals named as their
// fronts' author named them.
export const withScenarioGenerals = (battlefields, fronts) => {
  const opening = operationalFronts(fronts);
  return list(battlefields).map(record=>nameOpeningGenerals(record,opening));
};

function nameOpeningGenerals(record,opening) {
  if (!record || !Array.isArray(record.sides) || record.status === "closed") return record;
  const left = record.sides[0].map(fold);
  const right = record.sides[1].map(fold);
  const same = (one, two) => one.some((name) => two.includes(name));
  let next = record;
  for (const front of opening) {
    const a = front.sides[0].map(fold);
    const b = front.sides[1].map(fold);
    const straight = same(a, left) && same(b, right);
    const turned = same(a, right) && same(b, left);
    if (!straight && !turned) continue;
    for (const side of SIDES) {
      const names = front.generals[straight ? side : 1 - side];
      if (names.some(Boolean)) next = nameGenerals(next, side, names);
    }
  }
  return next;
}
