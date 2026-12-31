/*! erafield | Dated military assistance. AGPL-3.0-or-later (see LICENSE). */
import { addGameDays, diffGameDays, isCanonicalGameDate } from "./gameDates.js";
import { resourcesOf, normalizeWarResources } from "./warResources.js";

// A package spends part of the contributor's existing national stores. The
// order is the receipt. Every reader derives its phase from the campaign date,
// so reload, undo and different-sized turns cannot pay or credit it twice.
export const AID_KITS = Object.freeze({
  shells: { cost: 6, days: 7, prepare: 0, attack: .08 },
  vehicles: { cost: 12, days: 21, prepare: 2, attack: .06, guard: .06 },
  airDefence: { cost: 14, days: 30, prepare: 3, airDefence: .12 },
  aircraft: { cost: 18, prepare: 5, aircraft: 6 },
});
const text = v => typeof v === "string" && v.length <= 200 ? v.trim() : "";
const key = v => text(v).toLowerCase();
const list = v => Array.isArray(v) ? v : [];
const LIMIT = 4096;
const equal = (a,b) => key(a) === key(b);
const has = (names,country) => list(names).some(value => equal(value,country));
const sidesOf = record => [...list(record?.sides?.[0]), ...list(record?.sides?.[1])];
const opposite = (w,a,b) => has(w.sideA,a) && has(w.sideB,b) || has(w.sideB,a) && has(w.sideA,b);
const kitOf = code => Object.hasOwn(AID_KITS,code) ? AID_KITS[code] : null;
const receiptKey = ({donor,recipient,date}) => JSON.stringify([key(donor),key(recipient),date]);

export function normalizeMilitaryAid(value) {
  const seen = new Set(), out = [];
  for (const raw of list(value)) {
    const {donor, recipient, date, kit, war, front} = Object.fromEntries(
      ["donor","recipient","date","kit","war","front"].map(k => [k,text(raw?.[k])]));
    if (!donor || !recipient || equal(donor,recipient) || !isCanonicalGameDate(date)
        || !war || !front || !kitOf(kit)) continue;
    const row = {donor, recipient, date, kit, war, front};
    const id = receiptKey(row);
    if (!seen.has(id)) { seen.add(id); out.push(row); }
    if (out.length === LIMIT) break;
  }
  return out;
}

export function aidDestinations(world, donor) {
  const wars = list(world?.wars);
  const hostile = wars.filter(w => w && (w.status === "active" || w.status === "ceasefire" || w.status === "frozen"));
  const places = [];
  for (const b of list(world?.battlefields)) {
    if (!b?.warId || !b.name || b.status !== "active" || b.home) continue;
    const w = wars.find(v => v?.id === b.warId && v.status === "active");
    if (!w) continue;
    for (const recipient of sidesOf(b)) {
      if (!key(recipient) || equal(recipient,donor) || !(has(w.sideA,recipient) || has(w.sideB,recipient))) continue;
      if (hostile.some(v => opposite(v,donor,recipient))) continue;
      places.push({recipient,war:b.warId,front:b.name});
    }
  }
  return places;
}

// Two days in transit. Crews and maintenance take additional time.
// Ground kits support one named front. Aircraft join the national roster.
export function aidSchedule(order) {
  const kit = kitOf(order.kit);
  const arrival = addGameDays(order.date,2);
  const ready = addGameDays(arrival,kit.prepare);
  return { arrival, ready, end: kit.days ? addGameDays(ready,kit.days) : null };
}
export function aidPhase(order,date) {
  const age = diffGameDays(order.date,date);
  const kit = kitOf(order.kit);
  if (!Number.isFinite(age) || age < 0 || !kit) return "future";
  if (age === 0) return "funded";
  if (age < 2) return "transit";
  if (age < 2 + kit.prepare) return "preparing";
  return kit.days && age >= 2 + kit.prepare + kit.days ? "expired" : "ready";
}
export function commitAid(world,game,order) {
  const donor = text(game?.country), date = text(game?.gameDate);
  const recipient = text(order?.recipient);
  if (!donor || !isCanonicalGameDate(date) || !equal(donor,order?.donor) || date !== order?.date) throw new Error("The campaign changed. Check the shipment again.");
  const match = aidDestinations(world,donor).find(r => r.recipient === recipient && r.war === order.war && r.front === order.front);
  const kit = kitOf(text(order.kit));
  if (!match || !kit || order.kit !== text(order.kit)) throw new Error("Choose a current recipient and a front.");
  const rows = normalizeMilitaryAid(world.militaryAid);
  const receipt = {...match,donor,date,kit:order.kit};
  if (rows.some(r => receiptKey(r) === receiptKey(receipt))) throw new Error("A shipment is already funded for this country today.");
  if (rows.length >= LIMIT) throw new Error("The shipment record is full.");
  const stores = resourcesOf(world.warResources,donor);
  if (stores < kit.cost) throw new Error("Insufficient military reserves.");
  const warResources = normalizeWarResources([...list(world.warResources).filter(r => !equal(r?.country, donor)),{country:donor,value:stores-kit.cost}]);
  if (resourcesOf(warResources,donor) !== Math.round((stores-kit.cost)*10)/10) throw new Error("The shipment could not be funded.");
  return {...world,warResources,militaryAid:[...rows,receipt]};
}

export function airAssistance(orders,owner,date) {
  let aircraft = 0, airDefence = 0;
  for (const r of orders) {
    if (!equal(r.recipient,owner) || aidPhase(r,date) !== "ready") continue;
    const k = AID_KITS[r.kit];
    aircraft += k.aircraft ?? 0;
    airDefence += k.airDefence ?? 0;
  }
  return {aircraft,airDefence:Math.min(.36,airDefence)};
}

export function supportOnFront(orders,battle,date) {
  const support = new Map();
  for (const r of orders) {
    if (battle.warId !== r.war || !equal(battle.name,r.front) || aidPhase(r,date) !== "ready") continue;
    const kit = AID_KITS[r.kit];
    if (!kit.attack) continue;
    const owner = key(r.recipient);
    const prev = support.get(owner);
    support.set(owner,{attack: Math.min(.18,(prev?.attack || 0)+kit.attack),guard:Math.min(.12,(prev?.guard || 0)+(kit.guard || 0))});
  }
  if (!support.size) return null;
  return battle.sides.map(side => side.map(name => support.get(key(name))));
}
export function equipmentFactor(battle,side,troop,attacking) {
  const benefit = battle.aid?.[side]?.[troop.owner];
  if (!benefit || troop.pocket || !(troop.supply > 0)) return 1;
  return 1 + (attacking ? benefit.attack : benefit.guard) * Math.min(1,troop.supply);
}

// Bilateral evidence only. A contribution does not authorize war entry,
// membership, an agreement or a new transfer on the player's behalf.
export function aidBrief(world,player,other,date) {
  return normalizeMilitaryAid(world?.militaryAid)
    .filter(r => ((equal(r.donor,player) && equal(r.recipient,other)) || (equal(r.donor,other) && equal(r.recipient,player))) && aidPhase(r,date) !== "future")
    .slice(-5).map(r => "Recorded military aid, separate from war entry: "+r.donor+" to "+r.recipient+", "+r.kit+", funded "+r.date+", "+aidPhase(r,date)+".").join("\n");
}
