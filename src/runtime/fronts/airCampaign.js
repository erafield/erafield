/*! erafield - the national air roster, daily assignments and sortie ledger. AGPL-3.0-or-later (see LICENSE). */
// The front engine owns the roster. A battlefield only borrows a wing for one
// day. In particular a frozen, renamed or newly split line cannot raise wings.
import { airCharts, assignAirfields, wingBasing } from "./campaignBases.js";
import { airBaseRule, normalizeBasing } from "./airBasesConfig.js";
import { assignSector, flightObjective, flightRadius } from "./airLocal.js";
import { airTally } from "./materiel.js";
import { allocateAircraft, count, flyAircraft, nationalInventory, readStocks, wingCounts } from "./airInventory.js";
import { assignPatrol, preparePatrols, readPatrols } from "./airPatrol.js";
import { planModern, readOperations } from "./airModern.js";
import { wingTrainingUntil } from "./airReadiness.js";
import { diffGameDays } from "../gameDates.js";
import { ORDINARY, unitFigures } from "../unitTypes.js";
import { MAX_FRONT_LIMIT } from "../warfareLimits.js";
import { AIR_ROLE_FIGHTER_SHARE, BATTLEFIELD_NAME_MAX, MAX_SIDE_MEMBERS, OPERATION_APPROACHES } from "./constants.js";
import { unwrapLng } from "./frame.js";
import { airWorth } from "./military.js";
import { isLive } from "./troops.js";
import { WEATHER, skyOver, weatherOn } from "./weather.js";
import { kmBetween, measureOptions } from "./worldGrid.js";

export const AIR_PRIORITIES = Object.freeze(["auto", "superiority", "support", "defense", "conserve"]);
const MISSIONS = ["support", "interdiction", "recon", "intercept", "strike", "naval", "defense"];
const REASONS = ["unbased", "maintenance", "crews", "empty", "weather", "range", "depleted", "reserve", "no-target", "grounded", "conserve"];
const WINGS_MAX = 4096;
const NATIONAL_MAX = 8;
const PLAN_MAX = MAX_FRONT_LIMIT * MAX_SIDE_MEMBERS * 2;
const list = (v) => Array.isArray(v) ? v : [];
const clean = (v, max = 120) => typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "";
const fold = (v) => clean(v).toLowerCase();
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const between = (v, max) => Number.isFinite(v) && Math.abs(v) <= max;
const located = (lng, lat) => between(lng, 180) && between(lat, 90);
const policyKey = (owner, battle) => JSON.stringify([fold(owner), fold(battle)]);
const figuresOf = (v) => ({
  battlefield: clean(v.battlefield, BATTLEFIELD_NAME_MAX), station: clean(v.station, 200),
  mission: MISSIONS.includes(v.mission) ? v.mission : "reserve",
  sorties: Number.isSafeInteger(v.sorties) && v.sorties > 0 ? v.sorties : 0,
  ...(v.aircraftLost != null ? { aircraftLost: count(v.aircraftLost) } : {}),
  loss: Number.isFinite(v.loss) && v.loss > 0 ? Math.min(WINGS_MAX * 100, v.loss) : 0,
});

