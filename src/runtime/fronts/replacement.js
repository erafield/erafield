/*! erafield | Ground replacement requests and reserve entitlement. AGPL-3.0-or-later (see LICENSE). */
import { militaryFactor } from "../militaryModifiers.js";
import { hashKey } from "./codec.js";
import { EFFORT_FACTORS, POOL_PER_TROOP, SUPPLY_LEAST } from "./constants.js";
import { menOf, mendBudget } from "./manpower.js";

// Requests are not recruits. Only receipt by a living formation spends the
// side's reserve and the country's manpower. A day spent training is distinct
// from a day on the road. At full supply the first arrival is on day ten.
export const TRAINING_DAYS = 7;
export const TRAVEL_DAYS = 2;
const ARRIVAL = TRAINING_DAYS + TRAVEL_DAYS;
const MAX_BATCHES = TRAINING_DAYS + Math.ceil(TRAVEL_DAYS / SUPPLY_LEAST) + 1;
const EPS = 1e-8;
const key = name => name.trim().replace(/\s+/g, " ").toLowerCase();
const validFactor = value => Object.values(EFFORT_FACTORS).includes(value);
const empty = () => [{ delivered: 0, waiting: 0 }, { delivered: 0, waiting: 0 }];
const runs = new WeakMap();
const roster = record => hashKey([record.warId, record.name, record.asOf, JSON.stringify(record.sides), ...record.troops]);

// A day's side totals are counts of people. Waiting includes all outstanding
// requests including those held for want of reserves, manpower or access.
export const replacementsOf = battle => battle.replacementTotals ?? empty();

// The national high-water mark travels on every open front of its country.
// Merge by maximum so seeing another copy never funds a second mobilisation.
const remember = (run, name, base, peak) => {
  const funded = run.fundedEffort ??= new Map();
  const prior = funded.get(key(name));
  if (!prior || peak > prior.peak) funded.set(key(name), { base, peak });
};

export function changeEffort(battle, run, side, effort) {
  const current = EFFORT_FACTORS[battle.effort[side]];
  const next = EFFORT_FACTORS[effort];
  if (current === next || !next || !current) return;
  const counts = battle.sides[side].map(() => 0);
  for (const troop of battle.troops[side]) if (!troop.sender && troop.strength > 0) counts[troop.owner] += troop.counterWeight ?? 1;
  battle.sides[side].forEach((name, owner) => {
    if (!counts[owner]) return;
    const prior = run.fundedEffort?.get(key(name));
    const base = prior?.base ?? current;
    const peak = Math.max(current, prior?.peak ?? current);
    if (next > peak) {
      battle.pool[side] += (next - peak) / base * counts[owner] * POOL_PER_TROOP * battle.edge[side].reserves;
    }
    remember(run, name, base, Math.max(peak, next));
  });
  battle.effort[side] = effort;
}

// Load against the saved, uncompacted roster. dropTheDead retains the actual
// troop objects, so the requests cannot slide onto a different survivor.
export function beginReplacements(battle, run, record = null, troops = battle.troops) {
  runs.set(battle, run);
  // A truce changes neither demand nor progress, but yesterday's receipts
  // cannot appear a second time in today's report.
  battle.replacementTotals = !record && battle.status === "frozen"
    ? replacementsOf(battle).map(({ waiting }) => ({ delivered: 0, waiting })) : empty();
  battle.replacementRates = battle.sides.map(names => names.map(name => menOf(run, name)));
  const saved = record?.brief?.carry?.replacements;
  if (saved?.v !== 1 || record.asOf !== run.input.fromDate || saved.id !== roster(record)) return;
  const names = new Set(record.sides.flat());
  if (Array.isArray(saved.funded) && saved.funded.length <= names.size) {
    for (const row of saved.funded) {
      if (!Array.isArray(row) || row.length !== 3) continue;
      const [name, base, peak] = row;
      if (names.has(name) && validFactor(base) && validFactor(peak) && peak >= base) remember(run, name, base, peak);
    }
  }
  if (!battle.sustainedCombat) return;
  troops.forEach((list, side) => {
    const rows = saved.requests?.[side];
    if (!Array.isArray(rows) || rows.length > list.length) return;
    for (const row of rows) {
      if (!Array.isArray(row) || row.length !== 4) continue;
      const [index, ready, credit, batches] = row;
      const troop = Number.isInteger(index) && list[index];
      if (!troop || !(troop.strength > 0) || troop.replacements || !Number.isSafeInteger(ready) || ready < 0 ||
        !Number.isFinite(credit) || credit < 0 || credit >= 1 || !Array.isArray(batches) || batches.length > MAX_BATCHES) continue;
      let total = ready;
      if (!batches.every(pair => {
        if (!Array.isArray(pair) || pair.length !== 2 || !Number.isSafeInteger(pair[0]) || pair[0] <= 0 ||
          !Number.isFinite(pair[1]) || pair[1] < 0 || pair[1] >= ARRIVAL) return false;
        total += pair[0];
        return true;
      }) || total > (troop.personnel ?? battle.replacementRates[side][troop.owner])) continue;
      troop.replacements = { ready, credit, batches: batches.map(pair => pair.slice()) };
      battle.replacementTotals[side].waiting += total;
    }
  });
}

