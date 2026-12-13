/*! Open Historia — territory outlines for force-posture prompts © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Where a point is, politically: which polity's territory it sits inside, and how
// far it is from whose border. This is what lets the advisor answer "Russian
// units are getting very close to Ukraine's border" instead of being handed bare
// coordinates and asked to do geography in its head.
//
// The runtime layer has no geometry at all — loadRegionCatalog (assets.js) yields
// {id, name, country, countryCode} and nothing else — which is why the spawn gate
// in gameState.js works off point footprints. Here in the AI layer we CAN reach
// the tiles, so we do: the same z0 overview tile loadRegionCatalog already fetches
// and memoizes, decoded once more for its ring vertices. A world that draws its
// own regions is measured against its own regions GeoJSON instead, never the
// stock tile (forcePosture.js selectTerritoryOutlines).
//
// z0 geometry is coarse — tens of km. That is fine for advisory prose ("about
// 90 km from the border") and would not be fine for anything mechanical. Nothing
// mechanical uses it.

import { JSON_URLS, readJson } from "../../runtime/assets.js";
import { createTerritoryIndex, outlinesFromGeojson } from "./forcePosture.js";

// The scenario's own regions GeoJSON, as the map already parsed it (shared, not
// cloned), turned into outlines once per parsed file: a new file after a
// Workshop save is a new object and gets its own entry.
const scenarioOutlinesByFile = new WeakMap();
const loadScenarioOutlines = async () => {
  const geojson = await readJson(JSON_URLS.regionsGeojson, { defaultValue: null, clone: false }).catch(() => null);
  if (!geojson || typeof geojson !== "object") return null;
  if (!scenarioOutlinesByFile.has(geojson)) scenarioOutlinesByFile.set(geojson, outlinesFromGeojson(geojson));
  return scenarioOutlinesByFile.get(geojson);
};

/**
 * Load the region outlines the map draws (selectTerritoryOutlines) and hand them
 * to createTerritoryIndex.
 *
 * Split that way on purpose: everything here is file and PMTiles plumbing that
 * cannot run without the map binaries, while the geometry that answers "whose
 * territory, how far from whose border" lives in forcePosture.js and is
 * unit-tested there. Returns null when the geometry is unavailable, and
 * buildForcePostureText simply drops the place clauses rather than failing.
 */
export const buildTerritoryIndex = async (world, { owners = [] } = {}) =>
  createTerritoryIndex(
    await loadScenarioOutlines(),
    world,
    { owners },
  );