// Keep zero-strength entries. They are the record that a wing was destroyed,
// including a last map unit which would otherwise unlock a fresh national arm.
export const normalizeAirCampaign = (raw) => {
  const wings = [], priorities = [], report = [];
  const ids = new Set(), plans = new Set(), arms = new Map();
  for (const w of list(raw?.wings)) {
    const id = clean(w?.id, 200), owner = clean(w?.owner);
    if (!id || !owner || ids.has(id) || !located(w.lng, w.lat) || !between(w.strength, 100) || w.strength < 0) continue;
    const delivery = w.arm === true && id === `delivered-air|${fold(owner)}`;
    if (w.arm === true && !delivery) {
      const count = arms.get(fold(owner)) ?? 0;
      if (count >= NATIONAL_MAX) continue;
      arms.set(fold(owner), count + 1);
    }
    ids.add(id);
    wings.push({
      id, owner, lng: w.lng, lat: w.lat, arm: w.arm === true, strength: w.strength,
      ...wingCounts(w), ...wingBasing(w), ...(delivery ? { delivery: true } : {}), ...figuresOf(w),
      ...(w.mission === "patrol" && !w.battlefield && clean(w.station).startsWith("patrol:") ? { mission: "patrol" } : {}),
      loss: between(w.loss, 100) && w.loss > 0 ? w.loss : 0,
      reason: REASONS.includes(w.reason) ? w.reason : "",
      ...(located(w.targetLng, w.targetLat) ? { targetLng: w.targetLng, targetLat: w.targetLat } : {}),
    });
    if (wings.length >= WINGS_MAX) break;
  }
  for (const p of list(raw?.priorities)) {
    const owner = clean(p?.owner), battlefield = clean(p?.battlefield, BATTLEFIELD_NAME_MAX);
    const key = policyKey(owner, battlefield);
    if (!owner || !battlefield || plans.has(key) || !AIR_PRIORITIES.includes(p.priority)) continue;
    plans.add(key);
    priorities.push({ owner, battlefield, priority: p.priority,
      ...(p.drones === false ? { drones: false } : {}), ...(p.missiles === false ? { missiles: false } : {}) });
    if (priorities.length >= PLAN_MAX) break;
  }
  for (const row of list(raw?.report)) {
    const owner = clean(row?.owner);
    if (!owner) continue;
    const item = figuresOf(row);
    if (item.mission === "reserve" || !item.sorties || Boolean(item.battlefield) === Boolean(item.station)) continue;
    report.push({ owner, ...item });
    if (report.length >= PLAN_MAX * MISSIONS.length) break;
  }
  const stocks = [...readStocks(raw?.stocks).values()];
  const patrols = [...readPatrols(raw?.patrols).values()];
  const operations = [...readOperations(raw?.operations).values()];
  const basing = normalizeBasing(raw?.basing);
  return { wings, priorities, report, ...(basing.orders.length || basing.fields.length || basing.carriers?.length ? { basing } : {}), ...(stocks.length ? { stocks } : {}),
    ...(patrols.length ? { patrols } : {}),
    ...(operations.length ? { operations } : {}), asOf: clean(raw?.asOf, 40) };
};

const startCampaign = (run) => {
  const saved = normalizeAirCampaign(run.input.airCampaign);
  run.airBasing = saved.basing;
  run.airStocks = readStocks(saved.stocks);
  run.airPatrols = readPatrols(saved.patrols);
  run.patrolUnavailable = new Set(list(run.input.units).filter(u => u?.committedTo || u?.posture === "withdrawing").map(u => u.id));
  run.airOps = readOperations(saved.operations);
  run.airPlans = new Map(saved.priorities.map((p) => [policyKey(p.owner, p.battlefield), p]));
  run.airReport = new Map();
  run.wings = new Map(saved.wings.map((w) => [w.id, { ...w, loss: 0, sorties: 0 }]));
  run.airMapOwners = new Set();
  const present = new Set();
  const destroyed = new Set(list(run.input.airDestroyed).map((u) => u?.id));
  for (const unit of [...list(run.input.units), ...list(run.input.airDestroyed)]) {
    if (fold(unit?.type) !== "air") continue;
    const owner = clean(unit.ownerCode ?? unit.owner), id = clean(unit.id, 200);
    if (owner) run.airMapOwners.add(fold(owner));
    if (!owner || !id || present.has(id) || !located(unit.lng, unit.lat) || !between(unit.strength, 100) || unit.strength < 0) continue;
    const prior = run.wings.get(id);
    if (!prior && run.wings.size >= WINGS_MAX) continue;
    present.add(id);
    // The map displays integer strength. Recover the exact fractional value
    // when it still agrees, but accept intervening damage or reinforcement.
    const strength = prior && !prior.arm && fold(prior.owner) === fold(owner) && Math.round(prior.strength) === unit.strength
      ? prior.strength : Math.max(0, unit.strength);
    const type = unitFigures(run.input.unitTypes, unit);
    const role = fold(unit.airRole);
    run.wings.set(id, {
      ...(prior && fold(prior.owner) === fold(owner) ? { ...wingCounts(prior), ...wingBasing(prior) } : {}),
      id, owner, lng: unit.lng, lat: unit.lat, arm: false, sorties: 0, loss: 0,
      strength: fold(unit.status) === "defeated" || destroyed.has(id) ? 0 : strength,
      pending: fold(unit.status) === "pending",
      ...(unit.commissionedOn || unit.frontService?.readyOn ? { commissioning: unit } : {}),
      fighters: Object.hasOwn(AIR_ROLE_FIGHTER_SHARE, role) ? AIR_ROLE_FIGHTER_SHARE[role] : AIR_ROLE_FIGHTER_SHARE.mixed,
      ...(type !== ORDINARY ? { own: true, attack: type.attack, toughness: type.toughness } : {}),
    });
  }
  for (const wing of run.wings.values()) {
    if (!wing.arm && !present.has(wing.id)) wing.strength = 0;
    if (!wing.arm) run.airMapOwners.add(fold(wing.owner));
  }
  // A counted wing destroyed outside the daily sortie pass loses its
  // aircraft once. A relocated or withdrawn wing returns them to the pool.
  for (const wing of run.wings.values()) {
    if (!wing.arm && !wing.strength && wing.aircraft && present.has(wing.id)) {
      const stock = run.airStocks.get(fold(wing.owner));
      if (stock) stock.lost += wing.aircraft;
      wing.aircraft = wing.ready = 0;
    }
  }
};

