import VectorTileLayer from "ol/layer/VectorTile.js";
import VectorTileSource from "ol/source/VectorTile.js";
import MVT from "ol/format/MVT.js";
import { Fill, Stroke, Style, Text } from "ol/style.js";
import { credit, streetGrid, streetPack, streetTile, streetVersion } from "./streetAtlas.js";

const line = (color, width, lineDash) => new Style({ stroke: new Stroke({ color, width, lineDash }) });
const styles = {
  boundary: line("#8d517b", 1.8, [6, 3]),
  transportation: line("#d69442", 1.5),
  waterway: line("#58a1cc", 1.5),
  water: new Style({ fill: new Fill({ color: "#a6d4e5" }) }),
  park: new Style({ fill: new Fill({ color: "#c5dcba" }) }),
  building: new Style({ fill: new Fill({ color: "#d8cec1" }) }),
};
function referenceStyle(feature, resolution) {
  const layer = feature.get("layer");
  if (Object.hasOwn(styles, layer)) return styles[layer];
  if (layer !== "place" && !(layer === "transportation_name" && resolution < 20)) return;
  const name = feature.get("name");
  if (typeof name !== "string" || !name) return;
  return new Style({ text: new Text({
    text: name, placement: layer === "place" ? "point" : "line",
    font: "12px sans-serif", fill: new Fill({ color: "#172d36" }),
    stroke: new Stroke({ color: "#fff", width: 3 }),
  }) });
}

export function mountStreetLayer(map, offline, report) {
  const group = new AbortController();
  const { signal } = group;
  let layer;
  const unavailable = () => {
    if (!signal.aborted) report(offline ? "No saved streets here at this zoom. Return to the downloaded area."
      : "Streets unavailable. Check your connection or use a saved area.");
  };
  report("Loading streets...");
  async function start() {
    const pack = offline ? await streetPack(null, signal) : null;
    if (offline && !(pack?.tiles instanceof Map)) {
      if (!signal.aborted) report("No saved area found. Download an area while online first.");
      return;
    }
    const version = offline ? pack.version : await streetVersion(signal);
    if (signal.aborted) return;
    const source = new VectorTileSource({
      format: new MVT(), tileGrid: streetGrid, attributions: credit, attributionsCollapsible: false,
      url: "street/{z}/{x}/{y}", wrapX: true,
      tileLoadFunction(tile, url) {
        tile.setLoader(async (extent, resolution, projection) => {
          try {
            const key = url.slice("street/".length);
            const bytes = offline ? pack.tiles.get(key) : await streetTile(version, key, signal);
            if (signal.aborted) return;
            if (!bytes) throw Error("Outside area");
            tile.setFeatures(tile.getFormat().readFeatures(bytes, { extent, featureProjection: projection }));
          } catch {
            if (!signal.aborted) { tile.onError(); unavailable(); }
          }
        });
      },
    });
    source.on("tileloadend", () => {
      if (!signal.aborted) report(offline ? "Saved streets" : "Live streets");
    });
    // The local relief stays underneath if a tile fails or is outside the pack.
    layer = new VectorTileLayer({ source, style: referenceStyle, declutter: true, zIndex: 11, opacity: 0.85 });
    map.addLayer(layer);
  }
  start().catch(unavailable);
  return () => {
    group.abort();
    if (layer) { map.removeLayer(layer); layer.getSource().dispose(); layer.dispose(); }
  };
}
