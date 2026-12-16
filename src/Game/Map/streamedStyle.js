// OpenFreeMap vector paint with optional local palettes. Keep remote URLs,
// modern administrative lines and settlement labels out of the scenario.
import { validateStyleMin } from "@maplibre/maplibre-gl-style-spec";

export const STREAM_STYLES = [
  { id: "liberty", label: "Cartographic", land: "#f8f4f0", water: "#9fc9df", park: "#b9d8ae", road: "#e5aa72" },
  { id: "bright", label: "Bright", land: "#f8f4f0", water: "#a1cbec", park: "#c6e8aa", road: "#f29184" },
  { id: "dark", label: "Dark", dark: true, land: "#15191d", water: "#293c4a", park: "#263832", road: "#888f99" },
  { id: "positron", label: "Positron", land: "#f2f3f0", water: "#c2c8ca", park: "#e6e9e5", road: "#fff", raised: "#d0d3d1" },
  { id: "fiord", label: "Fiord", dark: true, land: "#45516e", water: "#38435c", park: "#4a5c68", road: "#8394bb", raised: "#7684ab" },
  {
    id: "parchment", label: "Parchment", base: "liberty",
    land: "#eedbb3", water: "#82a6a4", park: "#b2b47c", road: "#a64f30",
    ink: "#57371e", minor: "#ffedc8", casing: "#ac875c", block: "#d3b587", raised: "#dbbb88", halo: "#fff0ce",
  },
  {
    id: "blueprint", label: "Blueprint", base: "liberty", dark: true,
    land: "#133962", water: "#081f42", park: "#18516a", road: "#dcfaff",
    ink: "#bcf5ff", minor: "#67b5da", casing: "#1d5d89", block: "#205080", raised: "#4283b4", halo: "#08254a",
  },
];
export const streamPalette = value => STREAM_STYLES.find(item => item.id === value);
export const streamChoice = value => streamPalette(value)?.id ?? "";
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

// Use Liberty's geometry, widths and zoom rules. Only recolor accepted layers.
// Keep road casings distinct from the road surface and leave rail hatching intact.
function recolor(layer, originalId, palette) {
  const { type, paint } = layer;
  const source = layer["source-layer"];
  const name = typeof originalId === "string" ? originalId : "";
  let color = palette.land;
  if (source === "water" || source === "waterway") color = palette.water;
  else if (source === "park" || source === "landcover") color = palette.park;
  else if (source === "landuse") {
    color = ["match", ["get", "class"],
      ["park", "grass", "forest", "cemetery", "recreation_ground"], palette.park,
      ["industrial", "commercial", "retail"], palette.block, palette.land];
  } else if (source === "building") color = type === "line" ? palette.casing : palette.block;
  else if (source === "transportation" || source === "aeroway") {
    if (/casing|hatching/.test(name)) color = palette.casing;
    else if (/rail/.test(name)) color = palette.ink;
    else color = ["match", ["get", "class"],
      ["motorway", "trunk", "primary", "secondary", "tertiary"], palette.road, palette.minor];
  }
  const next = { ...paint, [type + "-color"]: color };
  if (type === "fill" && (source === "building" || "fill-outline-color" in paint))
    next["fill-outline-color"] = source === "building" ? palette.minor : palette.casing;
  return { ...layer, paint: next };
}

function buildings(palette) {
  return {
    id: "ef-3d-buildings", type: "fill-extrusion", source: STREAM_SOURCE, "source-layer": "building",
    minzoom: 14, filter: ["!=", ["get", "hide_3d"], true],
    paint: {
      "fill-extrusion-color": palette.raised ?? (palette.dark ? "#596777" : "#dfd6c6"),
      "fill-extrusion-opacity": 0.88,
      "fill-extrusion-height": ["interpolate", ["linear"], ["zoom"], 14, 0, 15, ["max", 0, ["to-number", ["get", "render_height"], 3]]],
      "fill-extrusion-base": ["interpolate", ["linear"], ["zoom"], 14, 0, 15, ["max", 0, ["to-number", ["get", "render_min_height"], 0]]],
    },
  };
}

function streetNames(palette) {
  return {
    id: "ef-street-names", type: "symbol", source: STREAM_SOURCE, "source-layer": "transportation_name",
    minzoom: 13, filter: ["has", "name"],
    layout: {
      "symbol-placement": "line", "symbol-spacing": 360, "text-field": ["get", "name"],
      "text-font": ["Segoe UI", "sans-serif"], "text-size": 12,
    },
    paint: {
      "text-color": palette.ink ?? (palette.dark ? "#d1dae0" : "#454745"),
      "text-halo-color": palette.halo ?? (palette.dark ? "#11171b" : "#fffaf2"), "text-halo-width": 1.3,
    },
  };
}

export function streamedStyle(data, choice, threeD, protocol) {
  const palette = streamPalette(choice);
  if (!palette || !/^[0-9]{8}_[0-9]{6}_pt$/.test(data.version) ||
      !/^efatlas[0-9]+$/.test(protocol) || !Array.isArray(data.layers) || data.layers.length > 256)
    throw Error("Unsupported cartography");
  const layers = data.layers.map((entry, index) => {
    const layer = adapted(entry, index);
    return layer && palette.base ? recolor(layer, entry.id, palette) : layer;
  }).filter(Boolean);
  for (const required of ["water", "transportation", "building"]) {
    if (!layers.some(layer => layer["source-layer"] === required)) throw Error("Incomplete cartography");
  }
  if (threeD) layers.push(buildings(palette));
  layers.push(streetNames(palette));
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