export const campaignSnapshot = (run) => run.airReport ? normalizeAirCampaign({
  asOf: run.dateOf(run.day), basing: run.airBasing, wings: [...run.wings.values()],
  stocks: [...run.airStocks.values()], operations: [...run.airOps.values()],
  priorities: [...run.airPlans.values()], patrols: [...run.airPatrols.values()],
  report: [...run.airReport.keys()].sort().map((key) => run.airReport.get(key)),
}) : normalizeAirCampaign(run.input.airCampaign);

export const recordSortie = (run, wing, wear, resolved = false) => {
  const began = wing.strength;
  wing.strength = Math.max(0, began - wear * (wing.stock ? run.airRules?.get(fold(wing.owner))?.airWear ?? 1 : 1) / (resolved ? 1 : wing.toughness ?? 1));
  if (wing.strength < 1) wing.strength = 0;
  const loss = began - wing.strength;
  const ready = wing.ready;
  const lost = flyAircraft(wing, loss);
  if (wing.stock && wing.baseId) wing.ready = Math.min(ready, wing.ready);
  wing.changed = true;
  wing.loss += loss;
  wing.sorties += 1;
  const { owner, battlefield, station, mission } = wing;
  const key = JSON.stringify([owner, battlefield, station, mission]);
  const row = run.airReport.get(key) ?? { owner, battlefield, station, mission, loss: 0, sorties: 0 };
  if (wing.stock) row.aircraftLost = (row.aircraftLost ?? 0) + lost;
  row.loss += loss;
  row.sorties += 1;
  run.airReport.set(key, row);
  return loss;
};

