/*! erafield | Country military overview. AGPL-3.0-or-later (see LICENSE). */
import { training } from "./formationRoster.js";
import { decodeTroops } from "./fronts/codec.js";
import { availableReserveMen } from "./fronts/engine.js";
import { personnelOfFormation, validPersonnel } from "./fronts/formationPersonnel.js";
import { nationalEquipment } from "./nationalEquipment.js";
import { militaryCalendar, applyMilitaryRatingEffects } from "./militaryModifiers.js";
import { readStocks } from "./fronts/airInventory.js";
import { menPerFormation } from "./fronts/manpower.js";
import { recruitOf, trainingOf } from "./fronts/recruitment.js";
import { isCanonicalGameDate } from "./gameDates.js";
import { militaryProfile, peopleFor } from "./militaryPower.js";
import { militaryLookup, militaryReadinessOf } from "./militaryStats.js";
import { availableSlots, normalizeRosters } from "./nationalRoster.js";
import { fleetRegistry } from "./naval/fleetRegistry.js";
import { resolvePolityIdentity } from "./polityIdentity.js";
import { eraOf } from "./unitMotion.js";
import { LAND_UNIT_TYPES } from "./unitTypes.js";
import { warCapabilitiesOf, warSettingsOf } from "./warSettings.js";

const rows = value => Array.isArray(value) ? value : [];
const fold = value => String(value ?? "").trim().toLowerCase();

function identity(world, token) {
  const name = typeof token === "string" ? token.trim() : "";
  if (!name) return "";
  if (Object.hasOwn(world.polityOverrides ?? {}, name) || Object.hasOwn(world.groups ?? {}, name)) return name;
  const match = resolvePolityIdentity(name, world, {
    allowMapRefs: false, allowStockBase: !world.customRegions, allowUnknown: false,
  });
  if (match.resolved) return match.resolved;
  return match.status === "unresolved" && !match.candidates.length ? name : "";
}

// The front owns its live counter (including its losses). The corresponding
// map marker can be stale, even when the counter was destroyed this turn.
function landForces(world, owns, date, standard) {
  const units = new Map(), committed = new Set();
  for (const unit of rows(world.units)) {
    if (unit?.id) units.set(unit.id, units.has(unit.id) ? null : unit);
  }
  let formations = 0, trainingFormations = 0, mapFormations = 0, personnel = 0;
  const known = Array.isArray(world.units) || Array.isArray(world.battlefields);
  let sized = true;
  function add(strength, men, preparing) {
    formations++;
    if (preparing) trainingFormations++;
    if (men > 0) personnel += men * Math.min(100, strength) / 100;
    else sized = false;
  }
  for (const front of rows(world.battlefields)) {
    if (!front || front.status === "closed") continue;
    const named = [new Map(), new Map()];
    for (const entry of rows(front.named)) {
      if (!entry?.unitId || (entry.s !== 0 && entry.s !== 1)) continue;
      named[entry.s].set(entry.i, committed.has(entry.unitId) ? null : entry);
      committed.add(entry.unitId);
    }
    for (const side of [0, 1]) {
      const recruits = front.brief?.carry?.recruits?.[side];
      decodeTroops(front.troops?.[side]).forEach((troop, index) => {
        const name = named[side].get(index);
        if (name === null || troop.strength <= 0 || !owns(name?.sender || front.sides?.[side]?.[troop.owner])) return;
        const unit = units.get(name?.unitId);
        const men = validPersonnel(name?.personnel) ? name.personnel : personnelOfFormation(unit) ?? standard;
        const recruit = recruitOf(recruits?.[index], troop.kind);
        add(troop.strength, men, recruit && trainingOf(recruit, date).days > 0);
      });
    }
  }
  for (const [id, unit] of units) {
    if (!unit || committed.has(id) || unit.committedTo || !owns(unit.ownerCode ?? unit.owner)
        || !LAND_UNIT_TYPES.includes(unit.type) || unit.covert || unit.storyVessel || unit.pending
        || unit.status === "pending" || unit.status === "defeated") continue;
    const strength = unit.strength ?? 100;
    if (!Number.isFinite(strength) || strength <= 0) continue;
    mapFormations++;
    add(strength, personnelOfFormation(unit) ?? (unit.frontService ? standard : null), training(unit, date));
  }
  return {
    formations: known ? formations : null,
    mapFormations: Array.isArray(world.units) ? mapFormations : null,
    trainingFormations: known && date ? trainingFormations : null,
    readyFormations: known && date ? formations - trainingFormations : null,
    personnel: known && sized ? Math.round(personnel) : null,
  };
}

// Aircraft are a national inventory, not the sum of last turn's wing assignments.
function aircraftOf(world, country, date) {
  const count = date ? warCapabilitiesOf(world, date, country).aircraft : null;
  if (count == null) return null;
  const stock = readStocks(world.airCampaign?.stocks).get(fold(country));
  return Math.max(0, count - (stock?.lost ?? 0)) + Math.max(0, (stock?.delivered ?? 0) - (stock?.aidLost ?? 0));
}

