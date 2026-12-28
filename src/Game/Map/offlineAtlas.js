import { administrativeLines } from "./atlasLayers.js";
import { isReferenceStyle, streamPalette } from "./streamPalettes.js";

const base = import.meta.env?.BASE_URL || "/";
export const overviewUrl = satellite => new URL(
  base.replace(/\/?$/, "/") + "offline-atlas/" + (satellite ? "earth" : "streets") + ".pmtiles",
  window.location.href,
).href;

export const earthCredit = '<a href="https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/">NASA Earth Observatory · Blue Marble (July 2004)</a>';
export const streetCredit = '<a href="https://openfreemap.org/">OpenFreeMap</a> · <a href="https://openmaptiles.org/">OpenMapTiles</a> · <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>';

// Fixed local sources. The style contains no online URL until the player
// enables a compatible provider. Political borders remain separate.
export function overviewStyle(id, url) {
  if (!isReferenceStyle(id)) throw Error("Unknown offline map");
  const p = streamPalette(id);
  const source = "ef-overview";
  const archive = "pmtiles://" + (url ?? overviewUrl(p.satellite));
  if (p.satellite) return {
    version: 8,
    sources: { [source]: { type: "raster", url: archive, tileSize: 256, maxzoom: 6, attribution: earthCredit } },
    layers: [{ id: source, source, type: "raster", paint: p.dark
      ? { "raster-brightness-max": 0.56, "raster-saturation": -0.3 } : {} }],
  };
  return {
    version: 8,
    sources: { [source]: { type: "vector", url: archive, maxzoom: 7, attribution: streetCredit } },
    layers: [
      { id: "ef-land", type: "background", paint: { "background-color": p.land } },
      { id: "ef-water", source, type: "fill", "source-layer": "water", paint: { "fill-color": p.water } },
      { id: "ef-rivers", source, type: "line", "source-layer": "waterway", paint: { "line-color": p.water } },
      { id: "ef-roads", source, type: "line", "source-layer": "transportation",
        filter: ["!=", ["get", "class"], "ferry"],
        paint: { "line-color": p.road, "line-width": ["interpolate", ["linear"], ["zoom"], 3, 0.4, 9, 1.6] } },
      ...administrativeLines(p, source).map(layer => ({ ...layer, id: "local-" + layer.id })),
    ],
  };
}

// A retained low-resolution source also fills holes while detail arrives.
// Never put a remote background layer over the local map.
export function withOverview(local, detail) {
  if (!local || !detail) return detail || local;
  const layers = detail.layers.filter(l => l.type !== "background").map(l => ({
    ...l, minzoom: Math.max(l.minzoom || 0, l.type === "raster" ? 6 : 7),
  })).filter(l => l.maxzoom == null || l.minzoom < l.maxzoom);
  return { ...detail, sources: { ...local.sources, ...detail.sources }, layers: [...local.layers, ...layers] };
}
