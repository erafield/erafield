// Renderer-owned layers only. Boundaries are modern reference geometry.
// The simulation and editor never consume them as scenario features.
export const boundaryLevels = [
  { level: 1, zoom: 0, width: 2.4 },
  { level: 2, zoom: 0, width: 2.2 },
  { level: 3, zoom: 4, width: 1.9, dash: [7, 2] },
  { level: 4, zoom: 5, width: 1.7, dash: [6, 2] },
  { level: 5, zoom: 6, width: 1.6, dash: [5, 2] },
  { level: 6, zoom: 7, width: 1.5, dash: [3, 2] },
];

export function administrativeLines(palette, source) {
  return boundaryLevels.map(({ level, zoom, width, dash }) => ({
    id: "ef-admin-" + level, type: "line", source, "source-layer": "boundary", minzoom: zoom,
    filter: ["all", ["==", ["geometry-type"], "LineString"],
      ["==", ["to-number", ["get", "admin_level"], 0], level],
      ["!=", ["to-number", ["get", "maritime"], 0], 1]],
    paint: {
      "line-color": palette.border, "line-width": width, "line-opacity": 0.9,
      ...(dash ? { "line-dasharray": dash } : {}),
    },
  })).reverse();
}

const link = (url, label) => '<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + label + '</a>';
export const satelliteSources = [
  { id: "ef-earth", path: "earth/{z}/{x}/{y}.jpg", minzoom: 0, maxzoom: 8,
    attribution: link("https://earthobservatory.nasa.gov/features/BlueMarble", "NASA Blue Marble / GIBS") },
  { id: "ef-detail", path: "detail/{z}/{x}/{y}.png", minzoom: 8, maxzoom: 14, bounds: [-180, -60, 180, 83],
    attribution: link("https://esa-worldcover.org/en/data-access", "© ESA WorldCover project 2021") +
      " / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium · " +
      link("https://creativecommons.org/licenses/by/4.0/", "CC BY 4.0") },
];

export function satelliteStyle(palette, protocol, detail = true) {
  if (!palette?.satellite || !/^efatlas[0-9]+$/.test(protocol)) throw Error("Invalid satellite style");
  const sources = {}, layers = [];
  for (const { id, path, minzoom, maxzoom, bounds, attribution } of satelliteSources.slice(0, detail ? 2 : 1)) {
    sources[id] = {
      type: "raster", tileSize: 256, tiles: [protocol + "://satellite/" + path],
      minzoom, maxzoom, ...(bounds ? { bounds } : {}), attribution: attribution + (palette.dark ? " (darkened)" : ""),
    };
    layers.push({ id, type: "raster", source: id, minzoom: Math.max(0, minzoom - 1),
      paint: palette.dark ? { "raster-brightness-max": 0.56, "raster-saturation": -0.3 } : {} });
  }
  return { version: 8, sources, layers };
}

// Raster sources round to the nearest zoom. Limit diagnostics to the current
// view so an old gap cannot follow the player across the world.
export function createDetailCoverage(report) {
  const { minzoom, maxzoom } = satelliteSources.find(source => source.id === "ef-detail");
  const missing = new Set();
  return {
    missing(path) {
      if (!missing.size) report(true);
      missing.add(path);
    },
    loaded(path) {
      if (missing.delete(path) && !missing.size) report(false);
    },
    check(map) {
      if (!missing.size || !map) return;
      const visible = new Set(map.coveringTiles({ minzoom, maxzoom, tileSize: 256, roundZoom: true })
        .map(({ canonical: { z, x, y } }) => "satellite/detail/" + [z, x, y].join("/") + ".png"));
      for (const path of missing) if (!visible.has(path)) missing.delete(path);
      if (!missing.size) report(false);
    },
  };
}
