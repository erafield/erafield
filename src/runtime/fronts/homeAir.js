/*! erafield | Forces at home, aircraft and standing patrols. AGPL-3.0-or-later (see LICENSE). */
import { isCanonicalGameDate } from "../gameDates.js";
import { airAssistance, normalizeMilitaryAid } from "../militaryAid.js";
import { warCapabilitiesOf, warSettingsOf } from "../warSettings.js";
import { warSideOf } from "../warRecord.js";
import { normalizeAirCampaign } from "./airCampaign.js";
import { homeStations } from "./airPatrol.js";
import { wingTrainingUntil } from "./airReadiness.js";
import { airBasePlan } from "./airBases.js";
import { airReachOf } from "./airStrikeOps.js";

const fold = name => String(name || "").trim().toLowerCase();
const list = value => Array.isArray(value) ? value : [];
const position = row => Number.isFinite(row?.lng) && Number.isFinite(row?.lat);
const fighting = (world, owner) => list(world?.wars).some(w => w?.status !== "ended" && warSideOf(w, owner)) ||
  list(world?.battlefields).some(f => !f?.home && ["active", "frozen"].includes(f?.status) &&
    list(f.sides).some(side => list(side).some(name => fold(name) === fold(owner))));

// This read never raises an arm, repairs a wing, books a delivery or
// advances a day. Missing reports are unknown even with a known inventory.
export function homeAirView(world, { player, date, chart, enabled = true, naval = true } = {}) {
  const key = fold(player);
  const campaign = normalizeAirCampaign(world?.airCampaign);
  const mine = row => fold(row.owner) === key;
  const stock = campaign.stocks?.find(mine);
  const rule = warCapabilitiesOf(world, date, player);
  const arrived = airAssistance(normalizeMilitaryAid(world?.militaryAid), player, date).aircraft;
  const delivered = Math.max(arrived, stock?.delivered ?? 0);
  const aid = Math.max(0, delivered - (stock?.aidLost ?? 0));
  const national = Math.max(0, (rule.aircraft ?? 0) - (stock?.lost ?? 0));
  const total = rule.aircraft == null && !delivered ? null : national + aid;
  const ordered = !!campaign.patrols?.some(mine);
  const reach = airReachOf(world, date).reach;
  const unavailable = !key || !enabled || !isCanonicalGameDate(date) || !warSettingsOf(world).mechanics.air || !(reach > 0);
  const atWar = fighting(world, player);
  const current = !unavailable && !atWar && campaign.asOf === date;
  const roster = list(world?.units).filter(u => u?.id && fold(u.type) === "air" && fold(u.status) !== "pending" && fold(u.ownerCode ?? u.owner) === key);
  const training = new Set(roster.filter(u => wingTrainingUntil(u, date)).map(u => u.id));
  const wings = campaign.wings.filter(w => mine(w) && !training.has(w.id));
  const units = roster.filter(u => !training.has(u.id));
  const byId = new Map(units.map(u => [u.id, u]));
  const map = chart?.landingMap;
  const seat = map && homeStations(map.cities, map.grid, map.holderOf, {
    locate: map.locate, domestic: true, owners: new Set([key]),
  })[0];
  const bases = new Map();
  const external = !!chart && (campaign.basing?.orders?.some(o => mine(o) && o.host) ||
    wings.some(w => w.baseId?.startsWith("carrier:")));
  const stations = new Map(external ? airBasePlan(world, { player, date, chart, naval }).bases
    .filter(b => b.host || b.source === "carrier").map(b => [b.id, b]) : []);
  const baseAt = (point, name, station) => {
    if (!position(point) || (!station && chart?.holds && chart.holds(player, point.lng, point.lat) !== true)) return null;
    const id = "base:" + key + ":" + point.lng + "," + point.lat;
    if (!bases.has(id)) bases.set(id, { id, lng: point.lng, lat: point.lat, reach, name: name || "",
      ready: null, assigned: 0, flown: 0 });
    return bases.get(id);
  };
  if (seat && total !== 0 && ((!units.length && !wings.some(w => !w.delivery)) || (aid && !wings.some(w => w.delivery)))) {
    baseAt(seat, seat.name);
  }
  for (const unit of units) if (unit.status !== "defeated" && unit.strength > 0) baseAt(unit, unit.name);
  let counted = 0, reported = 0, assigned = 0, flown = 0;
  let weather = false;
  for (const wing of wings) {
    const unit = !wing.arm ? byId.get(wing.id) : null;
    if (!wing.arm && (!unit || unit.status === "defeated" || !(unit.strength > 0))) continue;
    const point = typeof wing.baseId === "string" ? (wing.baseId ? wing : null) : unit || wing;
    const name = unit?.name || (seat && seat.lng === wing.lng && seat.lat === wing.lat ? seat.name : "");
    const station = stations.get(wing.baseId);
    const base = wing.strength > 0 ? baseAt(station ?? point, station?.name || name, station) : null;
    if (!current || wing.aircraft == null || wing.ready == null || (!wing.delivery && rule.aircraft == null)) continue;
    if (unit && ((!wing.baseId && (unit.lng !== wing.lng || unit.lat !== wing.lat)) || Math.round(wing.strength) !== unit.strength)) continue;
    const available = wing.strength > 0 && unit?.status !== "pending" && wing.reason !== "grounded" && wing.baseId !== "" ? wing.ready : 0;
    reported += wing.aircraft;
    counted += available;
    if (base) base.ready = (base.ready ?? 0) + available;
    if (wing.mission !== "patrol") continue;
    const tasked = Math.min(available, wing.assigned, 2 - assigned);
    const flew = Math.min(tasked, wing.flown);
    assigned += tasked;
    flown += flew;
    weather ||= tasked > 0 && wing.reason === "weather";
    if (base) {
      if (ordered) base.assigned += tasked;
      base.flown += flew;
    }
  }
  const groundedAll = total === 0 || !rule.airEffect ||
    (current && wings.length > 0 && wings.every(w => !w.strength) && units.every(u => !u.strength || u.status === "defeated"));
  const ready = total == null ? null : groundedAll ? 0 : reported === total ? Math.min(total, counted) : null;
  const reason = unavailable ? "unavailable" : atWar ? "war" : total == null ? "unknown" :
    !total ? "empty" : ready === 0 ? "grounded" : "";
  return { ordered, eligible: !reason, reason, total, ready, grounded: ready == null ? null : total - ready,
    assigned: ordered ? assigned : 0, flown, asOf: current && (reported > 0 || ready === 0) ? date : "",
    reach, bases: [...bases.values()], weather, deliveredOnly: rule.aircraft == null && delivered > 0 };
}

export function applyHomeAir(world, op, context = {}) {
  const player = typeof context.player === "string" ? context.player.trim() : "";
  if (op?.op !== "homeair" || typeof op.patrol !== "boolean" || !player || !isCanonicalGameDate(context.date)) {
    return { error: "Choose an air patrol order." };
  }
  const view = homeAirView(world, context);
  if (!view.eligible && (op.patrol || !view.ordered)) {
    return { error: view.reason === "war" ? "Wartime air orders take priority." : "No aircraft are available for patrol." };
  }
  const campaign = normalizeAirCampaign(world?.airCampaign);
  const patrols = list(campaign.patrols).filter(row => fold(row.owner) !== fold(player));
  if (op.patrol) patrols.push({ owner: player });
  const airCampaign = normalizeAirCampaign({ ...campaign, patrols });
  if ((airCampaign.patrols?.length ?? 0) !== patrols.length) return { error: "No further patrol orders fit in this campaign." };
  return { world: { ...world, airCampaign } };
}
