/*! Open Historia — battlefields and fronts: the men a country's troops are raised from © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "Military recruitment directly draws from and reduces the available
// population pool."
//
// A formation is so many men (MEN_PER_FORMATION_BY_ERA), and they come from
// somewhere: the part of a country's people that is fit to serve
// (MANPOWER_SHARE of its population). Every formation a country raises on a
// battlefield, every one a draft or reinforcements bring, and every man its
// reserves send to make good a loss is DRAWN from that pool and leaves its
// population. Those who come home again (a battlefield closing, a country
// leaving a war or withdrawing from a front) are given back. What is not given
// back is the men who did not come home, and so a war costs a country people.
//
// A country cannot raise what it does not have: what it may still raise is
// what is fit to serve less those already under arms. One whose population
// nobody knows (it has no sheet of statistics yet) is not held to anything and
// is charged nothing: there is no figure to charge.
//
// The engine keeps a ledger for the run (drawn, returned, in men) and reports
// it; the turn takes it off the countries' populations (Game/AI/frontApply.js
// withFrontManpower). Formations of the world's own that a battlefield took in
// (named ones) reserve capacity once, without a second population debit or refund.
//
// Only + - * / and whole-number steps: the same input gives the same ledger
// on every machine.

import { personnelOfFormation } from "./formationPersonnel.js";
import { isCanonicalGameDate } from "../gameDates.js";
import { POPULATION_FIGURE_MOST } from "../populationFigure.js";
import { HOLDER_SIDE_A, HOLDER_SIDE_B, MANPOWER_SHARE, MEN_PER_FORMATION_BY_ERA, PART_COUNTER_LEAST } from "./constants.js";

const fold = (value) => String(value ?? "").replace(/\s+/g, " ").trim().toLowerCase();

// How many men a formation at full strength is, in a run's era.
export const menPerFormation = (era) => MEN_PER_FORMATION_BY_ERA[Math.max(0, Math.min(MEN_PER_FORMATION_BY_ERA.length - 1, Number(era) || 0))];

// The men one of a country's counters stands for: its own figure where the
// run weighs countries' military figures (military.js) and it has one, else
// the run's (the scenario's, else its era's).
export const menOf = (run, name) => {
  const own = run.mech?.military ? run.militaryOf(name).menPerCounter : null;
  return own > 0 ? own : run.menEach;
};

// The share of a country's people who can fight: the scenario's, else
// MANPOWER_SHARE, or its own where it is more (a warrior people, a total war).
// Never less: a figure rated as the army a country keeps in peace (the United
// Kingdom 4, Ireland 1, in a reported save) is no measure of the men it can
// call up, and read as one it left a country "with no men" after a front or
// two, refusing a deployment's call-up and the story's own drafts alike ("it
// says I have no manpower, check and have plenty", a player, 2026-10-28).
export const shareOf = (run, name) => {
  const base = run.manpowerShare > 0 ? run.manpowerShare : MANPOWER_SHARE;
  const own = run.mech?.military ? run.militaryOf(name).manpowerShare : null;
  return own > 0 && own / 100 > base ? own / 100 : base;
};

// A country's people, where a run knows them: 0 where it does not.
export const peopleOf = (run, name) => {
  const people = Number(run.input?.peopleOf?.(name));
  return Number.isFinite(people) && people > 0 ? people : 0;
};

// Whether a run charges recruitment at all: not while a scenario's fronts are
// being built (the armies a game begins with are part of the population its
// author gave), and not when it is told not to.
export const levies = (run) => run.input?.manpower !== false && !run.input?.authored;

const entryOf = (run, name) => {
  const key = fold(name);
  if (!key) return null;
  if (!run.manpower.has(key)) run.manpower.set(key, { name: String(name).replace(/\s+/g, " ").trim(), drawn: 0, returned: 0 });
  return run.manpower.get(key);
};

// Men drawn from a country, and men given back to it.
export const draw = (run, name, men) => {
  if (!levies(run) || !(men > 0) || peopleOf(run, name) === 0) return;
  entryOf(run, name).drawn += men;
  // A later front may draft after another front has already mended today.
  run.mendLeft?.delete(fold(name));
};
export const giveBack = (run, name, men) => {
  if (!levies(run) || !(men > 0) || peopleOf(run, name) === 0) return;
  entryOf(run, name).returned += men;
  run.mendLeft?.delete(fold(name));
};

// The men a country has under arms on every battlefield of the run: the
// strength of its troops there, formations of the world's own left out.
export const servingOf = (run, name) => {
  const wanted = fold(name);
  let strength = 0;
  for (const battle of run.battles) {
    if (battle.status === "closed") continue;
    for (const side of [HOLDER_SIDE_A, HOLDER_SIDE_B]) {
      const owner = battle.sides[side].findIndex((member) => fold(member) === wanted);
      if (owner < 0) continue;
      battle.troops[side].forEach((troop, at) => {
        if (troop.owner !== owner || !(troop.strength > 0)) return;
        if (battle.named.some((entry) => entry.s === side && entry.i === at)) return;
        strength += troop.strength;
      });
    }
  }
  return (strength / 100) * menOf(run, name);
};

const mendedOf = (run, name) => {
  const wanted = fold(name);
  let strength = 0;
  for (const battle of run.battles) {
    if (!battle.mendedBy) continue;
    for (const side of [HOLDER_SIDE_A, HOLDER_SIDE_B]) {
      const owner = battle.sides[side].findIndex((member) => fold(member) === wanted);
      if (owner < 0) continue;
      const pts = Number(battle.mendedBy[side]?.[owner]);
      if (pts > 0) strength += pts;
    }
  }
  return (strength / 100) * menOf(run, name);
};

// A seeded campaign keeps its recruitment across advances. The ledger returned
// to the caller still contains this advance alone. Each country travels on one
// open front and can move to another when the first closes.
const campaignLedger = (run) => run.input?.landSeed && levies(run);

export const readRecruitment = (run, records) => {
  const prior = new Map();
  if (!campaignLedger(run) || !isCanonicalGameDate(run.input.fromDate)) return prior;
  for (const record of records) {
    if (record.status === "closed" || !record.field || record.asOf !== run.input.fromDate) continue;
    const saved = record.brief?.carry?.recruitment;
    if (!saved || saved.date !== record.asOf || saved.front !== record.name || saved.war !== record.warId) continue;
    const members = record.sides.flat();
    if (!Array.isArray(saved.rows) || saved.rows.length > members.length) continue;
    for (const row of saved.rows) {
      if (!row || !members.includes(row.name)) continue;
      const { name, net, population } = row;
      if (!Number.isSafeInteger(net) || !Number.isSafeInteger(population) || net < 1 || net > population || population > POPULATION_FIGURE_MOST) continue;
      const key = fold(name);
      const people = peopleOf(run, name);
      if (!people || prior.has(key)) continue;
      // A statistics sheet can already reflect the debit. An unchanged
      // scenario figure cannot. Credit only the eligible share of the
      // observed decline, never more than the previous net draw.
      const debited = Math.min(net, Math.max(0, population - people));
      prior.set(key, { net, population: people + debited, committed: net - shareOf(run, name) * debited });
    }
  }
  return prior;
};

export const keepRecruitment = (run, open, manpower) => {
  if (!campaignLedger(run)) return;
  const entries = new Map(manpower.map((entry) => [fold(entry.name), entry]));
  const saved = new Set();
  for (const record of open) {
    if (record.status === "closed" || !isCanonicalGameDate(record.asOf)) continue;
    const rows = [];
    for (const name of record.sides.flat()) {
      const key = fold(name);
      if (saved.has(key)) continue;
      const prior = run.priorRecruitment.get(key);
      const entry = entries.get(key);
      const net = (prior?.net ?? 0) + (entry?.drawn ?? 0) - (entry?.returned ?? 0);
      if (net <= 0) continue;
      const population = Math.round(prior?.population ?? peopleOf(run, name));
      if (net > population || population > POPULATION_FIGURE_MOST) continue;
      rows.push({ name, net, population });
      saved.add(key);
    }
    if (rows.length) record.brief.carry.recruitment = { date: record.asOf, front: record.name, war: record.warId, rows };
  }
};

// Men currently committed or already lost during this run: never less than the
// net men drawn plus reserves spent mending so far.
// A standing force is represented by one map ID, including while the front
// owns it. Its original complement already exists in the population. Never
// recruit or refund it a second time on admission, transfer, or disband.
const standingOf = (run, name) => {
  if (!run.standingMen) {
    const totals = new Map(), counted = new Set();
    for (const unit of Array.isArray(run.input?.units) ? run.input.units : []) {
      if (!unit?.id || counted.has(unit.id) || unit.status === "defeated" || unit.covert
          || !["infantry", "garrison", "armor", "artillery"].includes(unit.type)) continue;
      const owner = unit.ownerCode ?? unit.owner;
      const country = fold(owner);
      if (!country) continue;
      const personnel = personnelOfFormation(unit);
      if (!unit.frontService && !personnel) continue;
      const strength = unit.strength ?? 100;
      if (!Number.isFinite(strength) || strength <= 0) continue;
      counted.add(unit.id);
      // A paid division sent out of the home arena already belongs to its
      // country's dated recruitment ledger. Keep that debit exactly once.
      if (unit.frontService?.division && run.priorRecruitment?.has(country)) continue;
      const n = (personnel ?? menOf(run, owner)) * Math.min(100, strength) / 100;
      totals.set(country, (totals.get(country) ?? 0) + n);
    }
    for (const row of run.input?.nationalRosters ?? []) {
      const key = fold(row.country);
      totals.set(key, (totals.get(key) ?? 0) + (row.count - row.used) * row.personnel);
    }
    run.standingMen = totals;
  }
  return run.standingMen.get(fold(name)) ?? 0;
};

const committedOf = (run, name) => {
  const entry = run.manpower?.get(fold(name));
  const delta = entry ? entry.drawn - entry.returned : 0;
  const prior = run.priorRecruitment?.get(fold(name))?.committed ?? 0;
  // A carry can only constrain today's ordinary allowance. A genuine
  // return can release a previous draw, but never create extra recruits.
  return standingOf(run, name) + Math.max(servingOf(run, name), Math.max(0, prior + delta) + mendedOf(run, name));
};

export function remainingMen(run, name) {
  const people = levies(run) ? peopleOf(run, name) : 0;
  if (!people) return Infinity;
  return Math.max(0, Math.floor(shareOf(run, name) * people - committedOf(run, name)));
}

// How many formations a country can still raise: Infinity where nothing holds it.
export const formationsLeft = (run, name) => {
  if (!levies(run)) return Infinity;
  const people = peopleOf(run, name);
  if (people === 0) return Infinity;
  return Math.max(0, Math.floor((shareOf(run, name) * people - committedOf(run, name)) / menOf(run, name)));
};

// What is left of a country's men after its whole counters, as a part of one
// (0 to 1): weighing countries' own military figures, its last men are raised
// as a counter at that part of its strength, from PART_COUNTER_LEAST up, so a
// realm of a thousand at two thousand men a counter still has one, at half.
// 0 otherwise, and 0 where nothing holds a country to its men.
export const partLeft = (run, name) => {
  if (!run.mech?.military || !levies(run)) return 0;
  const people = peopleOf(run, name);
  if (people === 0) return 0;
  const men = shareOf(run, name) * people - committedOf(run, name);
  if (!(men > 0)) return 0;
  const counters = men / menOf(run, name);
  const part = counters - Math.floor(counters);
  return part >= PART_COUNTER_LEAST ? part : 0;
};

// The same for a side of a battle: what its members that are still there can raise between them.
export const sideFormationsLeft = (run, battle, side) => {
  let left = 0;
  battle.sides[side].forEach((member, at) => {
    if (!battle.gone[side].has(at)) left += formationsLeft(run, member);
  });
  return left;
};

// Weighing countries' own military figures, what a country's reserves may
// still send to make good its losses on a day, in strength points: the men it
// has not yet put under arms (Infinity where nothing holds it). Read once a
// day for the whole run and spent as it is sent (combat.js closeDay), so a
// realm of a thousand cannot mend its one counter past the men it has.
// (name) => { left(), spend(points) }.
export const mendBudget = (run, day) => {
  if (run.mendDay !== day) {
    run.mendDay = day;
    run.mendLeft = new Map();
  }
  return (name) => {
    const key = fold(name);
    const left = () => {
      if (!run.mendLeft.has(key)) {
        const people = levies(run) ? peopleOf(run, name) : 0;
        run.mendLeft.set(key, people === 0 ? Infinity : Math.max(0, ((shareOf(run, name) * people - committedOf(run, name)) / menOf(run, name)) * 100));
      }
      return run.mendLeft.get(key);
    };
    return { left, spend: (points) => run.mendLeft.set(key, left() - points) };
  };
};

// Troops that leave a battlefield alive go home: their men are given back.
//   indexes   the places of those troops in the side's list; all of the living where none is given
export const sendHome = (run, battle, side, indexes = null) => {
  if (!levies(run)) return;
  battle.troops[side].forEach((troop, at) => {
    if (!(troop.strength > 0) || (indexes && !indexes.includes(at))) return;
    if (battle.named.some((entry) => entry.s === side && entry.i === at)) return;
    giveBack(run, battle.sides[side][troop.owner], (troop.strength / 100) * menOf(run, battle.sides[side][troop.owner]));
  });
};

// The ledger as a run reports it: every country it charged or gave back to,
// with what its reserves sent to make good its losses counted in.
//   [{ name, drawn, returned }] in whole men
export const manpowerReport = (run, exact = false) => {
  const totals = new Map();
  const add = (name, field, men) => {
    const key = fold(name);
    if (!key || !(men > 0)) return;
    if (!totals.has(key)) totals.set(key, { name: String(name).replace(/\s+/g, " ").trim(), drawn: 0, returned: 0 });
    totals.get(key)[field] += men;
  };
  for (const entry of run.manpower.values()) {
    add(entry.name, "drawn", entry.drawn);
    add(entry.name, "returned", entry.returned);
  }
  if (levies(run)) {
    for (const battle of run.battles) {
      for (const side of [HOLDER_SIDE_A, HOLDER_SIDE_B]) {
        (battle.mendedBy?.[side] ?? []).forEach((points, owner) => {
          const member = battle.sides[side][owner];
          if (points > 0 && member && peopleOf(run, member) > 0) add(member, "drawn", (points / 100) * menOf(run, member));
        });
      }
    }
  }
  if (exact) return [...totals.values()];
  return [...totals.values()].map((entry) => ({ name: entry.name, drawn: Math.round(entry.drawn), returned: Math.round(entry.returned) })).filter((entry) => entry.drawn > 0 || entry.returned > 0);
};
