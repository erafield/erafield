/*! Open Historia — the war room's planned movements on the map © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The canvas draws every land movement in screen pixels. Deployment areas
// and operation labels stay in the geography layer for map collision handling.

import React, { useEffect, useMemo } from "react";
import { Layer, Source, useMap } from "react-map-gl/maplibre";
import { enforceMapLayerOrder } from "./mapLayerOrder.js";
import { planFeatures } from "./warRoomGeometry.js";
import { useWarRoom } from "./warRoomStore.js";
import { AIR_TINT } from "../GameUI/warAirMission.js";
import { SUPPLY_TINT } from "./warRoomCells.js";
import WarCounters from "./WarCounters.jsx";

const SOURCE = "warroom-plans-source";
const IS_WAY = ["==", ["get", "what"], "way"];
const IS_NAME = ["==", ["get", "what"], "name"];
const IS_SPOT = ["==", ["get", "what"], "spot"];
const DEPLOY = ["==", ["get", "deploy"], true];
const WIDTH = ["interpolate", ["linear"], ["zoom"], 3, ["case", ["get", "pointed"], 3.2, 2], 8, ["case", ["get", "pointed"], 6, 4]];

// What is written beside a plan on the map: an operation's own name. (It is
// the model's text, in the language of the game: it is not translated.)
const labelOf = (plan) => (plan.kind === "project" || plan.project ? plan.name : "");

// Soften the underlying political colours. Keep place names, country
// borders and the actual contact line above the operational shading.
const SHADE_SOURCE = "warroom-shade-source";
const SHADE_COLOURS = ["match", ["get", "kind"],
  ...Object.entries({ ...SUPPLY_TINT, ...AIR_TINT }).flat(),
  "gained", "rgba(96, 186, 112, 0.42)",
  "lost", "rgba(210, 53, 61, 0.4)",
  "rgba(0, 0, 0, 0)"];
const SHADE_OPACITY = ["match", ["get", "kind"],
  ["supplied", "stretched", "theirs-cut"], 0.79, "cut", 0.93, "unknown", 0.38,
  ["friendly", "enemy", "contested"], 0.36, 1];
const EMPTY = { type: "FeatureCollection", features: [] };
const RIM = ["==", ["get", "kind"], "rim"];

const WarRoomLayers = () => {
  const { current: mapRef } = useMap();
  const open = useWarRoom((state) => state.open);
  const plans = useWarRoom((state) => state.plans);
  const known = useWarRoom((state) => state.known);
  const pointed = useWarRoom((state) => state.pointed);
  const reviewDay = useWarRoom((state) => state.reviewDay);
  const fieldShade = useWarRoom((state) => state.fieldShade);
  const rehearsalShade = useWarRoom((state) => state.rehearsalShade);
  const showOrders = useWarRoom((state) => state.showOrders);
  const data = useMemo(() => planFeatures({
    plans, known, pointed, labelOf, labelsAndDeploymentsOnly: true,
  }), [plans, known, pointed]);
  const shade = rehearsalShade ?? fieldShade ?? EMPTY;
  const atSea = useWarRoom((state) => Boolean(state.seaRegions?.features.length));
  const air = useWarRoom(state => state.aircraft && !state.draft && state.reviewDay == null);
  const focus = Boolean((air || fieldShade?.features.length || atSea) && !rehearsalShade);

  // The layers come and go with the war room; the map's own order is put back
  // each time they come.
  useEffect(() => {
    if (!open) return;
    const map = mapRef?.getMap?.() ?? mapRef;
    try {
      enforceMapLayerOrder(map);
    } catch { /* the map is between styles */ }
  }, [open, mapRef, data, shade]);

  if (!open) return null;
  if (reviewDay != null) return <WarCounters />;
  return (
    <>
    <WarCounters />
    <Layer id="warroom-shade-veil" type="background" paint={{ "background-color": "#1e303b", "background-opacity": focus ? 0.64 : 0 }} />
    <Source id={SHADE_SOURCE} type="geojson" data={shade} tolerance={0.1}>
      <Layer id="warroom-shade-fill" type="fill" paint={{ "fill-color": SHADE_COLOURS, "fill-opacity": SHADE_OPACITY, "fill-antialias": false }} />
      <Layer id="warroom-shade-glow" type="line" filter={RIM} layout={{ "line-join": "round" }}
        paint={{ "line-color": ["get", "colour"], "line-width": ["interpolate", ["linear"], ["zoom"], 3, 9, 7, 22], "line-blur": 8, "line-opacity": air ? 0.36 : 0.73 }} />
      <Layer id="warroom-shade-edge" type="line" filter={RIM} layout={{ "line-join": "round" }}
        paint={{ "line-color": ["get", "colour"], "line-width": air ? 1.4 : 2.2, "line-opacity": air ? 0.75 : 1 }} />
    </Source>
    <Source id={SOURCE} type="geojson" data={showOrders ? data : EMPTY}>
      <Layer
        id="warroom-plans-casing"
        type="line"
        filter={IS_WAY}
        layout={{ "line-cap": "round", "line-join": "round" }}
        paint={{
          "line-color": "rgba(5, 8, 13, 0.82)",
          "line-width": ["interpolate", ["linear"], ["zoom"], 3, ["case", ["get", "pointed"], 5.6, 4], 8, ["case", ["get", "pointed"], 9.5, 7]],
        }}
      />
      <Layer
        id="warroom-plans-deploy"
        type="line"
        filter={["all", IS_WAY, DEPLOY]}
        layout={{ "line-cap": "round", "line-join": "round" }}
        paint={{ "line-color": ["get", "colour"], "line-width": WIDTH }}
      />
      {/* Where the player's new troops come in as a swarm: a dot, as the line a front's come in on is a line. */}
      <Layer
        id="warroom-plans-spot"
        type="circle"
        filter={IS_SPOT}
        paint={{
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 3, ["case", ["get", "pointed"], 6, 4.5], 8, ["case", ["get", "pointed"], 9, 7]],
          "circle-color": ["get", "colour"],
          "circle-stroke-width": 1.5,
          "circle-stroke-color": "rgba(5, 8, 13, 0.82)",
          "circle-pitch-alignment": "map",
        }}
      />
      <Layer
        id="warroom-plans-label"
        type="symbol"
        filter={IS_NAME}
        layout={{
          "text-field": ["get", "label"],
          "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
          "text-size": ["interpolate", ["linear"], ["zoom"], 3, 10, 8, 13],
          "text-offset": [0, -1.1],
          "text-max-width": 12,
          "text-allow-overlap": false,
        }}
        paint={{ "text-color": ["get", "colour"], "text-halo-color": "rgba(5, 8, 13, 0.92)", "text-halo-width": 1.6 }}
      />
    </Source>
    </>
  );
};

export default WarRoomLayers;
