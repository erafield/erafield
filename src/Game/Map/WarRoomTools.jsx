/*! Open Historia — the war room's hand on the map: picking troops out and drawing their way © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// While the war room is open (GameUI/warRoom.jsx) the map beside it is the
// battlefield's own map, and this is what is done on it:
//
//   - the battlefield shown is fitted into what the drawer leaves of the map;
//   - a mouse click or drag (and Select on touch) picks out troops
//     out (Shift adds to what is picked; a click picks the troop under it);
//   - with a drawing tool, the pointer draws a way: for the troops picked out
//     (Route), to be stolen (Diversion), for a Board operation (Replan), or a
//     fortified line to be built (Fortify);
//   - with a placing tool, a click names a place: where the troops picked out
//     are to be carried (Transport), where the fleet picked out is to sail or
//     patrol (Fleet), where the player's new troops gather as a swarm
//     (Deploy, as a swarm). A drag moves the map and names nothing.
//
// The sheet owns desktop gestures. Touch can still pan, pinch and rotate
// on the native map when no drawing tool is active. Replay stays read-only.
//
// Nothing is written here. A way that has been drawn is reported
// (warRoomStore.js reportWarRoomWay) and the panel does the rest.

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { currentMapMeasure } from "../../runtime/mapMeasure.js";
import { kmOnMap } from "../../runtime/unitMotion.js";
import { useMap } from "react-map-gl/maplibre";
import { decodeTroops } from "../../runtime/fronts/codec.js";
import { ownTroopsOf } from "../../runtime/fronts/command.js";
import { frameBounds, projectorOf, unwrapLng } from "../../runtime/fronts/frame.js";
import { foldBattlefieldName, normalizeBattlefield } from "../../runtime/fronts/record.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { lineColour } from "./warRoomMarks.js";
import { warBattleAt, warCounterHits, watchWarLayout } from "./warCounters.js";
import { inspectWarBattle } from "../GameUI/warBattleInspect.js";
import { canDraftRoute, counterHit, counterSelection, currentDrag, cycleMember, directHand, editingText, ownIndices, selectionAfter } from "./warRoomInput.js";
import { passToMap } from "./mapGestures.js";
import { getWarRoom, reportWarRoomWay, setWarRoom, takeTool, useWarRoom } from "./warRoomStore.js";

import { usePlanInk } from "./usePlanInk.js";
import ArmyTrace from "./ArmyTrace.jsx";
import { checkArmyStroke } from "./armySketch.js";
const NONE = Object.freeze([]);
const selectCountry = (game) => String(game?.country ?? "");
const ACCENT = "#2bc1f3";
// A drag shorter than this is a click; a way shorter than this is no way.
const CLICK_PX = 5;
const WAY_LEAST_PX = 28;
// A click picks the troop this near it, and a point of a way is kept when the
// pointer has gone this far from the last.
const PICK_PX = 16;
const WAY_STEP_PX = 6;
const DRAW_COLOURS = Object.freeze({ route: ACCENT, replan: ACCENT, diversion: "#ffd24a", deploy: "#3ddc84" });

// The record of the battlefield shown, read from the world as it stands.
const useShownRecord = (name) => {
  const rows = useRuntimeState("world", (world) => (Array.isArray(world?.battlefields) ? world.battlefields : NONE));
  return useMemo(() => {
    const wanted = foldBattlefieldName(name);
    const row = wanted ? rows.find((entry) => foldBattlefieldName(entry?.name) === wanted) : null;
    return row ? normalizeBattlefield(row) : null;
  }, [rows, name]);
};

// Where the troops of a record stand on the map, a list a side: [lng, lat],
// or null for one that is gone.
const standingOf = (record) => {
  if (!record?.frame) return [[], []];
  const { toLngLat } = projectorOf(record.frame);
  return [0, 1].map((side) => decodeTroops(record.troops?.[side]).map((troop) => (troop.strength > 0 ? toLngLat(troop.x, troop.y) : null)));
};

// The box that holds a battlefield's troops with a little room round them, as
// [[west, south], [east, north]]; the frame's own when it has none.
const boundsOf = (record, standing) => {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const list of standing) {
    for (const point of list) {
      if (!point) continue;
      west = Math.min(west, point[0]);
      east = Math.max(east, point[0]);
      south = Math.min(south, point[1]);
      north = Math.max(north, point[1]);
    }
  }
  if (!(east >= west) || !(north >= south)) {
    const frame = frameBounds(record.frame);
    return [[frame.west, frame.south], [frame.east, frame.north]];
  }
  const padLng = Math.max(0.6, (east - west) * 0.18);
  const padLat = Math.max(0.4, (north - south) * 0.18);
  return [[west - padLng, Math.max(-84, south - padLat)], [east + padLng, Math.min(84, north + padLat)]];
};

const WarRoomTools = () => {
  const { current: mapRef } = useMap();
  const map = mapRef?.getMap?.() ?? mapRef ?? null;
  const open = useWarRoom((state) => state.open);
  const name = useWarRoom((state) => state.battlefield);
  const side = useWarRoom((state) => state.side);
  const tool = useWarRoom((state) => state.tool);
  const replan = useWarRoom((state) => state.replan);
  const medium = useWarRoom((state) => state.medium);
  const deployForm = useWarRoom((state) => state.deployForm);
  // (A fortified line is drawn in the colour of the level it is to be built to.)
  const level = useWarRoom((state) => state.level);
  const cover = useWarRoom((state) => state.cover);
  const rail = useWarRoom((state) => state.rail);
  const fit = useWarRoom((state) => state.fit);
  useEffect(() => {
    if (!map || !open) return;
    const measure = () => {
      const area = map.getContainer().getBoundingClientRect();
      const width = Math.min(175, Math.max(80, (area.width - cover) / 15));
      const y = Math.max(0, area.height - 65);
      const a = map.unproject([38, y]), b = map.unproject([38 + width, y]);
      const km = kmOnMap(a.lat, a.lng, b.lat, b.lng, currentMapMeasure());
      const base = 10 ** Math.floor(Math.log10(km));
      const unit = [5, 2.5, 2, 1].find(n => n * base <= km) * base;
      window.dispatchEvent(new CustomEvent("ef-war-scale", { detail: {
        km: Number.isFinite(unit) ? +unit.toPrecision(3) : 0, width: width * unit / km, bearing: map.getBearing(),
      } }));
    };
    const camera = ({ detail: { action, point } }) => {
      const offset = [-cover / 2, 0];
      if (action === "focus" && point?.length === 2 && point.every(Number.isFinite)) {
        map.easeTo({ center: point, offset, duration: 380 });
      } else if (action === "north") map.resetNorth();
      else if (action === "in" || action === "out") {
        const area = map.getContainer().getBoundingClientRect();
        const around = map.unproject([(area.width - cover) / 2, area.height / 2]);
        map.easeTo({ zoom: map.getZoom() + (action === "in" ? 1 : -1), around, duration: 240 });
      } else if (action === "measure") measure();
    };
    window.addEventListener("ef-war-camera", camera);
    map.on("moveend", measure);
    map.on("resize", measure);
    measure();
    return () => {
      window.removeEventListener("ef-war-camera", camera);
      map.off("moveend", measure);
      map.off("resize", measure);
    };
  }, [open, map, cover]);
  const record = useShownRecord(open ? name : "");
  const standing = useMemo(() => standingOf(record), [record]);
  // (For the pointer's handlers, which are attached once a tool and must see
  // the troops where they stand now.)
  const standingRef = useRef(standing);
  // The longitude of the middle of the battlefield, as ITS frame tells it. A
  // frame may be told a whole turn off the map's own longitudes (North America
  // as 215 to 300 east): a troop is then looked for on the screen at the copy
  // of its place nearest the map's middle, and a route drawn on the screen is
  // told in the frame's turn. Without either, no troop was ever inside a box
  // drawn round it there, and a route fell a world away from its battlefield.
  const frameLng = useMemo(() => {
    if (!record?.frame) return 0;
    return projectorOf(record.frame).toLngLat(record.frame.cols / 2, record.frame.rows / 2)[0];
  }, [record]);
  const frameLngRef = useRef(frameLng);
  frameLngRef.current = frameLng;
  // The troops the player may pick: its own. On a side of several countries each commands its own.
  const country = useRuntimeState("game", selectCountry);
  const own = useMemo(() => new Set(record && (side === 0 || side === 1) ? ownTroopsOf(record, side, country) : []), [record, side, country]);
  const ownRef = useRef(own);
  useEffect(() => {
    standingRef.current = standing;
    ownRef.current = own;
  }, [standing, own]);
  // What is being drawn: a box ({ x0, y0, x1, y1 }) or a way ([[x, y]...]), in px of the map.
  const [draft, setDraft] = useState(null);
  const [lining, setLining] = useState(false);
  const [live, setLive] = useState(null);
  const failure = useWarRoom(r=>r.planFailure);
  const planner = useWarRoom(r=>r.planTool);
  const trace = failure || (live?.planner === planner ? live?.stroke : null);
  const sheetRef = useRef(null);
  const reviewing = useWarRoom((state) => state.reviewDay != null);
  const nativeTouch = tool === "pan" && typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)")?.matches;

  // The battlefield fitted into what the drawer leaves of the map: when the war
  // room opens, when another battlefield is shown, and when the panel asks.
  const fittedRef = useRef("");
  const overview = useWarRoom((state) => ((state.aircraft && !record?.home) || state.supply || state.fleets) && state.reviewDay == null);
  const landCamera = useRef(null);
  useEffect(() => {
    if (!open || !map || !record?.frame) return;
    const frontKey = `${foldBattlefieldName(name)}|${fit}`;
    const key = `${frontKey}|${overview}`;
    if (fittedRef.current === key) return;
    fittedRef.current = key;
    try {
      const size = map.getContainer?.()?.getBoundingClientRect?.();
      const right = Math.max(0, Math.min(cover, (size?.width ?? 0) - 240));
      // The tool rail stands on the left of the map: the battlefield is fitted beside it.
      const left = Math.max(0, Math.min(rail, 120));
      // A fit to the units alone crops off most of the air perimeter and
      // rear supply area and offshore fleets. Keep the same view across map modes.
      if (overview) {
        landCamera.current = { frontKey, center: map.getCenter(), zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() };
        const frame = frameBounds(record.frame);
        const bounds = [[frame.west, frame.south], [frame.east, frame.north]];
        const height = size?.height ?? 800;
        // The floating report is not part of the tool rail. Reserve
        // its width if centring on the remaining map would crop a flank.
        const panel = document.querySelector(".ef-war-dock ~ .ef-air-plate, .ef-war-dock .ef-supply-key, .ef-naval-panel");
        const occupied = panel && size ? panel.getBoundingClientRect().right - size.left : 0;
        const available = (size?.width ?? 0) - right;
        const inset = available < 2 * occupied + height * .72 ? Math.min(occupied, available * .37) : 0;
        const padding = {
          top: Math.min(140, height * .16), bottom: Math.min(270, height * .23),
          left: Math.max(left, inset) + 40, right: right + 40,
        };
        const camera = map.cameraForBounds(bounds, { padding, maxZoom: 8.5 });
        if (camera && map.getZoom() > camera.zoom) map.easeTo({ ...camera, duration: 480 });
        return;
      }
      const previous = landCamera.current;
      landCamera.current = null;
      if (previous?.frontKey === frontKey) {
        map.easeTo({ center: previous.center, zoom: previous.zoom, bearing: previous.bearing, pitch: previous.pitch, duration: 400 });
        return;
      }
      map.fitBounds(boundsOf(record, standing), {
        padding: { top: 96, bottom: 96, left: left + 48, right: right + 48 },
        duration: 900,
        maxZoom: 8.5,
      });
    } catch (error) {
      console.warn("the war room could not fit its battlefield on the map:", error);
    }
    // (The rail slides out as the room opens: the fit reads where it stands when it is asked for.)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, map, record, standing, name, fit, cover, overview]);
  useEffect(() => {
    if (!open) { fittedRef.current = ""; landCamera.current = null; }
  }, [open]);

  usePlanInk(map, open && !reviewing, country, record, side);
  const drawing = open && !reviewing && !nativeTouch;
  useEffect(() => {
    const sheet = sheetRef.current;
    if (!open || reviewing || !map || (!sheet && !nativeTouch)) return undefined;
    const selecting = directHand(tool);
    // The tools that name a place with a click, and move the map with a drag.
    const placing = tool === "post" || tool === "muster" || tool === "invasion" || tool === "transport" || tool === "fleet" || (tool === "deploy" && deployForm === "swarm");
    let held = null;
    const at = (event) => {
      const box = sheet.getBoundingClientRect();
      return [event.clientX - box.left, event.clientY - box.top];
    };
    const mine = () => (standingRef.current[side] ?? []).map((point, index) => (ownRef.current.has(index) ? point : null));
    const onScreen = (place) => map.project([unwrapLng(place[0], map.getCenter().lng), place[1]]);
    const inFrame = (place) => [unwrapLng(place.lng, frameLngRef.current), place.lat];
    const pickAt = ([x, y]) => {
      const hits = warCounterHits(map, name);
      const hit = counterHit(hits, [x, y], nativeTouch ? 7 : 3);
      if (hit || hits.length) return counterSelection(hit, side, ownRef.current);
      let best = -1;
      let bestPx = PICK_PX * PICK_PX;
      mine().forEach((point, index) => {
        if (!point) return;
        const shown = onScreen(point);
        const off = (shown.x - x) * (shown.x - x) + (shown.y - y) * (shown.y - y);
        if (off <= bestPx) {
          bestPx = off;
          best = index;
        }
      });
      return { picked: best < 0 ? [] : [best], stack: [] };
    };
    const clickAt = (point, add, cycle = false) => {
      const room = getWarRoom();
      if (!room.open || room.reviewDay != null || room.battlefield !== name || !directHand(room.tool)) return;
      const battle = warBattleAt(map, name, ...point);
      if (battle != null) {
        inspectWarBattle(name, battle);
        return;
      }
      if (!room.commandsLocked && !room.issuingRoutes && !room.planPreview) {
        const { picked, stack } = pickAt(point);
        const selected = cycle && stack.length ? cycleMember(picked, room.selected) : selectionAfter(room.selected, picked, add);
        setWarRoom({ selected, stack: picked.some((id) => selected.includes(id)) ? stack : [] });
      }
    };
    if (nativeTouch) {
      const tap = ({ point, originalEvent }) => clickAt([point.x, point.y], originalEvent?.shiftKey);
      map.on("click", tap);
      return () => map.off("click", tap);
    }
    const boxAt = (from, point) => {
      const left = Math.min(from[0], point[0]);
      const right = Math.max(from[0], point[0]);
      const top = Math.min(from[1], point[1]);
      const bottom = Math.max(from[1], point[1]);
      const inside = ({ x, y }) => x >= left && x <= right && y >= top && y <= bottom;
      const picked = new Set();
      const visible = new Set();
      for (const hit of warCounterHits(map, name)) {
        const ids = ownIndices(hit, side, ownRef.current);
        for (const id of ids) {
          visible.add(id);
          if (inside(hit)) picked.add(id);
        }
      }
      // A displaced stack is selectable where drawn, not at an invisible
      // second location. The fallback covers maps still loading their layer.
      mine().forEach((place, index) => {
        if (!place || visible.has(index)) return;
        const shown = onScreen(place);
        if (inside(shown)) picked.add(index);
      });
      return [...picked];
    };
    // Validate and snap once per frame. Use the same geographic coordinates
    // and validator as release so drawn previews cannot issue or alter orders.
    let frame = null;
    const resetTrace = () => {
      if (frame != null) cancelAnimationFrame(frame);
      frame = null;
      setLive(null);
    };
    const planAt = hover => {
      if (frame != null || tool !== "armyPlan") return;
      frame = requestAnimationFrame(()=>{
        frame = null;
        const room = getWarRoom();
        const planner = room.planTool;
        if (!record || room.tool !== "armyPlan" || !planner || room.planFailure || room.commandsLocked ||
            room.issuingRoutes || room.reviewDay != null || room.battlefield !== name) return;
        const dragging = held && !held.pan && held.planTool === planner && held.binding === room.routeBinding;
        if (!dragging && (!hover || planner.kind !== "front")) return;
        const way = dragging ? held.planWay.slice() : [inFrame(map.unproject(hover))];
        if (way.length < 2 && planner.kind === "fallback") return;
        const stroke = checkArmyStroke(record,side,country,planner,way);
        setLive(!dragging && stroke.error ? null : {planner,stroke});
      });
    };
    let space = false;
    const cursor = () => {
      sheet.style.cursor = held?.pan ? "grabbing" : space ? "grab" : selecting ? "default" : "crosshair";
    };
    const drop = () => {
      const id = held?.id;
      held = null;
      if (id != null && sheet.hasPointerCapture?.(id)) sheet.releasePointerCapture(id);
      resetTrace();
      setDraft(null);
      setLining(false);
      cursor();
    };
    const onKey = (event) => {
      if (event.key === "Escape" && held && !editingText(event.target)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        drop();
        return;
      }
      if (event.code !== "Space" || editingText(event.target) || event.altKey || event.metaKey || event.ctrlKey) return;
      if (event.target?.closest?.("button, a") && !sheet.matches(":hover")) return;
      event.preventDefault();
      space = true;
      cursor();
    };
    const onKeyUp = (event) => {
      if (event.code !== "Space" || !space) return;
      space = false;
      cursor();
    };
    const blur = () => {
      space = false;
      drop();
    };
    const down = (event) => {
      const room = getWarRoom();
      if (held || room.reviewDay != null || room.tool !== tool) return;
      const pan = event.button === 1 || (event.button === 0 && space);
      const direct = event.button === 2 && canDraftRoute(room);
      if (!pan && !direct && event.button !== undefined && event.button !== 0 && !(tool === "armyPlan" && event.button === 2)) return;
      if (!pan && !selecting && (room.commandsLocked || room.issuingRoutes)) return;
      event.preventDefault();
      // Stop an unfinished fit or wheel ease before taking the first sample.
      map.stop?.();
      try { sheet.setPointerCapture(event.pointerId); } catch { /* optional */ }
      const point = at(event);
      held = { id: event.pointerId, from: point, way: [point], add: event.shiftKey, cycle: event.ctrlKey || event.metaKey, tool, pan };
      if (pan) {
        cursor();
        return;
      }
      held.planTool = room.planTool;
      if (tool === "armyPlan" || tool === "route") {
        held.binding = room.routeBinding;
        held.selection = room.selected;
      }
      if (tool === "armyPlan") {
        // Keep geographic points from the camera that saw each pointer event.
        // Screen distances still determine click/drag and sample spacing.
        held.planWay = [inFrame(map.unproject(point))];
        setWarRoom({planFailure:null});
        resetTrace();
        planAt();
        return;
      }
      if (selecting) {
        Object.assign(held, { binding: room.routeBinding, selection: room.selected });
      }
      // Ctrl-click still cycles a stack. Commit to an objective only after
      // the gesture leaves the normal click radius with a valid selection.
      held.assault = event.button === 0 && held.cycle && !held.add && canDraftRoute(room);
      if (direct || held.assault) {
        setLining(held.assault);
        held.troops = room.selected;
        held.record = record;
        setDraft([point]);
        return;
      }
      setDraft(selecting ? { x0: point[0], y0: point[1], x1: point[0], y1: point[1] } : placing ? null : [point]);
    };
    let restingPoint = null;
    const updatePointer = () => {
      if (!restingPoint || !selecting || space || held) return;
      const hit = counterHit(warCounterHits(map, name), restingPoint);
      const canInspect = warBattleAt(map, name, ...restingPoint) != null;
      sheet.style.cursor = canInspect || (hit?.own && !getWarRoom().commandsLocked) ? "pointer" : "default";
    };
    const unwatch = watchWarLayout(map, updatePointer);
    const move = (event) => {
      if (!held) {
        if (tool === "armyPlan" && !space && event.pointerType !== "touch") planAt(at(event));
        if (selecting && !space && event.pointerType !== "touch") {
          restingPoint = at(event);
          updatePointer();
        }
        return;
      }
      if (event.pointerId !== held.id) return;
      const point = at(event);
      if (placing || held.pan) {
        const last = held.way[0];
        if (placing) {
          // A placing drag must not drop its order on release, even if the
          // cursor returns to the starting point.
          held.moved = (held.moved ?? 0) + Math.abs(point[0] - last[0]) + Math.abs(point[1] - last[1]);
        }
        held.way[0] = point;
        try {
          map.panBy([last[0] - point[0], last[1] - point[1]], { duration: 0 });
        } catch { /* the map is between styles */ }
        return;
      }
      if (selecting && !held.troops) {
        setDraft({ x0: held.from[0], y0: held.from[1], x1: point[0], y1: point[1] });
        return;
      }
      const last = held.way[held.way.length - 1];
      if ((point[0] - last[0]) * (point[0] - last[0]) + (point[1] - last[1]) * (point[1] - last[1]) < WAY_STEP_PX * WAY_STEP_PX) return;
      held.way.push(point);
      if (tool === "armyPlan") {
        held.planWay.push(inFrame(map.unproject(point)));
        planAt();
      } else setDraft(held.way.slice());
    };
    const up = (event) => {
      if (!held || event.pointerId !== held.id) return;
      const done = held;
      drop();
      if (done.pan) return;
      const point = at(event);
      const room = getWarRoom();
      if (!room.open || room.battlefield !== name || room.reviewDay != null || room.tool !== tool || room.issuingRoutes) return;
      if (selecting && !done.troops) {
        const moved = Math.hypot(point[0] - done.from[0], point[1] - done.from[1]);
        if (moved < CLICK_PX && done.binding === room.routeBinding && done.selection === room.selected) clickAt(point, done.add, done.cycle);
        else if (!room.planPreview && currentDrag(room, done, name)) {
          setWarRoom({ selected: selectionAfter(room.selected, boxAt(done.from, point), done.add, true) });
        }
        return;
      }
      if (room.commandsLocked) return;
      if (done.troops) {
        if (!canDraftRoute(room) || !currentDrag(room, done, name) || done.record !== record) return;
        const places = mine();
        if (!done.troops.every((id) => places[id])) return;
        const distance = Math.hypot(point[0] - done.from[0], point[1] - done.from[1]);
        const direct = distance < CLICK_PX && done.way.length === 1;
        if (done.assault) {
          if (direct) { clickAt(point, done.add, done.cycle); return; }
          if (distance < WAY_LEAST_PX) {
            setWarRoom({ routeWarning: "Draw a longer objective line for a frontal assault." });
            return;
          }
          const way = [...done.way, point].map(xy => inFrame(map.unproject(xy)));
          reportWarRoomWay("draftRoute", way, { troops: done.troops, binding: done.binding, assault: true });
          return;
        }
        const target = inFrame(map.unproject(point));
        // A click is a shared destination, not a detour via the lead unit.
        // A drag is a common itinerary starting at the first drawn waypoint.
        const origin = done.troops.map((id) => places[id]).find(([x, y]) => x !== target[0] || y !== target[1]);
        const way = direct ? [origin ?? places[done.troops[0]], target] : [...done.way.map((xy) => inFrame(map.unproject(xy))), target];
        reportWarRoomWay("draftRoute", way, { troops: done.troops, binding: done.binding, direct });
        return;
      }
      if (tool === "post" || tool === "muster" || tool === "invasion") {
        if ((done.moved ?? 0) >= CLICK_PX) return;
        const place = map.unproject(point);
        const location = [unwrapLng(place.lng,0),place.lat];
        setWarRoom(tool === "post" ? {postPick:location,tool:"pan"} : tool === "muster" ? {musterPoint:location,tool:"pan"} : {landingPick:{point:location,battlefield:name}});
        return;
      }
      if (tool === "transport") {
        if ((done.moved ?? 0) >= CLICK_PX) return;
        const place = map.unproject(point);
        takeTool("pan");
        reportWarRoomWay("transport", [[place.lng, place.lat]], { medium });
        return;
      }
      if (tool === "deploy" && deployForm === "swarm") {
        if ((done.moved ?? 0) >= CLICK_PX) return;
        // The place the player's new troops are to gather at as a swarm, told in the battlefield's own longitudes.
        const place = inFrame(map.unproject(point));
        takeTool("pan");
        reportWarRoomWay("deploy", [place], { form: "swarm" });
        return;
      }
      if (tool === "fleet") {
        if ((done.moved ?? 0) >= CLICK_PX) return;
        const place = map.unproject(point);
        // (Read from the store now: which fleet, and to sail there or patrol it.)
        const { fleet, station } = getWarRoom();
        takeTool("pan");
        reportWarRoomWay("fleet", [[unwrapLng(place.lng, 0), place.lat]], { fleet, station });
        return;
      }
      if (done.way.at(-1)[0] !== point[0] || done.way.at(-1)[1] !== point[1]) {
        done.way.push(point);
        if (done.planWay) done.planWay.push(inFrame(map.unproject(point)));
      }
      let length = 0;
      for (let index = 1; index < done.way.length; index += 1) {
        const dx = done.way[index][0] - done.way[index - 1][0];
        const dy = done.way[index][1] - done.way[index - 1][1];
        length += Math.sqrt(dx * dx + dy * dy);
      }
      if (tool === "armyPlan") {
        if (!done.planTool || done.planTool !== room.planTool || !currentDrag(room,done,name)) return;
        const path = length < CLICK_PX ? [done.planWay.at(-1)] : done.planWay;
        reportWarRoomWay("armyPlan",path,{planTool:done.planTool,binding:done.binding});
        return;
      }
      if (length < WAY_LEAST_PX) return;
      const way = done.way.map(([x, y]) => {
        return inFrame(map.unproject([x, y]));
      });
      const drawn = tool;
      takeTool("pan");
      reportWarRoomWay(drawn, way, { replan, binding: done.binding, selection: done.selection });
    };
    const cancel = (event) => {
      if (!held || event.pointerId !== held.id) return;
      drop();
    };
    const leave = () => { restingPoint = null; if (!held) resetTrace(); };
    // The wheel, and a right-button press, are handed to the map under the
    // sheet (mapGestures.js passToMap): a mouse wheel or a pinch zooms about
    // the pointer, two fingers on a trackpad zoom (with Shift held, turn and
    // tilt the map), and a
    // right-button drag turns and tilts it unless planning selected troops.
    const wheel = (event) => {
      event.preventDefault();
      passToMap(map, event);
    };
    const button = (event) => {
      if (tool === "armyPlan" || canDraftRoute(getWarRoom())) return;
      if (event.button === 2) passToMap(map, event);
    };
    // The browser's menu is kept off the sheet, as MapLibre keeps it off the map.
    const menu = (event) => event.preventDefault();
    // Only army strokes already have geographic coordinates. Pixel-only
    // gestures must still be cancelled when their camera changes.
    const cameraMoved = () => {
      if (held?.planWay) return;
      if (held && !held.pan && !placing) drop();
      else if (tool === "armyPlan") resetTrace();
    };
    cursor();
    map.on("move", cameraMoved);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", blur);
    sheet.addEventListener("lostpointercapture", cancel);
    sheet.addEventListener("pointerdown", down);
    sheet.addEventListener("pointermove", move);
    sheet.addEventListener("pointerup", up);
    sheet.addEventListener("pointercancel", cancel);
    sheet.addEventListener("pointerleave", leave);
    sheet.addEventListener("wheel", wheel, { passive: false });
    sheet.addEventListener("mousedown", button);
    sheet.addEventListener("mouseup", button);
    sheet.addEventListener("contextmenu", menu);
    return () => {
      unwatch();
      map.off("move", cameraMoved);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", blur);
      sheet.removeEventListener("lostpointercapture", cancel);
      sheet.removeEventListener("pointerdown", down);
      sheet.removeEventListener("pointermove", move);
      sheet.removeEventListener("pointerup", up);
      sheet.removeEventListener("pointercancel", cancel);
      sheet.removeEventListener("pointerleave", leave);
      sheet.removeEventListener("wheel", wheel);
      sheet.removeEventListener("mousedown", button);
      sheet.removeEventListener("mouseup", button);
      sheet.removeEventListener("contextmenu", menu);
      // A tool put down in the middle of a drag leaves nothing half drawn.
      drop();
    };
  }, [open, reviewing, nativeTouch, map, tool, side, replan, medium, deployForm, name, record, country]);

  const container = map?.getContainer?.() ?? null;
  if (!drawing || !container) return null;
  const colour = tool === "fortify" ? lineColour(level) : DRAW_COLOURS[tool] ?? ACCENT;
  return createPortal(
    <div
      ref={sheetRef}
      data-oh-no-motion=""
      data-oh-war-room-sheet={tool}
      style={{ position: "absolute", inset: 0, zIndex: 4, cursor: "crosshair", touchAction: "none", userSelect: "none" }}
    >
      <svg width="100%" height="100%" style={{ display: "block", pointerEvents: "none" }} aria-hidden="true">
        {draft && !Array.isArray(draft) && (
          <rect
            x={Math.min(draft.x0, draft.x1)}
            y={Math.min(draft.y0, draft.y1)}
            width={Math.abs(draft.x1 - draft.x0)}
            height={Math.abs(draft.y1 - draft.y0)}
            fill="rgba(43, 193, 243, 0.14)"
            stroke={ACCENT}
            strokeWidth="1.5"
            strokeDasharray="6 4"
          />
        )}
        {Array.isArray(draft) && draft.length > 1 && (
          <>
            <polyline points={draft.map(([x, y]) => `${x},${y}`).join(" ")} fill="none" stroke="rgba(5, 8, 13, 0.85)" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
            <polyline points={draft.map(([x, y]) => `${x},${y}`).join(" ")} fill="none" stroke={lining ? "#ffda85" : colour} strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" strokeDasharray={lining ? "11 4" : tool === "diversion" ? "3 9" : undefined} />
            {lining && [draft[0], draft.at(-1)].map(([x, y], i) => <circle key={i} cx={x} cy={y} r={5} fill="#ffda85" stroke="#132327" strokeWidth={2}/>)}
          </>
        )}
      </svg>
      {tool === "armyPlan" && trace && <ArmyTrace stroke={trace} map={map} cover={cover} final={!!failure}/>}
    </div>,
    container,
  );
};

export default WarRoomTools;
