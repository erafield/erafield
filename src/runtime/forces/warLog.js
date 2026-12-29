/*! Open Historia — forces: what each war came to, turn by turn, for its after-action report © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "After-action report when a war ends: its turning points (breakthroughs,
// encirclements, walls breached) from the battle's log and replay" (the
// owner's list, 2026-10-16). On the old engine a battlefield kept what its war
// came to (fronts/chronicle.js), and the report was made from it once the
// battlefield closed (GameUI/afterActionData.js). On the forces engine there
// are no battlefields: each turn's run says what happened (run.js result: the
// towns taken, the regions handed over whole, the rings closed, the fortified
// lines lost, the fights and what they cost), and this keeps it, war by war,
// for the report to be made from when the war ends.
//
//   world.forcesWarLog   { [warId]: { title, sides: [[...], [...]], opened, closed, moments, strength, lost, regions } }
//     moments    [{ d, k, s, at, capital?, days? }]: the date, what happened (city: a town taken; region: a region
//                taken whole; ring: ground a ring closed round fell; breached: a fortified line lost; battle: a fight
//                of some days; sea: a battle at sea won), the side (0 or 1) it was done by, and where, by name (at
//                sea, as naval.js seaPlaceName tells it: "in the Baltic", "off Danzig"); `sunk`, the fleets of the
//                other side a battle at sea sent down
//     strength   [[date, formations of side 0, of side 1, % strength of side 0, of side 1]], a point a turn
//     lost       [men of side 0, men of side 1] lost in all
//     regions    [regions side 0 took whole, side 1 took whole]
//     closed     the date it ended, once a turn has seen it ended
//
// A moment is told by the names of things only. Pure, and runs in bare node.

import { diffGameDays } from "../gameDates.js";
import { cleanWarId, MAX_FORCES_WAR_LOG_WARS, MAX_WAR_SIDE_MEMBERS, warMembers } from "../warRecord.js";
import { nameKey, uniqueBattleWar, uniqueOpposingWar, warIsFought, warSideIndex as sideIn, warsAtDay } from "./parties.js";

const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value, most = 120) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const whole = (value) => (Number.isFinite(Number(value)) ? Math.max(0, Math.round(Number(value))) : 0);

export const WAR_LOG_WARS_MOST = MAX_FORCES_WAR_LOG_WARS;
export const WAR_LOG_MOMENTS_MOST = 160;
export const WAR_LOG_STRENGTH_MOST = 48;
const KINDS = new Set(["city", "region", "ring", "breached", "battle", "sea"]);
// A fight of fewer days than this, with little lost, is not kept as a moment of the war.
const BATTLE_DAYS_LEAST = 2;

// A log as the world keeps it, cut to its own fields and sizes.
export const normalizeForcesWarLog = (value) => {
  if (!isRecord(value)) return null;
  const out = {};
  const entries = Object.entries(value).filter(([id, entry]) => cleanWarId(id) && isRecord(entry)).slice(-WAR_LOG_WARS_MOST);
  for (const [id, entry] of entries) {
    const sides = [0, 1].map((side) => warMembers(entry.sides?.[side], MAX_WAR_SIDE_MEMBERS));
    if (sides[0].length === 0 || sides[1].length === 0) continue;
    Object.defineProperty(out, cleanWarId(id), { enumerable: true, configurable: true, writable: true, value: {
      title: clean(entry.title, 160),
      sides,
      opened: clean(entry.opened, 40),
      closed: clean(entry.closed, 40),
      moments: list(entry.moments)
        .filter((moment) => isRecord(moment) && KINDS.has(moment.k) && (moment.s === 0 || moment.s === 1) && clean(moment.at))
        .map((moment) => ({ d: clean(moment.d, 40), k: moment.k, s: moment.s, at: clean(moment.at), ...(moment.capital === true ? { capital: true } : {}), ...(whole(moment.days) > 0 ? { days: whole(moment.days) } : {}), ...(whole(moment.sunk) > 0 ? { sunk: whole(moment.sunk) } : {}) }))
        .slice(-WAR_LOG_MOMENTS_MOST),
      strength: list(entry.strength)
        .filter((point) => Array.isArray(point) && point.length >= 5)
        .map((point) => [clean(point[0], 40), whole(point[1]), whole(point[2]), whole(point[3]), whole(point[4])])
        .slice(-WAR_LOG_STRENGTH_MOST),
      lost: [whole(entry.lost?.[0]), whole(entry.lost?.[1])],
      ...(list(entry.lossesIncomplete).some(value => value === true) ? { lossesIncomplete: [entry.lossesIncomplete[0] === true, entry.lossesIncomplete[1] === true] } : {}),
      regions: [whole(entry.regions?.[0]), whole(entry.regions?.[1])],
    }});
  }
  return Object.keys(out).length > 0 ? out : null;
};

// A turn's run added to the log.
//   log      world.forcesWarLog as it stands
//   wars     the wars as the turn began (world.wars): those it attributes to; an ended one is marked closed
//   result   the turn's run (AI/forcesApply.js applyTurnForces: run.js result)
//   date     the date the turn lands on
export const logForcesWars = (log, { wars = [], result = null, date = "" } = {}) => {
  const all = list(wars).filter((war) => isRecord(war) && cleanWarId(war.id));
  const timeline = result?.warTimeline;
  // Only the final update on a given day can govern that day's fighting.
  const byDay = new Map(list(timeline?.moments).filter(m => Number.isInteger(m?.day) && Array.isArray(m.wars)).map(m => [m.day, m]));
  const stages = [...byDay.values()].sort((a,b) => a.day - b.day);
  const finalWars = stages.length ? stages.at(-1).wars : all;
  const live = finalWars.filter(warIsFought);
  const snapshots = [...(stages[0]?.day === 0 ? [] : [all]), ...stages.map(m => m.wars)];
  const dayOf = (entry, date = entry?.date) => Number.isInteger(entry?.day) ? entry.day : timeline ? diffGameDays(timeline.fromDate, date) : 0;
  const warsFor = (entry, date) => {
    const day = dayOf(entry, date);
    return Number.isInteger(day) && day >= 0 ? warsAtDay(all, stages, day) : [];
  };
  const warBetween = (entry, one, other) => uniqueOpposingWar(warsFor(entry), [one], [other]);
  const seenWars = new Map([...all, ...stages.flatMap(m => m.wars)].filter(war => cleanWarId(war?.id)).map(war => [cleanWarId(war.id), war]));
  const next = { ...(normalizeForcesWarLog(log) ?? {}) };
  const entryOf = (war) => {
    const id = cleanWarId(war.id);
    if (!Object.hasOwn(next, id)) Object.defineProperty(next, id, { enumerable: true, configurable: true, writable: true, value: { title: clean(war.title || war.name, 160), sides: [warMembers(war.sideA), warMembers(war.sideB)], opened: clean(war.startedDate, 40), closed: "", moments: [], strength: [], lost: [0, 0], regions: [0, 0] } });
    else next[id] = { ...next[id], moments: [...next[id].moments], strength: [...next[id].strength], lost: [...next[id].lost], regions: [...next[id].regions] };
    // Keep parties that took part at an earlier stage, even after they leave.
    next[id].sides = [0,1].map(side => {
      const current = side === 0 ? list(war.sideA) : list(war.sideB);
      const members = warMembers([...list(next[id].sides[side]), ...current], Infinity);
      // An over-full historical roster may shed old members, never the
      // currently participating canonical coalition.
      return members.length > MAX_WAR_SIDE_MEMBERS ? warMembers([...current, ...members]) : members;
    });
    return next[id];
  };
  // An ended war the log has: the day it ended.
  for (const war of seenWars.values()) {
    const id = cleanWarId(war.id);
    if (clean(war.status) === "ended" && Object.hasOwn(next, id) && !next[id].closed) next[id] = { ...next[id], closed: clean(war.endedDate || war.lastUpdatedDate || date, 40) };
  }
  if (!result) return normalizeForcesWarLog(next);
  const moment = (war, entry) => entryOf(war).moments.push(entry);

  for (const capture of list(result.captures)) {
    const war = warBetween(capture, capture.to, capture.from);
    if (war && clean(capture.town)) moment(war, { d: clean(capture.date), k: "city", s: sideIn(war, capture.to), at: clean(capture.town), ...(capture.capital ? { capital: true } : {}) });
  }
  for (const flip of list(result.flips)) {
    if (flip.kind !== "control" && flip.kind !== "groupTake") continue;
    const taker = flip.owner || flip.to;
    const war = warBetween(flip, taker, flip.land || flip.from);
    if (!war || !clean(flip.name)) continue;
    const side = sideIn(war, taker);
    moment(war, { d: clean(flip.date), k: "region", s: side, at: clean(flip.name) });
    entryOf(war).regions[side] += 1;
  }
  for (const said of list(result.log)) {
    if (said?.k === "pocket") {
      const war = warBetween(said, said.to, said.from);
      if (war && clean(said.name)) moment(war, { d: clean(said.date), k: "ring", s: sideIn(war, said.to), at: clean(said.name) });
    } else if (said?.k === "line-lost") {
      const war = warBetween(said, said.to, said.owner);
      if (war && clean(said.name)) moment(war, { d: clean(said.date), k: "breached", s: sideIn(war, said.to), at: clean(said.name) });
    }
  }
  for (const battle of list(result.battles)) {
    const sides = list(battle.sides);
    const attacker = sides.find((side) => side.attacked) ?? sides[0];
    const defender = sides.find((side) => side !== attacker);
    if (!attacker || !defender || !clean(battle.name)) continue;
    const participants = sides.map(side => side.owner);
    const firstDay = dayOf({ day: battle.fromDay }, battle.fromDate);
    const lastDay = Number.isInteger(battle.toDay) ? battle.toDay : firstDay + Math.max(0, whole(battle.days) - 1);
    const war = uniqueBattleWar(warsFor({ day: firstDay }, battle.fromDate), participants);
    // A region's battle may span changes in the war ledger. Never claim the
    // whole battle for a war unless every relevant stage agrees on its ID.
    if (war && stages.some(m => m.day > firstDay && m.day <= lastDay
      && (uniqueBattleWar(m.wars, participants)?.id !== war.id
        || sideIn(m.wars.find(w => w.id === war.id), attacker.owner) !== sideIn(war, attacker.owner)))) continue;
    if (!war || !(Number(battle.days) >= BATTLE_DAYS_LEAST)) continue;
    moment(war, { d: clean(battle.fromDate), k: "battle", s: sideIn(war, attacker.owner), at: clean(battle.name), days: whole(battle.days) });
  }
  // The battles at sea the run fought (naval.js fightAtSea: run.js result.seas.battles), each one won told as a moment of
  // the war it was fought in, by the side that won it; one neither side won is left to the map's marks.
  for (const battle of list(result.seas?.battles)) {
    if (!(battle?.winner === 0 || battle?.winner === 1) || !clean(battle.place)) continue;
    const winners = list(battle.sides?.[battle.winner]);
    const losers = list(battle.sides?.[1 - battle.winner]);
    const war = uniqueOpposingWar(warsFor(battle), winners, losers, battle.warId);
    const side = war ? sideIn(war, winners[0]) : -1;
    if (side < 0 || sideIn(war, losers[0]) !== 1 - side) continue;
    const sunk = list(battle.fleets?.[1 - battle.winner]).filter((fleet) => fleet?.sunk === true).length;
    moment(war, { d: clean(battle.date), k: "sea", s: side, at: clean(battle.place), ...(sunk > 0 ? { sunk } : {}) });
  }
  // The run reports country-wide losses, not a war allocation. A country's
  // total may be assigned only when its participation is unambiguous over
  // the entire run. Otherwise mark every affected side incomplete; never
  // multiply the same loss across independent wars or invent a split.
  for (const loss of list(result.losses)) {
    if (!(whole(loss.men) > 0)) continue;
    const candidates = new Map();
    let incomplete = false;
    for (const snapshot of snapshots) {
      const matches = list(snapshot).filter(war => warIsFought(war) && sideIn(war, loss.owner) >= 0);
      if (matches.length !== 1) incomplete = true;
      for (const war of matches) {
        const side = sideIn(war, loss.owner);
        const key = JSON.stringify([war.id, side]);
        candidates.set(key, { war, side });
      }
    }
    const owner = nameKey(loss.owner);
    if (list(result.incursions).some(entry => [entry?.by, entry?.on].map(nameKey).includes(owner))) incomplete = true;
    if (candidates.size !== 1) incomplete = true;
    for (const { war, side } of candidates.values()) {
      const entry = entryOf(war);
      if (incomplete) {
        entry.lossesIncomplete = [entry.lossesIncomplete?.[0] === true, entry.lossesIncomplete?.[1] === true];
        entry.lossesIncomplete[side] = true;
      } else entry.lost[side] += whole(loss.men);
    }
  }
  // How each side stands at the end of the turn, in every war that has anything in the log.
  const formations = list(result.forces?.formations);
  for (const war of live) {
    const id = cleanWarId(war.id);
    if (!Object.hasOwn(next, id) && !formations.some((formation) => sideIn(war, formation.owner) >= 0)) continue;
    const counts = [0, 0];
    const strength = [0, 0];
    for (const formation of formations) {
      const side = sideIn(war, formation.owner);
      if (side < 0) continue;
      counts[side] += 1;
      strength[side] += Number(formation.strength) || 0;
    }
    if (counts[0] + counts[1] === 0 && !Object.hasOwn(next, id)) continue;
    entryOf(war).strength.push([clean(date, 40), counts[0], counts[1], counts[0] > 0 ? Math.round(strength[0] / counts[0]) : 0, counts[1] > 0 ? Math.round(strength[1] / counts[1]) : 0]);
  }
  // A war both begun and ended in this turn may have gained its first log
  // entry above; close it only after collecting its actual dated moments.
  for (const war of seenWars.values()) {
    const id = cleanWarId(war.id);
    if (clean(war.status) === "ended" && Object.hasOwn(next, id) && !next[id].closed) next[id].closed = clean(war.endedDate || war.lastUpdatedDate || date, 40);
  }
  return normalizeForcesWarLog(next);
};

// The daily run is prepared before the final event/ledger application.
// Never publish a newly fabricated report identity from a provisional plan.
// Previously retained reports remain history; the accepted ledger owns dates.
export const reconcileForcesWarLog = (log, wars, previousLog = null) => {
  const accepted = new Map(list(wars).filter(war => cleanWarId(war?.id)).map(war => [cleanWarId(war.id), war]));
  const entries = Object.entries(normalizeForcesWarLog(log) ?? {}).flatMap(([id, entry]) => {
    const war = accepted.get(id);
    if (!war) return Object.hasOwn(previousLog ?? {}, id) ? [[id, entry]] : [];
    return [[id, { ...entry, opened: war.startedDate || entry.opened,
      closed: war.status === "ended" ? war.endedDate || war.lastUpdatedDate || entry.closed : "" }]];
  });
  return normalizeForcesWarLog(Object.fromEntries(entries));
};