function forcesOf(world, country, date, lookup, actor, startDate, round) {
  const key = fold(country);
  const display = world.polityOverrides?.[country]?.name;
  const alternate = display && display !== country && identity(world, display) === country ? fold(display) : key;
  const owns = value => fold(value) === key || fold(value) === alternate;
  const rules = warSettingsOf(world);
  const standard = (rules.mechanics.military && lookup(country)?.menPerCounter)
    || rules.menPerCounter || (date || rules.era != null ? menPerFormation(eraOf(date, rules.era)) : null);
  const nationalRosters = normalizeRosters(world.nationalRosters);
  const roster = nationalRosters.find(row => owns(row.country));
  const noRoster = Array.isArray(world.nationalRosters) && !world.nationalRosters.some(row => owns(row?.country));
  const reserve = date && peopleFor(world, actor) > 0 ? availableReserveMen({
    fromDate: date, landSeed: true, mechanics: rules.mechanics, era: rules.era,
    menEach: rules.menPerCounter, manpowerShare: rules.manpowerShare,
    nationalRosters, battlefields: world.battlefields, units: world.units,
    peopleOf: name => peopleFor(world, name), militaryOf: lookup,
  }, actor) : null;
  const equipment = nationalEquipment(world, { country, date, startDate, round, alias: alternate });
  return {
    ...landForces(world, owns, date, standard),
    reserveMen: Number.isFinite(reserve) ? reserve : null,
    standingRemaining: roster ? roster.count - roster.used : noRoster ? 0 : null,
    standingReady: roster && date ? availableSlots(roster, date) : noRoster ? 0 : null,
    equipment,
    aircraft: aircraftOf(world, actor, date),
    fleets: Array.isArray(world.units) ? fleetRegistry(world.units, { includeCommitted: true })
      .filter(unit => !unit.covert && owns(unit.ownerCode)).length : null,
  };
}

// Legacy worlds can key their population and military sheets by display name
// while their polity registry uses a stable code. Prefer the stable sheet and
// never borrow a display sheet claimed by another country.
function ratingSheets(world) {
  const sheets = world.countryStats ?? {};
  let resolved = sheets;
  for (const [country, polity] of Object.entries(world.polityOverrides ?? {})) {
    const name = polity?.name;
    if (!name || Object.hasOwn(sheets, country) || !Object.hasOwn(sheets, name)) continue;
    if (identity(world, name) !== country) continue;
    if (resolved === sheets) resolved = { ...sheets };
    Object.defineProperty(resolved, country, { value: sheets[name], enumerable: true });
  }
  return resolved;
}

// A scoring input only. Never hand this shallow view to a client as a redacted world.
export const publicMilitaryWorld = (world = {}) => ({
  ...world, countryStats: ratingSheets(world), warResources: undefined, blockades: undefined,
});

// Resolve temporary ratings on read. Editor changes and permanent gains
// always write to the underlying figures. Reuse one calendar per ranking.
export function datedMilitaryLookup(world, date, startDate, raw = militaryLookup(world), calendar = militaryCalendar(world, startDate)) {
  if (!isCanonicalGameDate(date)) return raw;
  // Guests receive only the net change to each foreign country's public
  // ratings on the published date. Never feed projected data into combat.
  const rules = world?.warSettings;
  const published = rules?.projectedMilitaryEffectsDate === date && rules.projectedMilitaryEffects;
  if (!rules?.militaryModifiers?.length && !published) return raw;
  return name => {
    const effects = published && Object.hasOwn(published, name) ? published[name] : calendar.effects(name, date);
    return applyMilitaryRatingEffects(raw(name), effects);
  };
}

// Without a viewer, provide only public ratings. Strip resources before
// scoring as well as after, so even ordering public rows cannot reveal supply.
// "Ready" below means trained, not idle. Uncalled formations are separate.
export function militaryOverview(world, name, { date, startDate, round, viewer, omniscient = false } = {}) {
  const country = identity(world, name);
  const visible = Boolean(country) && (omniscient === true || identity(world, viewer) === country);
  const ratings = publicMilitaryWorld(world);
  const raw = militaryLookup(ratings);
  const calendar = militaryCalendar(ratings, startDate);
  const lookup = datedMilitaryLookup(ratings, date, startDate, raw, calendar);
  const profile = militaryProfile(ratings, country, { lookup, middle: 0 });
  const actor = ratings.countryStats !== world.countryStats && Object.hasOwn(ratings.countryStats, country) && !Object.hasOwn(world.countryStats ?? {}, country)
    ? world.polityOverrides[country].name : country;
  if (visible && profile.supplied) {
    // The economic readout is private. Keep the public potential comparable
    // across countries even while the owner's operational supply is depleted.
    const actual = militaryProfile(world, actor, { lookup });
    profile.own.resources = actual.own.resources;
    profile.figures.resources = actual.figures.resources;
    profile.factors.resources = actual.factors.resources;
    profile.refill = actual.refill;
  } else {
    delete profile.own.resources;
    delete profile.figures.resources;
    delete profile.factors.resources;
    profile.refill = null;
  }
  const modifiers = visible ? calendar.active(country, date) : [];
  const base = modifiers.length ? militaryProfile(ratings, country, { lookup: raw, middle: 0 }) : null;
  if (base) {
    // When a modifier uses the scenario's common starting value retain the default mark.
    for (const key of ["land", "air", "sea", "quality", "technology"]) profile.own[key] = base.own[key];
  }
  return {
    country, profile, readiness: militaryReadinessOf(world, country, lookup),
    ...(base && { modifiers, effects: calendar.effects(country, date), baselinePower: base.power,
      baseline: { ...base.figures, readiness: militaryReadinessOf(ratings, country, raw) } }),
    forces: visible ? forcesOf(world, country, isCanonicalGameDate(date) ? date : null, lookup, actor, startDate, round) : null,
  };
}