// Resolve each front's weather once, before allocating the first wing. That
// lets a wing divert to a clear second front regardless of battle array order.
const objectives = (run, day, stations) => {
  const countries = new Map();
  const get = (owner) => {
    const key = fold(owner);
    if (!countries.has(key)) countries.set(key, { owner, fronts: [], stations: [], wings: [], allowed: new Set([key]) });
    return countries.get(key);
  };
  const active = new Set();
  for (const war of run.wars.values()) if (war.status === "active") {
    for (const side of war.sides) for (const owner of side) active.add(fold(owner));
  }
  for (const battle of run.battles) {
    battle.wings = null;
    battle.airDefense = [0, 0];
    battle.airScreens = [[], []];
    battle.screen = [0, 0];
    battle.modern = [0, 1].map(() => ({ recon: 0, disruption: 0 }));
    if (battle.status !== "active" || battle.closing) continue;
    const sky = run.mech.weather ? skyOver(run, battle, day) : null;
    battle.airWeatherDay = day;
    const live = battle.troops.map((rows) => rows.filter(isLive));
    if (live.some((rows) => !rows.length)) continue;
    const orders = battle.orders.filter((o) => OPERATION_APPROACHES.includes(o.order) || o.order === "assault");
    // Only the fatigue/supply pass tracks a formation's previous movement.
    // Older motion saves serialize an unset flag as false.
    const moved = run.mech.fatigue || run.mech.supply ? live.map((rows) => rows.filter((t) => t.still === false).length) : [0, 0];
    const [x, lat] = battle.place.toLngLat(battle.field.cols / 2, battle.field.rows / 2);
    const lng = unwrapLng(x);
    if (!located(lng, lat)) continue;
    for (const side of [0, 1]) battle.sides[side].forEach((owner, at) => {
      if (battle.gone[side].has(at) || battle.away?.[side]) return;
      const troops = live[side].filter((t) => t.owner === at);
      if (!troops.length) return;
      const policy = run.airPlans.get(policyKey(owner, battle.name));
      const priority = policy?.priority ?? "auto";
      const pressured = orders.some((o) => o.s !== side) || moved[1 - side] > live[1 - side].length / 2;
      const score = (troops.length + Math.min(live[1 - side].length, troops.length * 2) + moved[side])
        * (orders.length ? 1.5 : 1) * (pressured ? 1.25 : 1) * (priority === "auto" ? 1 : priority === "conserve" ? 0.6 : 1.5);
      for (const members of battle.sides) for (const member of members) get(owner).allowed.add(fold(member));
      get(owner).fronts.push({
        battle, side, at, troops, score, policy, priority, pressured, lng, lat, count: 0,
        weather: sky?.effects.air ?? 1, mission: battle.airMission?.[side],
      });
    });
  }
  // A deck or a booked raid can be the only theatre. Do not require a land
  // battle or a capital city before accounting for these aircraft.
  for (const deck of run.airDecks ?? []) if (active.has(fold(deck.owner))) get(deck.owner);
  if (day === 1) for (const debit of list(run.input.airArmDebits)) get(debit.owner).departure = debit;
  for (const order of list(run.airBasing?.orders)) {
    if (active.has(fold(order.owner))) get(order.owner).requested = true;
  }
  for (const station of list(stations)) {
    const owner = clean(station?.owner), id = clean(station?.id, 200);
    if (!id || !active.has(fold(owner)) || !["naval", "defense"].includes(station.type) || !located(station.lng, station.lat)) continue;
    const forced = run.steer?.weather;
    const state = run.mech.weather ? (Object.hasOwn(WEATHER, forced) ? forced : weatherOn({
      seed: run.input.climateSeed ?? run.seed, date: run.dateOf(day), place: id, lat: station.lat,
    }).state) : "clear";
    get(owner).stations.push({ ...station, id, weather: WEATHER[state].air });
  }
  if (run.airPatrols.size || run.input.airHomes?.length) preparePatrols(run, get);
  for (const wing of run.wings.values()) {
    if (wing.commissioning) wing.pending = fold(wing.commissioning.status) === "pending" || !!wingTrainingUntil(wing.commissioning, run.dateOf(day));
    get(wing.owner).wings.push(wing);
  }
  for (const war of run.wars.values()) if (war.status === "active") {
    const members = war.sides.flat().map(fold);
    for (const key of members) if (countries.has(key)) {
      const nation = countries.get(key);
      nation.fighting = true;
      for (const ally of members) nation.allowed.add(ally);
    }
  }
  return [...countries.values()].sort((a, b) => compare(fold(a.owner), fold(b.owner)));
};

// The national figure sizes the arm once, independently of the number of
// fronts. A legacy campaign imports its worn slots once, including zeroes.
const raiseArm = (run, nation) => {
  const { owner, fronts, stations, wings } = nation;
  const stats = run.militaryOf(owner);
  const { rule, stock } = nation;
  // A requested map placement must not withhold the existing counted pool.
  // Uncounted legacy arms retain their original migration and loss rules.
  const pendingOnly = rule.aircraft != null && wings.some(w => w.pending) && wings.every(w => w.pending || w.delivery);
  const raise = (pendingOnly || (!wings.some(w => !w.delivery) && !run.airMapOwners.has(fold(owner)))) && run.input.airArms
    && (rule.aircraft == null ? stats.air : rule.aircraft > 0);
  const deliveryId = `delivered-air|${fold(owner)}`;
  const deliver = stock && stock.delivered > stock.aidLost && !run.wings.has(deliveryId);
  if (!raise && !deliver) return;
  const home = stations.find((station) => station.type === "defense") ?? nation.home
    ?? run.airDecks?.find(d => fold(d.owner) === fold(owner)) ?? nation.departure;
  // A foreign posting may be the only available runway. The provisional
  // origin cannot launch a sortie. assignAirfields verifies it again daily.
  if (!home && !fronts.length && nation.patrolLeft == null && !nation.requested) return;
  const prior = fronts.flatMap(({ battle, side, at }) => battle.armStrength?.[side]?.[at] ?? []);
  const slots = airBaseRule(run.input, owner).wings.length;
  const count = raise && (!nation.home || rule.aircraft != null) ? Math.min(NATIONAL_MAX, prior.length || slots || Math.max(1, Math.ceil(stats.air * NATIONAL_MAX / 100))) : 0;
  const first = fronts[0];
  const [lng, lat] = home ? [home.lng, home.lat] : !first ? [0, 0] : first.battle.place.toLngLat(
    first.troops.reduce((sum, t) => sum + t.x, 0) / first.troops.length,
    first.troops.reduce((sum, t) => sum + t.y, 0) / first.troops.length,
  );
  if (!located(unwrapLng(lng), lat)) return;
  if (deliver && run.wings.size < WINGS_MAX) {
    const wing = { id: deliveryId, owner, arm: true, delivery: true, lng: unwrapLng(lng), lat, strength: 100, sorties: 0, loss: 0 };
    run.wings.set(deliveryId, wing);
    wings.push(wing);
  }
  for (let i = 0; i < count && run.wings.size < WINGS_MAX; i++) {
    const id = `national-air|${fold(owner)}|${i}`;
    if (run.wings.has(id)) continue;
    const wing = { id, owner, arm: true, lng: unwrapLng(lng), lat, strength: prior[i] ?? 100, sorties: 0, loss: 0 };
    run.wings.set(id, wing);
    wings.push(wing);
  }
};

