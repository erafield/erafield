/*! erafield | Airfields, wing placement and player air orders. AGPL-3.0-or-later (see LICENSE). */
import { engineMapOf, worldMeasureOf } from "../../../server/mapDistance.js";
import { commissionDeck, deckStations } from "../carrier.js";
import { defenceRights } from "../defenceAgreements.js";
import { wingTrainingUntil } from "./airReadiness.js";
import { isCanonicalGameDate } from "../gameDates.js";
import { airAssistance, normalizeMilitaryAid } from "../militaryAid.js";
import { militaryLookup } from "../militaryStats.js";
import { eraOf } from "../unitMotion.js";
import { warSideOf } from "../warRecord.js";
import { normalizeWarResources, resourcesOf } from "../warResources.js";
import { warCapabilitiesOf } from "../warSettings.js";
import { readMilitary } from "./military.js";
import { kmBetween, measureOptions } from "./worldGrid.js";
import { allocateAircraft, readStocks } from "./airInventory.js";
import {
  AIR_BASE_COST, AIR_REACH_KM, MAX_BASES, MAX_WINGS_PER_COUNTRY, airBaseRule, airPosition,
  baseId, baseKey, baseText, normalizeBasing, readPatrol,
} from "./airBasesConfig.js";
export * from "./airBasesConfig.js";

