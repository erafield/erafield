// OpenFreeMap's live Liberty, Bright and Dark vector paint. Keep remote URLs,
// modern administrative lines and settlement labels out of the scenario.
import { validateStyleMin } from "@maplibre/maplibre-gl-style-spec";

export const STREAM_STYLES = [
  { id: "liberty", label: "Cartographic", land: "#f8f4f0", water: "#9fc9df", park: "#b9d8ae", road: "#e5aa72" },
  { id: "bright", label: "Bright", land: "#f8f4f0", water: "#a1cbec", park: "#c6e8aa", road: "#f29184" },
  { id: "dark", label: "Dark", land: "#15191d", water: "#293c4a", park: "#263832", road: "#888f99" },
];
export const streamChoice = value => STREAM_STYLES.some(item => item.id === value) ? value : "";
export const STREAM_SOURCE = "ef-cartography";
const drawn = new Set(["landcover", "landuse", "park", "water", "waterway", "aeroway", "transportation", "building"]);

// The game owns borders, markers and city names. Never import an external
// source, font URL, sprite, terrain, arbitrary layer ID or executable markup.
function adapted(layer, index) {
  const { type, filter, minzoom, maxzoom, paint, layout } = layer;
  const id = "ef-base-" + index;
  if (type === "background") return { id, type, paint: { "background-color": paint["background-color"] } };
  const sourceLayer = layer["source-layer"];
  if (!["fill", "line"].includes(type) || layer.source !== "openmaptiles" || !drawn.has(sourceLayer)) return null;
  if (paint?.[type + "-pattern"]) return null;
  const result = { id, type, source: STREAM_SOURCE, "source-layer": sourceLayer, paint: paint || {} };
  if (layout) result.layout = layout;
  if (filter) result.filter = filter;
  if (minzoom != null) result.minzoom = minzoom;
  if (maxzoom != null) result.maxzoom = maxzoom;
  return result;
}

function buildings(dark) {
  return {
    id: "ef-3d-buildings", type: "fill-extrusion", source: STREAM_SOURCE, "source-layer": "building",
    minzoom: 14, filter: ["!=", ["get", "hide_3d"], true],
    paint: {
      "fill-extrusion-color": dark ? "#596777" : "#dfd6c6",
      "fill-extrusion-opacity": 0.88,
      "fill-extrusion-height": ["interpolate", ["linear"], ["zoom"], 14, 0, 15, ["max", 0, ["to-number", ["get", "render_height"], 3]]],
      "fill-extrusion-base": ["interpolate", ["linear"], ["zoom"], 14, 0, 15, ["max", 0, ["to-number", ["get", "render_min_height"], 0]]],
    },
  };
}

function streetNames(dark) {
  return {
    id: "ef-street-names", type: "symbol", source: STREAM_SOURCE, "source-layer": "transportation_name",
    minzoom: 13, filter: ["has", "name"],
    layout: {
      "symbol-placement": "line", "symbol-spacing": 360, "text-field": ["get", "name"],
      "text-font": ["Segoe UI", "sans-serif"], "text-size": 12,
    },
    paint: {
      "text-color": dark ? "#d1dae0" : "#454745",
      "text-halo-color": dark ? "#11171b" : "#fffaf2", "text-halo-width": 1.3,
    },
  };
}

export function streamedStyle(data, choice, threeD, protocol) {
  if (!streamChoice(choice) || !/^[0-9]{8}_[0-9]{6}_pt$/.test(data.version) ||
      !/^efatlas[0-9]+$/.test(protocol) || !Array.isArray(data.layers) || data.layers.length > 256)
    throw Error("Unsupported cartography");
  const layers = data.layers.map(adapted).filter(Boolean);
  for (const required of ["water", "transportation", "building"]) {
    if (!layers.some(layer => layer["source-layer"] === required)) throw Error("Incomplete cartography");
  }
  if (threeD) layers.push(buildings(choice === "dark"));
  layers.push(streetNames(choice === "dark"));
  const style = {
    version: 8,
    sources: {
      [STREAM_SOURCE]: {
        type: "vector", tiles: [protocol + "://tile/" + data.version + "/{z}/{x}/{y}.pbf"],
        minzoom: 0, maxzoom: 14,
        attribution: '<a href="https://openfreemap.org/" target="_blank" rel="noopener noreferrer">OpenFreeMap</a> · <a href="https://openmaptiles.org/" target="_blank" rel="noopener noreferrer">© OpenMapTiles</a> · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a>',
      },
    },
    layers,
  };
  const errors = validateStyleMin(style);
  if (errors.length) throw Error(errors[0].message);
  return style;
}
