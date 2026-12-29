/*! erafield | Air operations map input. AGPL-3.0-or-later (see LICENSE). */
import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { sampleAirControl } from "../../runtime/fronts/airLocal.js";
import { airMargin, airControl, AIR_TINT } from "../GameUI/warAirMission.js";
import { engineMapOf, mapKm } from "../../../server/mapDistance.js";
import { currentMapMeasure } from "../../runtime/mapMeasure.js";

// Same map-relative pointer coordinates as land orders. Capture a single
// pointer, leave all other gestures alone once the draft is in the panel.
export function AirMapPick({ map, view }) {
  const start = useRef(null);
  const container = map?.getContainer?.();
  const cancel = view.cancel;
  useEffect(() => {
    const escape = e => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      cancel();
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, [cancel]);
  if (!container) return null;
  const point = e => {
    const rect = container.getBoundingClientRect();
    const p = map.unproject([e.clientX-rect.left, e.clientY-rect.top]);
    return { lng: currentMapMeasure().flat ? p.lng : p.wrap().lng, lat:p.lat };
  };
  const draft = e => {
    const origin = start.current;
    const end = point(e);
    if (view.pick === "build") return end;
    const at = origin?.at ?? end;
    const dragged = origin && Math.hypot(origin.x-e.clientX, origin.y-e.clientY) >= 5;
    const km = dragged ? mapKm(currentMapMeasure(), at.lng, at.lat, end.lng, end.lat) : view.radius;
    return { ...at, radius:Math.min(10000, Math.max(1, Math.round(km))) };
  };
  return createPortal(<div data-ef-air-pick={view.pick}
    style={{ position:"absolute", inset:0, zIndex:6, cursor:"crosshair", touchAction:"none" }}
    onContextMenu={e => { e.preventDefault(); view.cancel(); }}
    onPointerDown={e => {
      if (e.button !== 0 || !e.isPrimary) return;
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      start.current = { at:point(e), x:e.clientX, y:e.clientY, id:e.pointerId };
    }}
    onPointerMove={e => { if (e.isPrimary && start.current) view.previewAt(draft(e)); }}
    onPointerUp={e => {
      if (e.pointerId !== start.current?.id) return;
      view.confirmAt(draft(e));
      start.current = null;
    }}
    onPointerCancel={() => { start.current = null; view.cancel(); }}
  />, container);
}

// Inspect the nearest dated report without exposing an opposing flight path.
export function AirReading({ map, view }) {
  const container = map?.getContainer?.();
  const [reading, show] = useState(null);
  const { zones, side } = view;
  useEffect(() => {
    if (!container) return;
    const metric = engineMapOf(currentMapMeasure());
    let frame;
    const clear = () => { cancelAnimationFrame(frame); show(null); };
    const inspect = e => {
      if (e.buttons || e.pointerType === "touch") return clear();
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const rect = container.getBoundingClientRect();
        const x = e.clientX - rect.left, y = e.clientY - rect.top;
        const p = map.unproject([x,y]);
        const z = sampleAirControl(zones, p.lng, p.lat, metric);
        const margin = airMargin({ brief:{ air:z } }, side);
        show(margin == null ? null : { x, y, kind:airControl(margin), share:Math.round((1+margin)*50) });
      });
    };
    container.addEventListener("pointermove", inspect);
    container.addEventListener("pointerleave", clear);
    map.on("movestart", clear);
    return () => {
      cancelAnimationFrame(frame);
      container.removeEventListener("pointermove", inspect);
      container.removeEventListener("pointerleave", clear);
      map.off("movestart", clear);
    };
  }, [container, map, zones, side]);
  if (!container || !reading) return null;
  return createPortal(<div className="ef-patrol-map" data-ef-air-reading="" style={{
    position:"absolute", zIndex:5, pointerEvents:"none", left:reading.x+14, top:reading.y+14,
    borderColor:AIR_TINT[reading.kind],
  }}>
    <b style={{color:AIR_TINT[reading.kind]}}>{reading.kind === "friendly" ? <>Friendly</>
      : reading.kind === "enemy" ? <>Enemy</> : <>Contested</>}</b>
    <span>Our share {reading.share}%</span>
  </div>,container);
}