const list = value => Array.isArray(value) ? value : [];
const point = p => p.lng + "," + p.lat;
const byId = (a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
const ownerOf = p => baseText(p?.ownerCode || p?.owner || p?.capitalOwner);

function holder(chart, p, player) {
  if (typeof chart?.controllerOf === "function") return baseKey(chart.controllerOf(p.lng, p.lat));
  const map = chart?.landingMap;
  if (map?.holderOf && (map.locate || map.grid?.cellOf)) {
    const grid = map.grid;
    const mark = !map.locate && grid.region[grid.cellOf(p.lng, p.lat)];
    const id = map.locate ? map.locate(p.lng, p.lat) : mark ? grid.ids[mark] : "";
    return id ? baseKey(map.holderOf(id)) : "";
  }
  if (chart?.holds) return chart.holds(player, p.lng, p.lat) === true ? baseKey(player) : "";
  return baseKey(ownerOf(p));
}

// Geography can be static. Who controls a town changes during a campaign.
// Partition once per day before resolving the different national air forces.
export function indexAirCities(chart) {
  if (!chart?.controllerOf) return () => chart;
  const groups = new Map(), cities = list(chart.cities);
  for (const city of cities) {
    if (!airPosition(city)) continue;
    const key = holder(chart, city);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(city);
  }
  const forOwner = player => ({ ...chart, indexed: true, forOwner, mapped: cities.length > 0, cities: groups.get(baseKey(player)) ?? [] });
  return forOwner;
}

const cityRank = city => city.capital || city.capitalOwner ? Number.MAX_SAFE_INTEGER : Number(city.population) || 0;
const mapWings = (world, key) => list(world?.units).filter(unit => baseKey(unit?.type) === "air" &&
  baseKey(ownerOf(unit)) === key && baseId(unit.id) && airPosition(unit));

function fieldsOf(world, player, chart, rule, state, units) {
  const key = baseKey(player), excluded = new Set(rule.excluded);
  const patches = new Map(state.fields.map(field => [field.id, field]));
  const taken = new Set(), byPoint = new Map(), bases = [];
  const controls = site => holder(chart, site, player) === key;
  const add = (site, id, source, condition = 100) => {
    if (!key || !id || id.startsWith("carrier:") || !airPosition(site) || taken.has(id) || bases.length >= MAX_BASES) return;
    if (source !== "built" && excluded.has(id)) return;
    if (source !== "city" && !controls(site)) return;
    if (byPoint.has(point(site))) return;
    const patch = patches.get(id);
    const saved = patch?.source === source && point(patch) === point(site) ? patch : null;
    const capacity = saved?.capacity ?? (Number.isInteger(site.capacity) && site.capacity > 0 && site.capacity <= 20000
      ? site.capacity : rule.capacity);
    const health = saved?.condition ?? (Number.isFinite(site.condition) && site.condition >= 0 && site.condition <= 100
      ? site.condition : condition);
    const base = { id, source, owner: player, name: baseText(site.name) || "Airfield", lng: site.lng, lat: site.lat,
      capacity, condition: health, available: Math.floor(capacity * health / 100), used: 0 };
    taken.add(id);
    byPoint.set(point(site), base);
    bases.push(base);
  };
  for (const site of state.fields) if (site.source === "built") add(site, site.id, "built");
  const config = world?.warSettings?.airBases;
  if (rule.mode !== "auto") {
    for (const site of list(config?.bases).slice(0, MAX_BASES)) {
      if (baseText(site?.owner)) add(site, baseId(site.id), "placed");
    }
    for (const marker of list(world?.markers)) {
      if (baseKey(marker?.kind) !== "airfield" || baseKey(marker.status) === "removed") continue;
      const status = baseKey(marker.status);
      add(marker, "marker:" + (baseText(marker.id, 160) || point(marker)), "marker",
        status === "destroyed" ? 0 : status === "damaged" ? 50 : 100);
    }
  }
  const cities = list(chart?.cities ?? chart?.landingMap?.cities);
  if (rule.mode !== "placed") {
    const ranked = cities.filter(city => airPosition(city) && (chart?.indexed || controls(city)))
      .sort((a, b) => cityRank(b) - cityRank(a) || byId({ id: point(a) }, { id: point(b) }));
    // A small state may have no large city. Keep its best known site. Never
    // fill a deliberately excluded slot from a town further down the list.
    for (const [i, city] of ranked.slice(0, MAX_WINGS_PER_COUNTRY).entries()) {
      if (i > 0 && cityRank(city) < 100000) break;
      add(city, "city:" + point(city), "city");
    }
    for (const unit of units) {
      // A paid wing uses an existing base. It cannot create a new runway or revive a captured one.
      if (!unit.commissionedOn && !unit.frontService?.readyOn && !["pending", "defeated"].includes(baseKey(unit.status)) && unit.strength !== 0) add(unit, "unit:" + unit.id, "unit");
    }
  }
  const legacy = !bases.length && !cities.length && !chart?.mapped && !units.length && !config &&
    !state.fields.length && !state.orders.some(row => baseKey(row.owner) === key) &&
    !list(world?.markers).some(m => baseKey(m?.kind) === "airfield" && baseKey(ownerOf(m)) === key);
  return { bases, byPoint, legacy };
}

// Preview uses the same canonical slot identities and aircraft allocator as
// the daily campaign. Never book a delivery, raise an arm or age a save here.
function previewWings(world, player, date, rule, units, airPower, designer) {
  const key = baseKey(player), campaign = world?.airCampaign;
  const prior = list(campaign?.wings).filter(w => baseKey(w?.owner) === key && baseId(w.id));
  const inventory = warCapabilitiesOf(world, date, player);
  const stats = world?.warSettings?.mechanics?.military === false ? null : militaryLookup(world)(player);
  const power = Number.isFinite(airPower) ? airPower : readMilitary(stats).air;
  const stock = readStocks(campaign?.stocks).get(key) ?? { owner: player, delivered: 0, aidLost: 0, lost: 0 };
  const arrived = airAssistance(normalizeMilitaryAid(world?.militaryAid), player, date).aircraft;
  stock.delivered = Math.max(stock.delivered, arrived);
  const wings = prior.filter(w => w.arm && (w.delivery || !units.length || inventory.aircraft != null))
    .map(w => ({ ...w }));
  for (const unit of units) {
    const saved = prior.find(w => w.id === unit.id && !w.arm);
    wings.push({ ...saved, id: unit.id, owner: player, arm: false, name: unit.name,
      strength: unit.status === "defeated" ? 0 : unit.strength ?? 100, pending: unit.status === "pending" || !!wingTrainingUntil(unit, date) });
  }
  // A legacy abstract arm can fight at a live front. It is not a known
  // peacetime inventory. The editor previews the roster on mobilization.
  const pendingRequest = id => inventory.aircraft != null && wings.some(w => w.id === id && w.pending);
  if (!wings.some(w => !w.delivery && (inventory.aircraft == null || !w.pending)) && !prior.some(w => !w.arm && !pendingRequest(w.id))) {
    const fronts = list(world?.battlefields).filter(b => !b?.home && b?.status === "active" &&
      list(b.sides).some(side => list(side).some(name => baseKey(name) === key)));
    const atWar = fronts.length > 0 || list(world?.wars).some(w => w?.status === "active" && warSideOf(w, player));
    if (inventory.aircraft == null ? power > 0 && (atWar || designer) : inventory.aircraft > 0) {
      const survivors = fronts.sort((a, b) => byId({ id: a.name }, { id: b.name })).flatMap(front =>
        front.sides.flatMap((side, s) => list(side).flatMap((name, i) => baseKey(name) === key
          ? list(front.brief?.carry?.motion?.arms?.[s]?.[i]).filter(n => Number.isFinite(n) && n >= 0 && n <= 100) : [])));
      const count = Math.min(MAX_WINGS_PER_COUNTRY, survivors.length || rule.wings.length ||
        Math.max(1, Math.ceil(power * MAX_WINGS_PER_COUNTRY / 100)));
      for (let i = 0; i < count; i++) wings.push({
        id: "national-air|" + key + "|" + i, owner: player, arm: true, strength: survivors[i] ?? 100,
      });
    }
  }
  if (stock.delivered > stock.aidLost && !wings.some(w => w.delivery)) wings.push({
    id: "delivered-air|" + key, owner: player, arm: true, delivery: true, strength: 100,
  });
  wings.sort(byId);
  allocateAircraft({ wings, stock, rule: inventory });
  return wings;
}

// National ids retain the slot even when another map unit arrives or a wing
// is lost. Remaining map units take free slots in deterministic id order.
function wingSlots(rows, key) {
  const slots = new Map(), occupied = new Set(), prefix = "national-air|" + key + "|";
  for (const wing of rows) {
    if (!wing.arm || !wing.id.startsWith(prefix)) continue;
    const slot = Number(wing.id.slice(prefix.length));
    if (Number.isInteger(slot) && slot >= 0 && slot < MAX_WINGS_PER_COUNTRY && wing.id === prefix + slot) {
      slots.set(wing.id, slot);
      occupied.add(slot);
    }
  }
  let slot = 0;
  for (const wing of [...rows].sort(byId)) {
    if (wing.delivery || wing.pending || slots.has(wing.id)) continue;
    while (occupied.has(slot)) slot++;
    slots.set(wing.id, slot++);
  }
  return slots;
}

function patrolFits(base, patrol, reach, measure) {
  return base && kmBetween(base.lng, base.lat, patrol.lng, patrol.lat, measure) + patrol.radius <= reach + 1e-6;
}

// Visiting forces use a fixed share of an actual runway. Partition only
// when a guest has posted an order, so resolving nations in different
// orders cannot double-book capacity or expose a host's wing dispositions.
function sharedRunways(world, owner, chart, date, state, bases) {
  const hosts = new Map(), key = baseKey(owner);
  if (!list(world?.agreements).length || !(chart?.controllerOf || chart?.holds || chart?.landingMap?.holderOf)) return;
  for (const a of list(world.agreements)) {
    if (!a?.effects?.defence?.air || baseKey(a.parties?.[0]) !== key) continue;
    const host = baseText(a.parties[1]);
    if (!host || hosts.has(baseKey(host))) continue;
    const rights = defenceRights(world, owner, host, date);
    if (!rights.air || !baseId(rights.airAgreementId)) continue;
    hosts.set(baseKey(host), { host, ...rights });
  }
  const slots = new Map();
  for (const order of state.orders) {
    if (!order.grant || !order.host || !order.baseId || (baseKey(order.host) !== key && !hosts.has(baseKey(order.host)))) continue;
    const rights = defenceRights(world, order.owner, order.host, date);
    if (!rights.air || rights.airAgreementId !== order.grant) continue;
    if (!slots.has(order.baseId)) slots.set(order.baseId, new Set());
    slots.get(order.baseId).add(baseKey(order.owner));
  }
  for (const b of bases) {
    const guests = slots.get(b.id)?.size;
    if (!guests) continue;
    b.reserved = Math.floor(b.available / (guests + 1)) * guests;
    b.available -= b.reserved;
  }
  if (!hosts.size) return;
  const taken = new Set(bases.map(b => b.id));
  for (const { host, strikes, airAgreementId } of hosts.values()) {
    const geometry = chart.forOwner ? chart.forOwner(host) : chart;
    const foreign = fieldsOf(world, host, geometry, airBaseRule(world, host), state, []);
    for (const b of foreign.bases) {
      if (taken.has(b.id) || b.source === "unit" || bases.length >= MAX_BASES) continue;
      const guests = slots.get(b.id);
      const n = (guests?.size || 0) + (guests?.has(key) ? 0 : 1);
      const available = Math.floor(b.available / (n + 1));
      taken.add(b.id);
      bases.push({ ...b, host, grant: airAgreementId, strikes, available });
    }
  }
}

export function airBasePlan(world, { player, date, chart, reach, wings, airPower, map, decks, naval = true, designer = false } = {}) {
  const owner = baseText(player), key = baseKey(owner), rule = airBaseRule(world, owner);
  const state = normalizeBasing(world?.airCampaign?.basing);
  const units = key ? mapWings(world, key) : [];
  const { bases, byPoint, legacy } = fieldsOf(world, owner, chart, rule, state, units);
  const eraReach = reach ?? AIR_REACH_KM[eraOf(date, world?.warSettings?.era)];
  const canFly = eraReach > 0 && world?.warSettings?.mechanics?.air !== false;
  if (canFly && key) {
    if (!designer) sharedRunways(world, owner, chart, date, state, bases);
    for (const deck of naval ? decks ?? deckStations(world, date) : []) {
      if (baseKey(deck.owner) === key && bases.length < MAX_BASES && airPosition(deck))
        bases.push({ ...deck, used: 0 });
    }
  }
  const result = { bases, rule, mode: rule.mode, legacy: legacy && !bases.length, wings: [], conflicts: [] };
  if (!key || (!canFly && !Array.isArray(wings))) return result;
  const rows = Array.isArray(wings)
    ? wings.filter(row => baseId(row?.id) && (!row.owner || baseKey(row.owner) === key))
    : previewWings(world, owner, date, rule, units, airPower, designer);
  const slots = wingSlots(rows, key);
  const orders = new Map(state.orders.filter(row => baseKey(row.owner) === key).map(row => [row.wingId, row]));
  const sites = new Map(bases.map(site => [site.id, site]));
  const homeUnit = new Map(units.map(unit => [unit.id, unit]));
  const tasks = [];
  let measure;
  for (const row of rows) {
    const index = row.delivery ? -1 : slots.get(row.id);
    const settings = rule.wings[index] ?? {};
    const order = orders.get(row.id);
    const requested = order?.baseId || settings.baseId;
    const patrol = order?.patrol === null ? null : order?.patrol ?? settings.patrol;
    const unit = !row.arm && homeUnit.get(row.id);
    const local = unit && rule.mode !== "placed" && byPoint.get(point(unit));
    const readiness = settings.readiness ?? rule.readiness;
    const radius = canFly ? settings.reach ?? rule.reach ?? eraReach : 0;
    const counted = Number.isSafeInteger(row.aircraft) && row.aircraft >= 0;
    const active = !row.pending && row.strength > 0 && readiness > 0;
    const ready = active ? counted ? Math.min(row.aircraft, row.ready ?? Math.ceil(row.aircraft * row.strength / 100)) : 1 : 0;
    const demand = Math.ceil(ready * readiness / 100);
    const wing = { id: row.id, owner, name: settings.name || baseText(unit?.name) ||
      (row.pending ? "Requested wing" : row.delivery ? "Delivered aircraft" : "Wing " + (index + 1)),
      arm: !!row.arm, slot: index, role: settings.role ?? "auto", readiness, reach: radius,
      baseId: "", ready: 0, blocked: false, manual: !!(order?.baseId || order?.patrol),
      ...(counted ? { aircraft: row.aircraft } : {}), ...(row.delivery ? { delivery: true } : {}) };
    result.wings.push(wing);
    if (row.pending) {
      const until = wingTrainingUntil(unit, date);
      if (until) wing.trainingUntil = until;
      wing.pending = true;
      wing.manual = false;
      wing.reach = 0;
      continue;
    }
    const last = sites.get(row.baseId);
    const preference = local || (last?.host || last?.source === "carrier" ? null : last);
    tasks.push({ wing, requested, preference, demand, patrol, priority: order?.baseId ? 0 : requested ? 1 : local ? 2 : 3 });
  }
  // Reserve explicit assignments first. Automatic orders prefer the previous
  // base, provided it can service the wing. One aircraft consumes one slot.
  tasks.sort((a, b) => a.priority - b.priority || byId(a.wing, b.wing));
  const free = base => base.available - base.used;
  for (const { wing, requested, preference, demand, patrol } of tasks) {
    let site = requested ? sites.get(requested) : preference;
    const order = orders.get(wing.id);
    // Loss of consent, capture or a new treaty requires a fresh order.
    if (site && requested && (site.grant !== order?.grant || site.host !== order?.host)) site = null;
    if (!requested && (!site || free(site) < demand)) {
      for (const candidate of bases) {
        if (candidate.host || candidate.source === "carrier") continue;
        if (!site || free(candidate) > free(site)) site = candidate;
        if (free(site) >= demand && site.used === 0) break;
      }
    }
    if (!site) {
      wing.blocked = true;
      if (!legacy) result.conflicts.push(wing.name + (requested ? " has an unavailable airfield." : " has no airfield."));
      continue;
    }
    Object.assign(wing, { baseId: site.id, lng: site.lng, lat: site.lat });
    if (site.host) Object.assign(wing, { host: site.host, defensiveOnly: !site.strikes });
    if (site.source === "carrier") wing.fleetId = site.fleetId;
    if (wing.fleetId && !Number.isInteger(wing.aircraft)) {
      wing.blocked = true;
      result.conflicts.push(wing.name + " needs a national aircraft count to embark.");
      continue;
    }
    if (patrol) {
      measure ??= measureOptions(map ?? engineMapOf(worldMeasureOf(world)));
      if (!patrolFits(site, patrol, wing.reach, measure)) {
        wing.blocked = true;
        result.conflicts.push(wing.name + " cannot reach its entire patrol area.");
        continue;
      }
      wing.patrol = patrol;
    }
    wing.ready = Math.min(demand, free(site));
    site.used += wing.ready;
    if (wing.ready < demand) result.conflicts.push(wing.name + " lacks serviceable capacity at " + site.name + ".");
  }
  return result;
}

// Water has no controller. Land patrols require either domestic territory
// or a shared active war, checked again by the campaign on the day of flight.
function allowedPatrol(world, chart, target, owner, date) {
  const territory = holder(chart, target, owner);
  if (!territory) return chart?.sea ? chart.sea(target.lng, target.lat) : !!(chart?.controllerOf || chart?.landingMap?.holderOf);
  if (territory === baseKey(owner)) return true;
  if (defenceRights(world, owner, territory, date).air) return true;
  if (list(world?.wars).some(w => w?.status === "active" && warSideOf(w, owner) && warSideOf(w, territory))) return true;
  return list(world?.battlefields).some(front => {
    if (front?.home || front?.status !== "active") return false;
    const parties = list(front.sides).flatMap(side => list(side).map(baseKey));
    return parties.includes(baseKey(owner)) && parties.includes(territory);
  });
}

const fail = error => ({ error });
const changed = (world, basing) => ({ world: { ...world, airCampaign: { ...world.airCampaign, basing } } });

export function applyBasingOrder(world, op, { player, date, chart, enabled = true, naval = true } = {}) {
  const owner = baseText(player), key = baseKey(owner);
  if (!key || !enabled || !isCanonicalGameDate(date) || world?.warSettings?.mechanics?.air === false ||
    !AIR_REACH_KM[eraOf(date, world?.warSettings?.era)]) return fail("Air operations are unavailable.");
  if (op?.op !== "airbase" || typeof op.action !== "string") return fail("Choose an air order.");
  const state = normalizeBasing(world?.airCampaign?.basing);
  const mine = order => baseKey(order.owner) === key;
  const action = op.action;
  if (action === "delegate") {
    state.orders = state.orders.filter(order => !mine(order));
    return changed(world, state);
  }
  if (action === "carrier") return commissionDeck(world, state, op.fleetId, { player: owner, date, chart, naval });
  const plan = airBasePlan(world, { player: owner, date, chart, naval });
  const site = plan.bases.find(b => b.id === baseId(op.baseId));
  const controls = field => !!(chart?.controllerOf || chart?.holds || (chart?.landingMap?.holderOf &&
    (chart.landingMap.locate || chart.landingMap.grid?.cellOf))) && holder(chart, field, owner) === key;
  if (Object.hasOwn(AIR_BASE_COST, action)) {
    let field;
    if (action === "build") {
      if (!airPosition(op) || !controls(op)) return fail("Choose a site on land you control.");
      const id = "built:" + point(op);
      if (plan.bases.some(b => point(b) === point(op) || b.id === id) || state.fields.some(b => b.id === id)) {
        return fail("There is already an airfield here.");
      }
      field = { owner, id, lng: op.lng, lat: op.lat, source: "built", name: baseText(op.name) || "Airfield",
        capacity: plan.rule.capacity, condition: 100 };
    } else {
      if (!site || site.host || site.source === "carrier" || !controls(site)) return fail("Choose an airfield you control.");
      field = { ...site };
      if (action === "repair") {
        if (field.condition >= 100) return fail("This airfield is already fully operational.");
        field.condition = 100;
      } else {
        if (field.capacity >= 20000) return fail("This airfield has reached maximum capacity.");
        field.capacity = Math.min(20000, field.capacity + 60);
      }
    }
    state.fields = state.fields.filter(row => row.id !== field.id);
    if (state.fields.length >= MAX_BASES) return fail("The airfield ledger is full.");
    state.fields.push(field);
    const ledger = normalizeWarResources(world.warResources);
    const value = resourcesOf(ledger, owner) - AIR_BASE_COST[action];
    if (value < 0) return fail("Insufficient war resources for this airfield.");
    const other = ledger.filter(row => baseKey(row.country) !== key);
    const warResources = normalizeWarResources([...other, { country: owner, value }]);
    if (warResources.length !== other.length + 1) return fail("The resource ledger is full.");
    return changed({ ...world, warResources }, normalizeBasing(state));
  }
  const accessible = field => field?.source === "carrier" || !!field?.host || (field && controls(field));
  const wingId = baseId(op.wingId);
  const wing = plan.wings.find(w => w.id === wingId);
  if (!wing) return fail("Select one of your wings.");
  if (wing.trainingUntil) return fail("This wing is still in training.");
  if (wing.pending) return fail("This wing is awaiting confirmation.");
  const prior = state.orders.find(row => mine(row) && row.wingId === wingId);
  const order = { ...prior, owner, wingId };
  if (action === "rebase") {
    if (!accessible(site)) return fail("Choose an airfield you control.");
    if (site.source === "carrier" && !Number.isInteger(wing.aircraft)) return fail("Set a national aircraft total before embarking a wing.");
    if ((site.source === "carrier" || site.host) && (!airPosition(wing) ||
      kmBetween(wing.lng, wing.lat, site.lng, site.lat, measureOptions(engineMapOf(worldMeasureOf(world)))) > wing.reach))
      return fail("Move the fleet or wing closer before rebasing.");
    if (!site.available || (site.id !== wing.baseId && site.used >= site.available)) {
      return fail("No capacity at that airfield.");
    }
    order.baseId = site.id;
    delete order.host;
    delete order.grant;
    if (site.host) Object.assign(order, { host: site.host, grant: site.grant });
    order.patrol = null;
  } else if (action === "patrol") {
    const patrol = readPatrol(op);
    const base = plan.bases.find(b => b.id === wing.baseId);
    if (!accessible(base)) return fail("Base the wing at a controlled airfield first.");
    if (!patrol || !patrolFits(base, patrol, wing.reach, measureOptions(engineMapOf(worldMeasureOf(world))))) {
      return fail("Keep the entire patrol area within the wing's range.");
    }
    if (!allowedPatrol(world, chart, patrol, owner, date)) return fail("Choose your own airspace, water or an active war zone.");
    order.patrol = patrol;
  } else if (action !== "clear") return fail("Choose an air order.");
  state.orders = state.orders.filter(row => row !== prior);
  if (action !== "clear") {
    if (state.orders.length >= MAX_BASES) return fail("The wing order ledger is full.");
    state.orders.push(order);
  }
  return changed(world, state);
}