const missionOf = (front, wing, date) => {
  if (front.mission === "strike") return "strike";
  if (front.priority === "superiority" || front.priority === "defense") return "intercept";
  if (front.priority === "support") return "support";
  if (wing.role === "fighter") return "intercept";
  if (wing.role === "bomber") return "strike";
  if (wing.role === "recon" || wing.role === "support") return wing.role;
  const slot = front.count;
  if (slot === 0 && wing.fighters < 0.3) return "interdiction";
  if (slot === 0 && wing.fighters > 0.7) return "intercept";
  const cycle = front.pressured ? ["intercept", "support", "interdiction", "recon"] : ["support", "recon", "interdiction", "intercept"];
  return cycle[(slot + date) % cycle.length];
};

export const planAirDay = (run, day, reach, ownReach) => {
  if (run.airDay === day) return;
  if (!run.airReport) startCampaign(run);
  run.airDay = day;
  run.airOver = new Map();
  const stations = run.input.airStationsForDay?.(day) ?? run.input.airStations;
  run.airDecks = run.input.airDeckClock ? list(stations).filter(s => s?.type === "deck") : undefined;
  const measure = measureOptions(run.input.map);
  const date = Math.abs(diffGameDays("2000-01-01", run.dateOf(day)) ?? day);
  const committed = new Set(day === 1 ? list(run.input.airCommitted) : []);
  const usedArms = new Set(day === 1 ? list(run.input.airCommittedCountries).map(fold) : []);
  const debits = new Map();
  for (const row of day === 1 ? list(run.input.airArmDebits) : []) {
    usedArms.delete(fold(row.owner));
    committed.add(row.wingId);
    debits.set(row.wingId, row);
  }
  const nations = objectives(run, day, stations);
  run.airWars = [...run.wars.values()].map(w => ({ id: w.id, status: w.status, sideA: w.sides[0], sideB: w.sides[1] }));
  const charts = nations.length ? airCharts(run) : null;
  for (const nation of nations) {
    nationalInventory(run, nation, day);
    const { owner, wings, fronts, stations: bases } = nation;
    // Retire only uncounted fallback slots under the old map-only
    // convention. Counted arms share the same pool with incoming bases.
    if (nation.rule.aircraft == null && run.airMapOwners.has(fold(owner))) {
      for (let i = wings.length - 1; i >= 0; i--) {
        if (!wings[i].arm || wings[i].delivery || wings[i].aircraft != null) continue;
        run.wings.delete(wings[i].id);
        wings.splice(i, 1);
      }
    }
    fronts.sort((a, b) => compare(a.battle.name, b.battle.name));
    const defend = fronts.some((f) => f.priority === "defense");
    const rank = (s) => (defend && s.type === "defense" ? 2 : 0) + (s.threat ? 1 : 0);
    bases.sort((a, b) => rank(b) - rank(a) || compare(a.id, b.id));
    if (reach > 0) raiseArm(run, nation);
    wings.sort((a, b) => compare(a.id, b.id));
    allocateAircraft(nation);
    assignAirfields(run, nation, day, charts(owner), reach, ownReach);
    const available = wings.filter((w) => w.strength > 0 && !w.pending && w.ready !== 0 && !committed.has(w.id));
    const active = available.length - (usedArms.has(fold(owner)) && available.some((w) => w.arm) ? 1 : 0);
    const conserving = fronts.length && fronts.every((f) => f.priority === "conserve");
    const worth = airWorth(run.militaryOf(owner));
    const covered = new Set();
    let dispatched = 0;
    wings.sort((a, b) => Number(!!b.patrol) - Number(!!a.patrol) || b.strength - a.strength || compare(a.id, b.id));
    for (const wing of wings) {
      const radius = wing.reach ?? (wing.own ? ownReach : reach);
      Object.assign(wing, { mission: "reserve", reason: "", battlefield: "", station: "" });
      delete wing.targetLng;
      delete wing.targetLat;
      if (!(wing.strength > 0)) { wing.reason = "depleted"; continue; }
      if (wing.pending) { wing.reason = wing.aircraft != null ? "crews" : "grounded"; continue; }
      // Raids leave before the daily damage and movement passes. Use actual
      // launch strength, even if the runway was disabled later that day.
      const debit = debits.get(wing.id);
      if (debit?.unitId && fold(debit.owner) === fold(owner)) {
        const ready = wing.ready;
        wing.station = debit.unitId;
        wing.mission = debit.struck ? "strike" : "intercept";
        if (wing.stock) wing.assigned = wing.ready = Math.min(wing.aircraft, debit.ready ?? ready);
        recordSortie(run, wing, Math.max(0, debit.loss), true);
        if (wing.stock) wing.ready = Math.min(wing.ready, ready);
        continue;
      }
      if (wing.baseId === "") { wing.reason = "unbased"; continue; }
      if (wing.blocked) { wing.reason = "range"; continue; }
      if (wing.aircraft != null && !wing.ready) { wing.reason = wing.aircraft ? "maintenance" : "empty"; continue; }
      if (!wing.effect || !(radius > 0) || (!wing.own && !worth && wing.aircraft == null) || (wing.arm && !run.input.airArms)) { wing.reason = "grounded"; continue; }
      if (committed.has(wing.id) || (wing.arm && usedArms.delete(fold(owner)))) {
        if (wing.arm) {
          const cost = list(run.input.airCommittedLosses).find((v) => fold(v?.owner) === fold(owner))?.loss;
          if (Number.isFinite(cost) && cost > 0) {
            wing.strength = Math.max(0, wing.strength - cost);
            if (wing.stock) {
              wing.ready = Math.min(wing.ready, Math.ceil(wing.aircraft * wing.strength / 100));
              if (!wing.strength) {
                wing.stock[wing.delivery ? "aidLost" : "lost"] += wing.aircraft;
                wing.aircraft = 0;
              }
            }
          }
        }
        wing.reason = wing.strength > 0 ? "reserve" : "depleted";
        continue;
      }
      if (nation.patrolLeft != null && !fronts.length && !bases.length) {
        assignPatrol(run, nation, wing, day);
        if (!wing.assigned) wing.reason = "reserve";
        continue;
      }
      if (conserving && (wing.strength < 30 || dispatched >= Math.ceil(active / 2))) { wing.reason = "conserve"; continue; }
      const distance = (point) => kmBetween(wing.lng, wing.lat, point.lng, point.lat, measure);
      let chosen = null, target = null, best = 0, reason = "no-target";
      let patrolFront = null, nearest = Infinity;
      for (const f of fronts) {
        if (wing.defensiveOnly) continue;
        if (f.mission === "grounded") { reason = "grounded"; continue; }
        if (!(f.weather > 0)) { reason = "weather"; continue; }
        if (f.priority === "conserve" && (wing.strength < 30 || f.count >= Math.ceil(active / 2))) { reason = "conserve"; continue; }
        const point = flightObjective(wing, f, measure);
        if (!point && wing.patrol) {
          const span = kmBetween(wing.patrol.lng, wing.patrol.lat, f.lng, f.lat, measure);
          if (span < nearest) { nearest = span; patrolFront = f; }
        }
        const km = point ? distance(point) : Infinity;
        if (!(km <= radius)) { if (reason === "no-target") reason = "range"; continue; }
        const score = f.score * f.weather / ((1 + km / radius) * (1 + f.count));
        if (score > best) { chosen = f; target = point; best = score; }
      }
      // At most one patrol of each kind. Keep a wing for the line unless
      // defense has been explicitly prioritized, or no front can be reached.
      let station = bases.find((base) => !covered.has(base.type)
        && (!wing.defensiveOnly || base.type === "defense")
        && (base.type === "naval" || base.threat || defend)
        // Honour the player's front priority before routine fleet patrols.
        // On automatic keep one wing for the line even under conservation.
        && (!chosen || base.type !== "naval" || (chosen.priority === "auto"
          && (!conserving || dispatched + 1 < Math.ceil(active / 2))))
        && (!chosen || active - dispatched > 1 || (defend && base.type === "defense"))
        && base.weather > 0 && distance(base) <= radius
        && (!wing.patrol || kmBetween(wing.patrol.lng, wing.patrol.lat, base.lng, base.lat, measure) <= wing.patrol.radius));
      // A deliberate patrol can stand alone over home waters or a consenting
      // host. No land battle or hostile encounter is invented for the flight.
      if (!station && !chosen && !patrolFront && nation.fighting && (wing.patrol || wing.host)) {
        const point = wing.patrol ?? wing;
        const id = "screen:" + wing.id;
        const forced = run.steer?.weather;
        const state = run.mech.weather ? (Object.hasOwn(WEATHER, forced) ? forced : weatherOn({
          seed: run.input.climateSeed ?? run.seed, date: run.dateOf(day), place: id, lat: point.lat,
        }).state) : "clear";
        const weather = WEATHER[state].air;
        if (weather > 0) station = { type: "defense", id, lng:point.lng, lat:point.lat, weather };
        else reason = "weather";
      }
      // A detached patrol over water or the rear belongs to a single front.
      // It screens its own area without inventing combat on the ground.
      const detached = !station && !chosen && patrolFront;
      if (detached) { chosen = patrolFront; target = wing.patrol; }
      if ((station || chosen) && wing.stock) wing.assigned = wing.ready;
      if (station) {
        Object.assign(wing, { mission: station.type, station: station.id, targetLng: station.lng, targetLat: station.lat });
        covered.add(station.type);
        // A defensive patrol screens the approaches to its station, never
        // the country's entire border. Its sortie is booked at the station.
        if (station.type === "defense") {
          let closest = null, radiusLeft = wing.baseId ? flightRadius(wing) : Math.min(300, radius / 2);
          for (const front of fronts) {
            const points = wing.baseId ? front.points ?? [] : [front];
            const km = points.reduce((d, p) => distance(p) <= radius ? Math.min(d, kmBetween(station.lng, station.lat, p.lng, p.lat, measure)) : d, Infinity);
            if (km <= radiusLeft && front.weather > 0) {
              closest = front;
              radiusLeft = km;
            }
          }
          if (closest) {
            const weight = wing.strength * wing.effect * (worth || 1) * (wing.fighters ?? 0.5) * station.weather;
            if (wing.baseId) closest.battle.airScreens[closest.side].push({ wing, weight });
            else closest.battle.airDefense[closest.side] += weight;
          }
        }
        const before = wing.aircraft;
        recordSortie(run, wing, (station.threat ? 0.45 : 0.15) / station.weather);
        // A station sortie is national. Associate it once with a war only
        // when there is a single participating theatre.
        const report = fronts.length === 1 ? fronts[0] : null;
        if (report && wing.stock) airTally(report.battle,report.side,"destroyed","aircraft",before - wing.aircraft);
      } else if (chosen) {
        const { battle, side } = chosen;
        const { lng, lat } = target;
        Object.assign(wing, { battlefield: battle.name, mission: detached ? "intercept" : missionOf(chosen, wing, date), targetLng: lng, targetLat: lat });
        assignSector(wing, chosen, measure);
        chosen.count++;
        if (!run.airOver.has(battle)) run.airOver.set(battle, [[], []]);
        run.airOver.get(battle)[side].push(wing);
      } else {
        wing.reason = reason === "no-target" && covered.size ? "reserve" : reason;
        continue;
      }
      dispatched++;
    }
  }
  planModern(run, nations, day, reach > 0);
  run.input.onAirDay?.(day, [...run.wings.values()]);
};
