/*! erafield | Daily basing and availability. AGPL-3.0-or-later (see LICENSE). */
import { defenceRights } from "../defenceAgreements.js";
import { regionLocatorOf } from "../regionLocator.js";
import { waterTypeIds } from "../regionTypes.js";
import { airBasePlan, indexAirCities } from "./airBases.js";
import { airPosition, baseId, baseText, damageAirBase, readPatrol } from "./airBasesConfig.js";

// Saved locations are last-day observations. Re-evaluate the current order,
// ownership, capacity and wear before granting a single sortie the next day.
export function wingBasing(wing) {
  if (typeof wing?.baseId !== "string") return {};
  const name = baseText(wing.name);
  const patrol = readPatrol(wing.patrol);
  return {
    baseId: baseId(wing.baseId),
    ...(name ? { name } : {}),
    ...(["auto", "fighter", "bomber", "support", "recon"].includes(wing.role) ? { role: wing.role } : {}),
    ...(Number.isInteger(wing.reach) && wing.reach >= 0 && wing.reach <= 10000 ? { reach: wing.reach } : {}),
    ...(Number.isFinite(wing.readiness) && wing.readiness >= 0 && wing.readiness <= 100 ? { readiness: wing.readiness } : {}),
    ...(wing.manual === true ? { manual: true } : {}),
    ...(patrol ? { patrol } : {}),
  };
}

// A map can contain thousands of towns. Cache the static region lookup per
// coordinate for this run, never the controller (territory can change daily).
export function airCharts(run) {
  const { map, regionTypes } = run.input;
  if (!run.airChart) {
    const cities = Array.isArray(map?.cities) ? map.cities : [];
    const regions = run.airFieldRegions ??= new Map(run.input.airRegions ?? []);
    const chart = { cities };
    if (map?.regions?.length || regions.size) {
      let locate;
      chart.controllerOf = (lng, lat, transient = false) => {
        const key = lng + "," + lat;
        if (!regions.has(key) && map?.regions?.length) {
          locate ??= regionLocatorOf(map.regions, { water: waterTypeIds(regionTypes), flat: map.flat === true });
          const region = locate(lng, lat);
          if (transient) return region ? run.controllerOf(region) : "";
          regions.set(key, region);
        }
        const id = regions.get(key);
        return id ? run.controllerOf(id) : "";
      };
    }
    run.airChart = chart;
  }
  // A staff rehearsal has its own territory overlay. Only its setController
  // can change ownership during the trial, so reuse the grouping until then.
  // Live days and external callers still consult the current map every day.
  if (run.airCityIndex !== undefined) return run.airCityIndex ??= indexAirCities(run.airChart);
  return indexAirCities(run.airChart);
}

function strikeFields(run, plan, day) {
  if (day !== 1 || !run.input.airFieldHits?.length) return false;
  let changed = false;
  for (const hit of run.input.airFieldHits) {
    if (!(hit.power > 0) || !airPosition(hit)) continue;
    const field = plan.bases.find(b => !b.host && b.condition > 0 && (hit.kind === "structure"
      ? b.source === "marker" && b.id === "marker:" + hit.marker
      : hit.kind === "city" && b.source === "city" && Math.abs(b.lng - hit.lng) < .0001 && Math.abs(b.lat - hit.lat) < .0001));
    if (!field) continue;
    const damage = hit.kind === "city" ? Math.min(25, Math.ceil(hit.power / 4))
      : hit.status === "destroyed" ? 100 : hit.status === "damaged" ? Math.max(0, field.condition - 50) : 0;
    if (damage > 0) {
      run.airBasing = damageAirBase(run.airBasing, field, damage);
      changed = true;
    }
  }
  return changed;
}

export function assignAirfields(run, nation, day, chart, reach, ownReach) {
  const { owner, wings, rule } = nation;
  const { units, warSettings, airMarkers, map } = run.input;
  // Legacy headless callers provide no map or basing and use their own wing origins.
  if (!map && !airMarkers?.length && !warSettings?.airBases && !run.airBasing && !run.airChart?.controllerOf) return;
  const world = { units, markers: airMarkers, warSettings, airCampaign: { basing: run.airBasing },
    agreements: run.input.agreements, wars: run.airWars, navalRefits: run.input.navalRefits };
  const options = { player: owner, chart, wings, date: run.dateOf(day), reach, map,
    decks: run.airDecks, naval: run.input.navalEnabled !== false };
  let plan = airBasePlan(world, options);
  if (plan.legacy) return;
  if (strikeFields(run, plan, day)) {
    world.airCampaign.basing = run.airBasing;
    plan = airBasePlan(world, options);
  }
  for (const [i, wing] of wings.entries()) {
    const resolved = plan.wings[i];
    delete wing.patrol;
    delete wing.manual;
    delete wing.host;
    delete wing.fleetId;
    delete wing.defensiveOnly;
    if (resolved?.id !== wing.id) {
      wing.baseId = "";
      if (wing.stock) wing.ready = 0;
      wing.effect = 0;
      continue;
    }
    Object.assign(wing, wingBasing(resolved));
    if (resolved.host) Object.assign(wing, { host: resolved.host, defensiveOnly: resolved.defensiveOnly });
    if (resolved.fleetId) wing.fleetId = resolved.fleetId;
    if (wing.baseId && airPosition(resolved)) {
      wing.lng = resolved.lng;
      wing.lat = resolved.lat;
    }
    if (wing.own && !reach && !wing.reach) wing.reach = ownReach;
    const held = wing.patrol && chart?.controllerOf?.(wing.patrol.lng, wing.patrol.lat);
    const local = held && held.toLowerCase() === owner.toLowerCase();
    wing.blocked = resolved.blocked || !!(held && !local && (wing.defensiveOnly || !nation.allowed.has(held.toLowerCase()))
      && !defenceRights(world, owner, held, options.date).air);
    wing.airRule = plan.rule;
    if (wing.stock) {
      wing.ready = Math.min(wing.ready, resolved.ready);
      wing.effect = rule.airEffect * Math.min(1, wing.ready / 12);
    } else {
      wing.effect = resolved.ready ? rule.airEffect * resolved.readiness / 100 : 0;
    }
  }
}
