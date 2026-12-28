import { getPmtilesArchive } from "../runtime/assets.js";
import { overviewUrl, earthCredit, streetCredit } from "../Game/Map/offlineAtlas.js";
import TileLayer from "ol/layer/Tile.js";
import ImageTile from "ol/source/ImageTile.js";
import { createXYZ } from "ol/tilegrid.js";
import { transformExtent } from "ol/proj.js";
import { boundaryLevels, satelliteSources } from "../Game/Map/atlasLayers.js";
import { streamPalette } from "../Game/Map/streamPalettes.js";
import { request, cachedSatelliteParent } from "../runtime/atlasRequest.js";
import VectorTileLayer from "ol/layer/VectorTile.js";
import VectorTileSource from "ol/source/VectorTile.js";
import MVT from "ol/format/MVT.js";
import { Fill, Stroke, Style, Text } from "ol/style.js";
import { credit, dataCredit, streetGrid, savedStreetTile, streetTile, streetVersion } from "./streetAtlas.js";

const line = (color, width, lineDash) => new Style({ stroke: new Stroke({ color, width, lineDash }) });
export function streetPaint(palette) {
  const edges = new Map(boundaryLevels.map(({ level, zoom, width, dash }) =>
    [level, { resolution: streetGrid.getResolution(zoom), style: line(palette.border, width, dash?.map(value => value * width)) }]));
  const styles = {
    transportation: line(palette.road, 1.6),
    waterway: line(palette.water, 1.5),
    water: new Style({ fill: new Fill({ color: palette.water }) }),
    park: new Style({ fill: new Fill({ color: palette.park }) }),
    building: new Style({ fill: new Fill({ color: palette.block }) }),
  };
  return (feature, resolution) => {
    const layer = feature.get("layer");
    if (layer === "boundary") {
      const edge = edges.get(Number(feature.get("admin_level")));
      if (edge && resolution <= edge.resolution && Number(feature.get("maritime")) !== 1) return edge.style;
      return;
    }
    if (layer === "transportation" && feature.get("class") === "ferry") return;
    if (Object.hasOwn(styles, layer)) return styles[layer];
    if (layer !== "place" && !(layer === "transportation_name" && resolution < 20)) return;
    const name = feature.get("name");
    if (typeof name !== "string" || !name) return;
    return new Style({ text: new Text({
      text: name, placement: layer === "place" ? "point" : "line",
      font: "12px sans-serif", fill: new Fill({ color: palette.ink }),
      stroke: new Stroke({ color: palette.halo, width: 3 }),
    }) });
  };
}

