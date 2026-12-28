/*! Open Historia — the war room's fortified lines, fleets and air strikes on the map © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// What the war room builds and what it sails, marked on its map while it is
// open (warRoomMarks.js): the name of every fortified line, the one drawn and
// waiting to be ordered built, the player's own fleets with the stations
// and courses they are told, and the reach and latest assignment of one
// friendly wing. The lines themselves are the map's own, the same
// in the war room as out of it, with their breaches and what is built of them
// (WarGeographyLayers.jsx). Read from the world as it stands; nothing is drawn
// while the war room is shut. The lines lie under the planned movements, and the marks
// on the fleets under the fleets' own counters (mapLayerOrder.js).

import React, { useEffect, useMemo, useRef } from "react";
import { diffGameDays } from "../../runtime/gameDates.js";
import { Layer, Marker, Source, useMap } from "react-map-gl/maplibre";
import { fleetsOf } from "../../runtime/naval/fleetOps.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { normalizeFortifications } from "../../runtime/warGeography.js";
import { enforceMapLayerOrder } from "./mapLayerOrder.js";
import { WarIcon } from "../GameUI/WarAtlasKit.jsx";
import { airFeatures, fleetFeatures, lineFeatures, rangeBounds } from "./warRoomMarks.js";
import { NavalRegionLayers } from "./NavalRegionLayers.jsx";
import { useWarRoom } from "./warRoomStore.js";

const NONE = Object.freeze([]);
const selectLines = (world) => (Array.isArray(world?.fortifications) ? world.fortifications : NONE);
const selectUnits = (world) => (Array.isArray(world?.units) ? world.units : NONE);
const selectOrders = (world) => (Array.isArray(world?.pendingUnitOrders) ? world.pendingUnitOrders : NONE);
const selectCountry = (game) => String(game?.country ?? "");
const selectDate = (game) => String(game?.gameDate || game?.startDate || "");

const IS = (what) => ["==", ["get", "what"], what];
// A line is as heavy as it is strong.
const LINE_WIDTH = ["interpolate", ["linear"], ["zoom"], 3, ["+", 1, ["*", 0.22, ["get", "level"]]], 8, ["+", 2, ["*", 0.5, ["get", "level"]]]];
const CASING_WIDTH = ["interpolate", ["linear"], ["zoom"], 3, ["+", 3, ["*", 0.22, ["get", "level"]]], 8, ["+", 4.5, ["*", 0.5, ["get", "level"]]]];
const RING_RADIUS = ["interpolate", ["linear"], ["zoom"], 2, ["case", ["get", "lit"], 13, 10], 6, ["case", ["get", "lit"], 18, 14], 12, ["case", ["get", "lit"], 24, 19]];

const WarRoomMarks = () => {
  const { current: mapRef } = useMap();
  const open = useWarRoom((state) => state.open);
  const reviewDay = useWarRoom((state) => state.reviewDay);
  const draft = useWarRoom((state) => state.draft);
  const level = useWarRoom((state) => state.level);
  const showOrders = useWarRoom((state) => state.showOrders);
  const picked = useWarRoom((state) => state.fleet);
  const aircraft = useWarRoom((state) => state.aircraft);
  const airspace = useWarRoom((state) => state.airspace);
  const front = useWarRoom((state) => state.battlefield);
  const lines = useRuntimeState("world", selectLines);
  const units = useRuntimeState("world", selectUnits);
  const orders = useRuntimeState("world", selectOrders);
  const country = useRuntimeState("game", selectCountry);
  const date = useRuntimeState("game", selectDate);
  const lineData = useMemo(
    () => lineFeatures({ lines: open ? normalizeFortifications(lines) : NONE, draft, level, player: country, date }),
    [open, lines, draft, level, country, date],
  );
  const fleetData = useMemo(
    () => fleetFeatures({ fleets: open ? fleetsOf({ units, pendingUnitOrders: orders }, country) : NONE, picked }),
    [open, units, orders, country, picked],
  );

  const airData = useMemo(() => airFeatures(
    open && aircraft && !draft && reviewDay == null ? airspace : null, country, front,
  ), [open, aircraft, draft, reviewDay, airspace, country, front]);

  // A home air arm may exist before the first land division. Frame the
  // selected radius once, independent of the ground battlefield's bounds.
  const cover = useWarRoom(state => state.cover);
  const homeFit = useRef(null);
  const homeKey = open && aircraft && airspace?.home && !draft && reviewDay == null
    ? JSON.stringify([country, front, airspace.lng, airspace.lat, airspace.reach, airspace.refit]) : "";
  useEffect(() => {
    const map = mapRef?.getMap?.() ?? mapRef;
    if (!map) return;
    if (!homeKey) {
      const was = homeFit.current;
      homeFit.current = null;
      if (was && open && !aircraft && !draft && reviewDay == null && was.front === front && was.country === country) {
        map.easeTo({ ...was.camera, duration: 380 });
      }
      return;
    }
    if (homeFit.current?.key === homeKey) return;
    const bounds = rangeBounds(airData);
    if (!bounds) return;
    const { width, height } = map.getContainer().getBoundingClientRect();
    const panel = document.querySelector("[data-ef-home-air]")?.getBoundingClientRect();
    const edge = Math.min(24, width * .04);
    const left = Math.min((panel?.right ?? 0) + edge, Math.max(edge, (width - cover) * .38));
    const padding = { left, right: cover + edge, top: Math.min(110, height * .16), bottom: Math.min(170, height * .19) };
    if (width - left - padding.right < 100 || height < 240) return;
    const camera = map.cameraForBounds(bounds, { padding, maxZoom: 9 });
    if (!camera) return;
    homeFit.current = { key: homeKey, front, country, camera: homeFit.current?.camera ?? {
      center: map.getCenter(), zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch(),
    } };
    map.easeTo({ ...camera, duration: 480 });
  }, [open, aircraft, draft, reviewDay, mapRef, airData, homeKey, front, country, cover]);

  // The layers come and go with the war room; the map's own order is put back each time they come.
  useEffect(() => {
    if (!open) return;
    const map = mapRef?.getMap?.() ?? mapRef;
    try {
      enforceMapLayerOrder(map);
    } catch { /* the map is between styles */ }
  }, [open, mapRef, lineData, fleetData, airData]);

  if (!open) return null;
  if (reviewDay != null) return null;
  const operation = aircraft && !draft && airspace?.owner === country && airspace?.front === front
    && airspace?.centre?.every(Number.isFinite) && diffGameDays(airspace.operation?.date, date) === 0
    ? airspace.operation : null;
  const disrupted = diffGameDays(date, operation?.repairs) > 0;
  const launched = diffGameDays(date, operation?.strikeDate) === 0;
  return (
    <>
      <NavalRegionLayers />
      {homeKey && airData.features.some(f => f.properties.what === "base") && (
        <Marker longitude={airspace.lng} latitude={airspace.lat} anchor="bottom" offset={[0, -9]} style={{ pointerEvents: "none" }}>
          <div className="ef-patrol-map" data-patrol={airspace.ordered ? "on" : "off"}>
            <WarIcon name="air" size="1.24em" color={airspace.ordered ? "#9bddce" : "#e2c680"} />
            <span data-no-translate>{airspace.label}</span>
            {airspace.assigned > 0 && <b>{airspace.assigned} assigned</b>}
          </div>
        </Marker>
      )}
      {operation && (operation.drones > 0 || disrupted || launched) && (
        <Marker longitude={airspace.centre[0]} latitude={airspace.centre[1]} anchor="bottom" offset={[0, -18]}
          style={{ pointerEvents: "none" }}>
          <div style={{ color: "#fbf5e7", background: "#132327", border: "1px solid #64847f",
            borderRadius: 3, padding: "3px 6px", font: "600 12px/1.35 Montserrat, sans-serif" }}>
            {operation.drones > 0 && <div>Drone scouting +{Math.round(operation.recon * 1000) / 10}%</div>}
            {disrupted ? <div>Enemy movement −{Math.round(operation.disruption * 1000) / 10}%</div>
              : launched && <div>Missiles intercepted</div>}
          </div>
        </Marker>
      )}
      <Source id="warroom-lines-source" type="geojson" data={lineData}>
        <Layer
          id="warroom-lines-casing"
          type="line"
          filter={IS("draft")}
          layout={{ "line-cap": "round", "line-join": "round" }}
          paint={{ "line-color": "rgba(5, 8, 13, 0.8)", "line-width": CASING_WIDTH }}
        />
        <Layer
          id="warroom-lines-draft"
          type="line"
          filter={IS("draft")}
          layout={{ "line-cap": "round", "line-join": "round" }}
          paint={{ "line-color": ["get", "colour"], "line-width": LINE_WIDTH, "line-dasharray": [0.3, 1.6] }}
        />
        {/* A line's own name, as its builder gave it: the player's words, and not translated. */}
        <Layer
          id="warroom-lines-label"
          type="symbol"
          filter={["all", ["!=", ["get", "label"], ""], ["!", IS("draft")]]}
          layout={{
            "symbol-placement": "line",
            "text-field": ["get", "label"],
            "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
            "text-size": ["interpolate", ["linear"], ["zoom"], 4, 10, 8, 13],
            "text-offset": [0, -1.1],
            "text-allow-overlap": false,
          }}
          paint={{ "text-color": ["get", "colour"], "text-halo-color": "rgba(5, 8, 13, 0.92)", "text-halo-width": 1.6 }}
        />
      </Source>
      <Source id="warroom-fleets-source" type="geojson" data={fleetData}>
        <Layer
          id="warroom-fleets-station"
          type="line"
          filter={IS("station")}
          paint={{ "line-color": ["get", "colour"], "line-width": ["case", ["get", "lit"], 2.4, 1.6], "line-opacity": ["case", ["get", "lit"], 0.95, 0.7], "line-dasharray": [2.2, 1.6] }}
        />
        <Layer
          id="warroom-fleets-course"
          type="line"
          filter={IS("course")}
          layout={{ visibility: showOrders ? "visible" : "none", "line-cap": "round", "line-join": "round" }}
          paint={{ "line-color": ["get", "colour"], "line-width": ["case", ["get", "lit"], 3, 2], "line-opacity": ["case", ["get", "lit"], 1, 0.8] }}
        />
        <Layer
          id="warroom-fleets-head"
          type="circle"
          filter={IS("head")}
          layout={{ visibility: showOrders ? "visible" : "none" }}
          paint={{ "circle-color": "#16343b", "circle-radius": ["case", ["get", "lit"], 5, 3.5],
            "circle-stroke-width": 2, "circle-stroke-color": ["get", "colour"] }}
        />
        <Layer
          id="warroom-fleets-ring"
          type="circle"
          filter={IS("fleet")}
          paint={{
            "circle-radius": RING_RADIUS,
            "circle-color": "rgba(0, 0, 0, 0)",
            "circle-stroke-color": ["get", "colour"],
            "circle-stroke-width": ["case", ["get", "lit"], 3, 1.8],
            "circle-pitch-alignment": "map",
          }}
        />
      </Source>
      <Source id="warroom-air-source" type="geojson" data={airData}>
        <Layer
          id="warroom-air-coverage"
          type="fill"
          filter={IS("range")}
          paint={{ "fill-color": ["get", "colour"], "fill-opacity": airspace?.home ? 0.16 : 0.075 }}
        />
        <Layer
          id="warroom-air-reach"
          type="line"
          filter={IS("range")}
          paint={{ "line-color": ["get", "colour"], "line-width": airspace?.home ? 2.8 : 1.8, "line-opacity": 0.95, "line-dasharray": [4, 2] }}
        />
        <Layer
          id="warroom-air-assignment"
          type="line"
          filter={IS("assignment")}
          paint={{ "line-color": ["get", "colour"], "line-width": 2.4, "line-dasharray": [2, 1.5] }}
        />
        <Layer
          id="warroom-air-stations"
          type="circle"
          filter={["any", IS("base"), IS("station"), IS("control")]}
          paint={{
            "circle-radius": ["case", IS("control"), 13, IS("base"), 6, 4],
            "circle-color": ["get", "colour"],
            "circle-opacity": ["case", IS("control"), 0, 1],
            "circle-stroke-color": ["case", IS("control"), ["get", "colour"], "#101d20"],
            "circle-stroke-width": 2,
          }}
        />
      </Source>
    </>
  );
};

export default WarRoomMarks;
