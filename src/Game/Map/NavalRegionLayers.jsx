/*! erafield | Naval chart layers. AGPL-3.0-or-later. */
import React, { useEffect } from "react";
import { Layer, Source, useMap } from "react-map-gl/maplibre";
import { enforceMapLayerOrder } from "./mapLayerOrder.js";
import { useWarRoom } from "./warRoomStore.js";

export function NavalRegionLayers() {
  const { current } = useMap();
  const data = useWarRoom(s => s.fleets && !s.draft && !s.aircraft && !s.supply ? s.seaRegions : null);
  useEffect(() => {
    if (!data) return;
    const map = current?.getMap?.() ?? current;
    if (!map?.getStyle) return;
    try { enforceMapLayerOrder(map); } catch { /* a replacement style is loading */ }
  }, [data, current]);
  if (!data?.features.length) return null;
  return (
    <Source id="naval-control" type="geojson" data={data}>
      <Layer id="naval-region-fill" type="fill" filter={["==", ["get", "part"], "fill"]}
        paint={{ "fill-color": ["get", "colour"], "fill-opacity": .38, "fill-antialias": false }} />
      <Layer id="naval-region-glow" type="line" filter={["==", ["get", "part"], "edge"]}
        layout={{ "line-cap": "round" }}
        paint={{ "line-color": ["get", "colour"], "line-width": 9, "line-blur": 6, "line-opacity": .42 }} />
      <Layer id="naval-region-edge" type="line" filter={["==", ["get", "part"], "edge"]}
        layout={{ "line-cap": "round" }}
        paint={{ "line-color": ["get", "colour"], "line-width": 1.8, "line-opacity": .86 }} />
    </Source>
  );
}