export function mountStreetLayer(map, offline, report, style = "streets", archive = null) {
  const palette = streamPalette(style);
  if (offline === "hybrid") {
    const stopBase = mountStreetLayer(map, "overview", () => {}, style);
    const stopDetail = mountStreetLayer(map, "detail", report, style);
    return () => { stopDetail(); stopBase(); };
  }
  const detail = offline === "detail";
  if (detail) offline = false;
  const overview = offline === "overview" && getPmtilesArchive(overviewUrl(palette.satellite));
  if (palette.satellite) {
    if (overview) return mountSatellite(map, palette, report, overview);
    if (!offline) return mountSatellite(map, palette, report, null, detail);
    return mountSatellite(map, palette, report, getPmtilesArchive(overviewUrl(true)));
  }
  if (overview) archive = {
    name: palette.label, minZoom: 0, maxZoom: 7,
    async read(key, signal) {
      const [z, x, y] = key.split("/").map(Number);
      return (await overview.getZxy(z, x, y, signal))?.data ?? new ArrayBuffer(0);
    },
  };
  if (archive) offline = true;
  const group = new AbortController();
  const { signal } = group;
  let layer;
  const unavailable = () => {
    if (!signal.aborted) report(archive ? "No streets here at this zoom in this archive." : offline ? "No saved streets here at this zoom. Return to the downloaded area."
      : "Streets unavailable. Check your connection or use a saved area.");
  };
  report(detail ? palette.label : "Loading streets...");
  async function start() {
    const version = offline ? null : await streetVersion(signal);
    if (signal.aborted) return;
    const source = new VectorTileSource({
      format: new MVT(), tileGrid: archive ? createXYZ({ tileSize: 512, minZoom: archive.minZoom, maxZoom: archive.maxZoom }) : streetGrid,
      attributions: overview ? streetCredit : archive ? dataCredit : credit, attributionsCollapsible: false,
      url: "street/{z}/{x}/{y}", wrapX: true,
      tileLoadFunction(tile, url) {
        tile.setLoader(async (extent, resolution, projection) => {
          try {
            const key = url.slice("street/".length);
            const bytes = archive ? await archive.read(key, signal)
              : offline ? await savedStreetTile(key, signal) : await streetTile(version, key, signal);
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
      if (!signal.aborted) report(archive ? archive.name : offline ? "Saved streets" : "Live streets");
    });
    // The local relief stays underneath if a tile fails or is outside the pack.
    layer = new VectorTileLayer({ source, style: streetPaint(palette), background: overview ? palette.land : undefined,
      // OL view zoom uses 256px tiles. Do not request a whole high-zoom archive at world scale.
      minZoom: detail ? 7 : archive?.minZoom ? archive.minZoom + 0.5 : undefined,
      declutter: true, zIndex: overview ? 9 : 11, opacity: overview ? 1 : 0.92 });
    map.addLayer(layer);
    if (archive?.minZoom && map.getView().getZoom() <= archive.minZoom + 0.5)
      report("Zoom in to see this local street archive.");
  }
  start().catch(unavailable);
  return () => {
    group.abort();
    if (layer) { map.removeLayer(layer); layer.getSource().dispose(); layer.dispose(); }
  };
}

function mountSatellite(map, palette, report, overview = null, detail = false) {
  const group = new AbortController();
  let failed = false;
  report(detail ? palette.label : "Loading satellite imagery...");
  const sources = overview ? [{ id: "local", minzoom: 0, maxzoom: 6, attribution: earthCredit }] : satelliteSources;
  const layers = sources.map(({ id, path, minzoom, maxzoom, bounds, attribution }) => {
    const source = new ImageTile({
      minZoom: minzoom, maxZoom: maxzoom, tileSize: 256, interpolate: true,
      attributions: attribution + (palette.dark ? " (darkened)" : ""), attributionsCollapsible: false,
      async loader(z, x, y, options) {
        const signal = AbortSignal.any([options.signal, group.signal]);
        const key = path?.replace("{z}", z).replace("{x}", x).replace("{y}", y);
        try {
          const blob = overview
            ? new Blob([(await overview.getZxy(z, x, y, signal)).data], { type: "image/webp" })
            : await (await request("satellite/" + key, signal)).blob();
          const bitmap = await createImageBitmap(blob);
          if (signal.aborted) { bitmap.close(); signal.throwIfAborted(); }
          if (!failed) report(palette.label);
          return bitmap;
        } catch (error) {
          if (!signal.aborted) {
            failed = true;
            if (id === "ef-detail") {
              const parent = await cachedSatelliteParent("satellite/" + key, signal);
              if (parent) {
                report("Showing a less detailed satellite image for part of this view.");
                return createImageBitmap(parent);
              }
            }
            report(id === "ef-detail" ? "Detail unavailable in parts of this view. Showing the global overview underneath."
              : "Satellite overview unavailable. Check your connection.");
          }
          throw error;
        }
      },
    });
    const layer = new TileLayer({ source, zIndex: overview ? 8 : 9, opacity: overview ? 1 : 0.95,
      extent: bounds && transformExtent(bounds, "EPSG:4326", "EPSG:3857"),
      minZoom: Math.max(minzoom - 0.5, detail ? 6 : -1),
    });
    if (palette.dark) {
      layer.on("prerender", ({ context }) => { context.save(); context.filter = "brightness(56%) saturate(70%)"; });
      layer.on("postrender", ({ context }) => context.restore());
    }
    map.addLayer(layer);
    return layer;
  });
  return () => {
    group.abort();
    for (const layer of layers) { map.removeLayer(layer); layer.getSource().dispose(); layer.dispose(); }
  };
}
