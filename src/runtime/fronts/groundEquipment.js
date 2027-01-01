/*! erafield | Counted ground equipment. AGPL-3.0-or-later (see LICENSE). */
import { groundDeliveryAmount } from "../militaryModifiers.js";
import { kitScale } from "./divisionDesigns.js";
import { decodeTroops } from "./codec.js";
import { addGameDays, diffGameDays, isCanonicalGameDate } from "../gameDates.js";
import { aidSchedule, normalizeMilitaryAid } from "../militaryAid.js";

// Optional scenario rules. A template describes one full counter, not a
// number of people. Only explicitly stocked classes can acquire a history.
// Starting allocations include every front. Mobilising or opening another
// front cannot create a fresh national stock.
export const GROUND_KINDS = Object.freeze(["armour", "artillery", "transport", "airDefence"]);
const BASE = ["infantry", "armour", "artillery"];
const LIMIT = 512;
const ROW_LIMIT = 16384;
const MAX_STOCK = 100000000;
const own = (o, k) => o != null && Object.hasOwn(o, k);
const list = value => Array.isArray(value) ? value : [];
const text = s => typeof s === "string" && s.length <= 200 ? s.trim() : "";
const fold = s => text(s).toLowerCase();
const validCount = (n, limit = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(n) && n >= 0 && n <= limit;
const counts = () => ({ armour: 0, artillery: 0, transport: 0, airDefence: 0 });
const vector = (obj, max) => Object.fromEntries(GROUND_KINDS
  .filter(k => own(obj, k) && validCount(obj[k], max)).map(k => [k, obj[k]]));

export function normalizeGroundRules(raw) {
  const rules = new Map();
  for (const entry of list(raw).slice(0, LIMIT)) {
    const owner = text(entry?.owner);
    if (!owner || rules.has(fold(owner))) continue;
    const stock = vector(entry.stock, MAX_STOCK);
    const templates = {};
    for (const base of BASE) {
      const row = vector(entry.templates?.[base], 10000);
      for (const k of Object.keys(row)) if (!row[k] || !own(stock, k)) delete row[k];
      if (Object.keys(row).length) templates[base] = row;
    }
    for (const k of Object.keys(stock)) if (!Object.values(templates).some(t => t[k])) delete stock[k];
    if (Object.keys(stock).length) rules.set(fold(owner), { owner, stock, templates });
  }
  return [...rules.values()];
}

export function hasGroundRules(raw, owner, kind) {
  const rule = normalizeGroundRules(raw).find(r => fold(r.owner) === fold(owner));
  return !!rule && (!kind || own(rule.stock, kind));
}

const stockKey = row => JSON.stringify([fold(row.owner), row.kind]);
const lossKey = row => JSON.stringify([row.warId, row.front, row.openedDate, fold(row.owner), row.kind]);
const stockFields = ["initial", "stock", "serviceable", "required", "damaged", "destroyed",
  "captured", "received", "repaired", "returned", "issued"];
const lossFields = ["destroyed", "captured", "damaged", "repaired", "delivered"];
const fraction = n => Number.isFinite(n) && n >= 0 && n < 1;
const fields = (row, keys) => Object.fromEntries(keys.map(k => [k, row[k]]));
const validRow = (r, keys) => !!text(r?.owner) && GROUND_KINDS.includes(r.kind)
  && keys.every(k => validCount(r[k])) && r.captured <= r.destroyed;

// Queues are dated in campaign time. Corrupt or mismatched rows must not
// produce a negative reserve, early repair or duplicate delivery.
export function normalizeGroundEquipment(raw) {
  const stocks = new Map(), losses = new Map();
  const asOf = isCanonicalGameDate(raw?.asOf) ? raw.asOf : "";
  for (const r of list(raw?.stocks).slice(0, LIMIT * GROUND_KINDS.length)) {
    if (!validRow(r, stockFields) || stocks.has(stockKey(r)) || r.initial > MAX_STOCK ||
        !Number.isSafeInteger(r.initial + r.received) || r.initial + r.received !== r.stock + r.serviceable + r.damaged + r.destroyed ||
        !fraction(r.exposure) || !fraction(r.seizure) || !validCount(r.repairShare, 4)) continue;
    const queue = list(r.queue);
    if (queue.length > 7 * 12 || queue.some(q => !Array.isArray(q) || !isCanonicalGameDate(q[0])
        || !validCount(q[1]) || !q[1] || !asOf || !(diffGameDays(asOf, q[0]) > 0 && diffGameDays(asOf, q[0]) <= 7))
        || queue.reduce((sum, q) => sum + q[1], 0) !== r.damaged) continue;
    stocks.set(stockKey(r), { owner: text(r.owner), kind: r.kind, ...fields(r, stockFields),
      exposure: r.exposure, seizure: r.seizure, repairShare: r.repairShare,
      queue: queue.map(([due, n, war, name, opened]) =>
        [due, n, text(war), text(name), isCanonicalGameDate(opened) ? opened : ""]) });
  }
  for (const r of list(raw?.losses).slice(0, ROW_LIMIT)) {
    if (!validRow(r, lossFields) || !stocks.has(stockKey(r)) || !text(r.warId)) continue;
    const row = { warId: text(r.warId), front: text(r.front),
      openedDate: isCanonicalGameDate(r.openedDate) ? r.openedDate : "",
      owner: text(r.owner), kind: r.kind, ...fields(r, lossFields) };
    if (!losses.has(lossKey(row))) losses.set(lossKey(row), row);
  }
  return { asOf, stocks: [...stocks.values()], losses: [...losses.values()],
    ...(raw?.partial === true ? { partial: true } : {}) };
}

const ledgers = new WeakMap();
const days = new WeakMap();
const stockOf = (owner, kind, initial) => ({ owner, kind, initial, stock: initial,
  serviceable: 0, required: 0, damaged: 0, destroyed: 0, captured: 0, received: 0,
  repaired: 0, returned: 0, issued: 0, exposure: 0, seizure: 0, repairShare: 0, queue: [] });
const sideReport = () => ({ destroyed: {}, repaired: {}, delivered: {} });
const kits = { vehicles: ["armour", 12], airDefence: ["airDefence", 4] };

function start(run) {
  const rules = normalizeGroundRules(run.input?.warSettings?.groundEquipment);
  if (!rules.length) return null;
  const saved = normalizeGroundEquipment(run.input.groundEquipment);
  const stocks = new Map(saved.stocks.map(row => [stockKey(row), row]));
  const losses = new Map(saved.losses.map(row => [lossKey(row), row]));
  const nations = new Map();
  const fresh = new Set();
  for (const { owner, templates, stock } of rules) {
    const rows = {};
    for (const [kind, initial] of Object.entries(stock)) {
      const key = stockKey({ owner, kind });
      if (!stocks.has(key)) {
        const row = stockOf(owner, kind, initial);
        fresh.add(row);
        stocks.set(key, row);
      }
      rows[kind] = stocks.get(key);
    }
    nations.set(fold(owner), { owner, templates, rows });
  }
  // The funded order is the receipt. Only the ready date is credited.
  // Never sum still-active modifiers, or replay expired legacy shipments.
  const deliveries = new Map();
  for (const order of normalizeMilitaryAid(run.input.militaryAid)) {
    const country = nations.get(fold(order.recipient));
    const kit = kits[order.kit];
    if (!kit || !country?.rows[kit[0]]) continue;
    const { ready } = aidSchedule(order);
    if (!deliveries.has(ready)) deliveries.set(ready, []);
    deliveries.get(ready).push({ country, order, kind: kit[0], amount: kit[1] });
  }
  return { nations, fresh, deliveries, stocks, losses, asOf: saved.asOf, partial: saved.partial, open: false };
}

function addReport(ledger, country, kind, place, event, count) {
  if (!count || !place) return;
  const { battle, side } = place;
  const day = days.get(battle);
  if (day?.ledger === ledger && day.report[side]?.[event]) day.report[side][event][kind] += count;
  if (!battle.warId) return;
  const info = { warId: text(battle.warId), front: text(battle.name),
    openedDate: isCanonicalGameDate(battle.openedDate) ? battle.openedDate : "", owner: country.owner, kind };
  const id = lossKey(info);
  if (!ledger.losses.has(id)) {
    if (ledger.losses.size >= ROW_LIMIT) { ledger.partial = true; return; }
    ledger.losses.set(id, { ...info, destroyed: 0, captured: 0, damaged: 0, repaired: 0, delivered: 0 });
  }
  ledger.losses.get(id)[event] += count;
}

// Credit repairs only to the front that originally took the damage. If it
// closed, the kit still returns nationally without crediting a second war.
function reportFront(country, war, name, opened = "") {
  return country.places.find(({ battle }) => battle.warId === war &&
    fold(battle.name) === fold(name) && (!opened || battle.openedDate === opened));
}

function countTemplate(country, type, strength, weight = 1) {
  const values = country?.templates[BASE[type]];
  if (!values || !(strength > 0)) return;
  for (const k of GROUND_KINDS) if (values[k]) country.demand[k] += values[k] * Math.min(100, strength) * weight / 100;
}

// Count the national kit assigned during training and transit. Once a front
// receives a volunteer, its troop supplies the demand instead of the map unit.
function independentDemand(units, battles, nations, rosters) {
  // A called-up standing unit holds its kit even when waiting at home.
  const keys = new Map(list(rosters).map(row => [fold(row.country), "standing-" + row.key + "-"]));
  const supplied = u => u?.frontService?.post?.kind === "volunteers" ||
    (keys.has(fold(u?.ownerCode)) && u?.id?.startsWith(keys.get(fold(u.ownerCode))));
  if (!list(units).some(supplied)) return;
  const attached = new Set();
  for (const battle of battles) if (battle.status !== "closed") {
    for (const entry of list(battle.named)) attached.add(entry.unitId);
  }
  for (const unit of list(units)) {
    if (!supplied(unit) || attached.has(unit.id) || unit.status === "defeated") continue;
    const type = unit.type === "armor" ? 1 : BASE.indexOf(unit.type);
    countTemplate(nations.get(fold(unit.ownerCode)), type, unit.strength, kitScale(unit.frontService?.division));
  }
}

// Called on a provisional world with a newly funded line formation. Reserve
// only its infantry kit. Untracked classes use the ordinary war resource cost.
// A failed check discards the entire proposal, including its personnel charge.
export function issueVolunteerKit(world, owner) {
  const rule = normalizeGroundRules(world.warSettings?.groundEquipment).find(r => fold(r.owner) === fold(owner));
  if (!rule?.templates.infantry) return world;
  const saved = normalizeGroundEquipment(world.groundEquipment);
  const nation = { ...rule, demand: counts() };
  const fields = list(world.battlefields).filter(b => b.status !== "closed");
  independentDemand(world.units, fields, new Map([[fold(owner), nation]]),world.nationalRosters);
  // An authored army may be present before the first equipment report.
  for (const field of fields) for (const s of [0, 1]) {
    const named = new Map(list(field.named).filter(n => n.s === s).map(n => [n.i, n]));
    decodeTroops(field.troops[s]).forEach((troop, i) => {
      const sender = named.get(i)?.sender ?? field.sides[s][troop.owner];
      if (fold(sender) === fold(owner)) countTemplate(nation, troop.kind, troop.strength, kitScale(field.brief?.carry?.recruits?.[s]?.[i]));
    });
  }
  for (const [kind, cost] of Object.entries(rule.templates.infantry)) {
    const match = row => fold(row?.owner) === fold(owner) && row.kind === kind;
    let row = saved.stocks.find(match);
    if (!row) {
      if (list(world.groundEquipment?.stocks).some(match) || saved.stocks.length >= LIMIT * GROUND_KINDS.length) return null;
      row = stockOf(rule.owner, kind, rule.stock[kind]);
      saved.stocks.push(row);
    }
    const required = Math.max(row.required + cost, Math.ceil(nation.demand[kind] - 1e-8));
    if (row.stock < cost || row.stock + row.serviceable < required) return null;
    row.required = required;
    row.stock -= cost;
    row.serviceable += cost;
    row.issued += cost;
  }
  return { ...world, groundEquipment: saved };
}

function muster(run, ledger, morning) {
  for (const n of ledger.nations.values()) {
    n.demand = counts();
    if (morning) n.places = [];
  }
  for (const battle of run.battles ?? []) {
    if (battle.status === "closed") continue;
    const owners = [], report = [null, null];
    for (const side of [0, 1]) {
      owners[side] = (battle.sides[side] ?? []).map(name => ledger.nations.get(fold(name)));
      if (morning && battle.status === "active" && !battle.home && battle.warId) {
        const attached = battle.troops[side].filter(t=>t.sender && t.strength>0).map(t=>ledger.nations.get(fold(t.sender)));
        for (const nation of new Set([...owners[side],...attached])) if (nation) {
          const known = report[side] ??= sideReport();
          for (const section of Object.values(known)) {
            for (const kind of Object.keys(nation.rows)) section[kind] = 0;
          }
          nation.places.push({ battle, side });
        }
      }
      for (const t of battle.troops[side] ?? []) countTemplate(t.sender ? ledger.nations.get(fold(t.sender)) : owners[side][t.owner], t.kind, t.strength, (t.counterWeight ?? 1) * kitScale(t.recruit));
    }
    if (morning) days.set(battle, { ledger, owners, report });
  }
  independentDemand(run.input.units, run.battles ?? [], ledger.nations,run.input.nationalRosters);
  for (const trip of run.transports ?? []) if (trip.status === "moving") {
    const nation = ledger.nations.get(fold(trip.owner));
    trip.load.forEach(([strength, type],i) => countTemplate(nation, type, strength, kitScale(trip.marines?.[i]?.recruit)));
  }
  for (const n of ledger.nations.values()) {
    for (const row of Object.values(n.rows)) row.required = Math.ceil(n.demand[row.kind] - 1e-8) || 0;
  }
}

export function beginGroundDay(run, day) {
  if (!(day > 0) || !run.input) return;
  if (!ledgers.has(run)) ledgers.set(run, start(run));
  const ledger = ledgers.get(run);
  if (!ledger || ledger.open) return;
  const date = run.dateOf(day);
  if (!isCanonicalGameDate(date) || (ledger.asOf && !(diffGameDays(ledger.asOf, date) > 0))) return;
  ledger.open = true;
  ledger.date = date;
  ledger.day = day;
  muster(run, ledger, true);
  for (const nation of ledger.nations.values()) {
    for (const row of Object.values(nation.rows)) {
      row.queue = row.queue.filter(([due, n, war, name, opened]) => {
        if (diffGameDays(due, date) < 0) return true;
        row.damaged -= n;
        row.repaired += n;
        row.stock += n;
        addReport(ledger, nation, row.kind, reportFront(nation, war, name, opened), "repaired", n);
        return false;
      });
    }
  }
  for (const { country, order, kind, amount: base } of ledger.deliveries.get(date) ?? []) {
    const row = country.rows[kind];
    // Preserve exact conservation across reloads even for extreme delivery bonuses.
    const amount = Math.min(groundDeliveryAmount(base, run.modifiersOf?.(country.owner)),
      Number.MAX_SAFE_INTEGER - row.initial - row.received);
    row.received += amount;
    row.stock += amount;
    addReport(ledger, country, kind, reportFront(country, order.war, order.front), "delivered", amount);
  }
  for (const nation of ledger.nations.values()) {
    nation.cover = counts();
    for (const row of Object.values(nation.rows)) {
      // Only a new national roster opens fully issued. After that, replace
      // at most 5% of the staffed requirement each morning from reserve.
      const cap = ledger.fresh.has(row) ? row.required : Math.ceil(row.required / 20);
      const n = Math.min(row.stock, cap, Math.max(0, row.required - row.serviceable));
      row.stock -= n;
      row.serviceable += n;
      row.issued += n;
      nation.cover[row.kind] = row.required ? Math.min(1, row.serviceable / row.required) : 0;
    }
  }
  ledger.fresh.clear();
}

export function endGroundDay(run, day) {
  const ledger = ledgers.get(run);
  if (!ledger?.open || day !== ledger.day) return;
  muster(run, ledger, false);
  for (const nation of ledger.nations.values()) {
    for (const row of Object.values(nation.rows)) {
      // Vacated slots return equipment, never casualties. Do this after
      // all transfers and arrivals have settled, not between two fronts.
      const returned = Math.max(0, row.serviceable - row.required);
      row.serviceable -= returned;
      row.stock += returned;
      row.returned += returned;
    }
  }
  ledger.asOf = ledger.date;
  ledger.open = false;
}

// Combat strength already scales by personnel. Apply only the additional
// shortfall in equipment per staffed slot. The air screen is counted apart.
export function groundReadiness(battle, side, troop) {
  const data = days.get(battle);
  const nation = troop.sender ? data?.ledger.nations.get(fold(troop.sender)) : data?.owners[side]?.[troop.owner];
  const template = nation?.templates[BASE[troop.kind]];
  if (!template) return 1;
  let sum = 0, roles = 0;
  for (const kind of GROUND_KINDS) if (kind !== "airDefence" && template[kind]) {
    sum += nation.cover[kind];
    roles++;
  }
  return roles ? 0.35 + 0.65 * sum / roles : 1;
}

export function groundDefence(run, owner) {
  const nation = ledgers.get(run)?.nations.get(fold(owner));
  return .12 * (nation?.cover?.airDefence ?? 0);
}

// A hit consumes the affected share of the kit actually issued. Fractional
// exposure and the 2-in-5 recoverable split carry through every save. The
// daily snapshot is for reports only, never a second write to stocks.
function resolve(ledger, nation, place, type, before, remaining, capture, cargo = false, weight = 1) {
  if (!ledger?.open || !nation || !(before > 0) || !(remaining < before)
      || !Number.isFinite(before) || !Number.isFinite(remaining)) return;
  const template = nation.templates[BASE[type]];
  if (!template) return;
  const points = Math.min(100, before) - Math.max(0, remaining);
  if (!(points > 0)) return;
  const seized = capture === true ? points : Number.isFinite(capture) ? Math.min(points, Math.max(0, capture)) : 0;
  let result;
  for (const kind of GROUND_KINDS) {
    if (!template[kind]) continue;
    const row = nation.rows[kind];
    if (!row.serviceable) continue;
    const rate = template[kind] * nation.cover[kind] * weight / 100;
    const risk = row.exposure + (points - seized) * rate;
    const take = row.seizure + seized * rate;
    row.exposure = risk - Math.floor(risk);
    row.seizure = take - Math.floor(take);
    const captured = Math.min(row.serviceable, Math.floor(take));
    const hit = Math.min(row.serviceable - captured, Math.floor(risk));
    if (!hit && !captured) continue;
    const repair = cargo ? row.repairShare : row.repairShare + 2 * hit;
    const damaged = Math.floor(repair / 5);
    row.repairShare = repair % 5;
    const destroyed = hit + captured - damaged;
    row.serviceable -= hit + captured;
    row.damaged += damaged;
    row.destroyed += destroyed;
    row.captured += captured;
    if (damaged) {
      const due = addGameDays(ledger.date, 7);
      const { warId, name, openedDate } = place.battle;
      const opened = isCanonicalGameDate(openedDate) ? openedDate : "";
      const prior = row.queue.find(q => q[0] === due && q[2] === warId && q[3] === name && q[4] === opened);
      if (prior) prior[1] += damaged;
      else row.queue.push([due, damaged, warId, name, opened]);
      addReport(ledger, nation, kind, place, "damaged", damaged);
    }
    if (captured) addReport(ledger, nation, kind, place, "captured", captured);
    if (destroyed) {
      (result ??= {})[kind] = destroyed;
      addReport(ledger, nation, kind, place, "destroyed", destroyed);
    }
  }
  return result;
}

export function takeGroundLoss(battle, side, troop, before, remaining, captured = false) {
  const data = days.get(battle);
  if (!data || !battle.warId || battle.status !== "active" || battle.home) return;
  return resolve(data.ledger, troop.sender ? data.ledger.nations.get(fold(troop.sender)) : data.owners[side]?.[troop.owner], { battle, side }, troop.kind, before, remaining, captured, false, (troop.counterWeight ?? 1) * kitScale(troop.recruit));
}

// struck() discards the tail of the load. Count that cargo once, not the
// strength write when the troops left their old battlefield to board.
export function takeGroundCargoLoss(run, transport, lost) {
  const ledger = ledgers.get(run);
  const nation = ledger?.nations.get(fold(transport?.owner));
  if (!nation || !ledger.open || !validCount(lost) || !lost || lost > transport.load.length) return;
  const front = transport.embark?.battlefield || transport.battlefield;
  const place = nation.places.find(({ battle }) =>
    battle.warId === transport.warId && fold(battle.name) === fold(front)) ||
    { battle: { warId: transport.warId, name: front }, side: 0 };
  for (let i = transport.load.length - lost; i < transport.load.length; i++) {
    const [strength, type] = transport.load[i];
    resolve(ledger, nation, place, type, strength, 0, false, true, kitScale(transport.marines?.[i]?.recruit));
  }
}

export function groundDayOf(battle) {
  return days.get(battle)?.report ?? [null, null];
}

export function groundSnapshot(run) {
  const ledger = ledgers.get(run);
  if (!ledger) return normalizeGroundEquipment(run.input?.groundEquipment);
  return normalizeGroundEquipment({ asOf: ledger.open ? ledger.date : ledger.asOf,
    stocks: [...ledger.stocks.values()], losses: [...ledger.losses.values()], partial: ledger.partial });
}