export function saveReplacements(battle, record, run) {
  if (record.status === "closed") return;
  const funded = [];
  for (const name of new Set(record.sides.flat())) {
    const paid = run.fundedEffort?.get(key(name));
    if (paid) funded.push([name, paid.base, paid.peak]);
  }
  const requests = battle.troops.map(list => list.flatMap((troop, index) => {
    const q = troop.replacements;
    return q && troop.strength > 0 ? [[index, q.ready, q.credit, q.batches.map(pair => pair.slice())]] : [];
  }));
  if (funded.length || requests.some(rows => rows.length)) return { v: 1, id: roster(record), funded, requests };
}

// Oldest demand first. Merge batches stopped at the same stage in a pocket
// so even an indefinitely isolated unit keeps a bounded number of entries.
function progress(q, needed, supply) {
  q.ready = Math.min(q.ready, needed);
  let left = needed - q.ready;
  const batches = [];
  for (const [requested, age] of q.batches) {
    if (!left) break;
    const n = Math.min(left, requested);
    left -= n;
    const next = age + (age < TRAINING_DAYS ? 1 : supply);
    if (next >= ARRIVAL - EPS) q.ready += n;
    else if (batches.at(-1)?.[1] === next) batches.at(-1)[0] += n;
    else batches.push([n, next]);
  }
  if (left) batches.push([left, 0]);
  q.batches = batches;
}

export function deliverReplacements(battle, side, troop, dailyCap) {
  troop.replaced = 0;
  // A volunteer detachment cannot consume its host's replacement pool.
  if (troop.sender) return;
  const run = runs.get(battle);
  if (run?.modifiersOf) {
    const bonus = run.modifiersOf(battle.sides[side][troop.owner]).reinforcement;
    if (bonus) dailyCap *= militaryFactor(bonus);
  }
  // Pools and national allowance use standard counter points. The restored
  // percentage and the training queue use this formation's own complement.
  const weight = troop.counterWeight ?? 1;
  // Standard scenarios retain daily reserve delivery. Only sustained
  // campaigns accrue requests for training and travel. Both record receipts.
  if (!battle.sustainedCombat) {
    if (troop.pocket || !(troop.strength > 0 && troop.strength < 100 && battle.pool[side] > 0)) return;
    const budget = battle.mendOf?.(side, troop.owner);
    const sent = Math.min(dailyCap, 100 - troop.strength, battle.pool[side] / weight, (budget?.left() ?? Infinity) / weight);
    if (!(sent > 0)) return;
    const cost = sent * weight;
    budget?.spend(cost);
    troop.strength += sent;
    battle.pool[side] = Math.max(0, battle.pool[side] - cost);
    const counts = battle.mendedBy[side];
    counts[troop.owner] = (counts[troop.owner] ?? 0) + cost;
    const rate = troop.personnel ?? battle.replacementRates?.[side]?.[troop.owner];
    if (rate) {
      troop.replaced = Math.round(sent * rate / 100);
      (battle.replacementTotals ??= empty())[side].delivered += troop.replaced;
    }
    return;
  }
  const name = battle.sides[side][troop.owner];
  const rate = battle.replacementRates?.[side]?.[troop.owner] ?? (run && menOf(run, name));
  const poolScale = rate / 100;
  const scale = (troop.personnel ?? rate) / 100;
  const needed = Math.floor((100 - troop.strength) * scale + EPS);
  if (!(troop.strength > 0 && needed > 0)) {
    delete troop.replacements;
    return;
  }
  const totals = (battle.replacementTotals ??= empty())[side];
  totals.waiting += needed;
  const q = troop.replacements ??= { ready: 0, credit: 0, batches: [] };
  const supply = troop.pocket || troop.supply === 0 ? 0 : Math.min(1, Math.max(SUPPLY_LEAST, troop.supply ?? 1));
  progress(q, needed, supply);
  if (!supply || !q.ready || !(battle.pool[side] > 0)) return;
  const budget = battle.mendOf?.(side, troop.owner) ?? (run && mendBudget(run, run.day + 1)(name));
  // Carry sub-person throughput (small formations and difficulty modifiers),
  // never unused whole days. Only spend the actual whole people delivered.
  const capacity = dailyCap * scale + q.credit;
  const whole = Math.floor(capacity + EPS);
  q.credit = Math.max(0, capacity - whole);
  const sent = Math.min(whole, q.ready, Math.floor(battle.pool[side] * poolScale + EPS),
    Math.floor((budget?.left() ?? Infinity) * poolScale + EPS));
  if (!(sent > 0)) return;
  const points = sent / poolScale;
  budget?.spend(points);
  battle.pool[side] = Math.max(0, battle.pool[side] - points);
  const counts = battle.mendedBy[side];
  counts[troop.owner] = (counts[troop.owner] ?? 0) + points;
  troop.strength = Math.min(100, troop.strength + sent / scale);
  troop.replaced = sent;
  q.ready -= sent;
  if (sent === needed) delete troop.replacements;
  totals.delivered += sent;
  totals.waiting -= sent;
}
