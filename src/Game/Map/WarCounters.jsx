/*! erafield - War Room map counters and movement orders. AGPL-3.0-or-later (see LICENSE). */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMap } from "react-map-gl/maplibre";
import { getNationFlags } from "../../runtime/assets.js";
import { bundledFlagUrl } from "../../runtime/countryFlags.js";
import { commandOfTroops, commandTitle } from "../../runtime/fronts/command.js";
import { frontEngagements } from "../../runtime/fronts/frontEngagement.js";
import { projectorOf } from "../../runtime/fronts/frame.js";
import { foldBattlefieldName, frontViewOf, normalizeBattlefields } from "../../runtime/fronts/record.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { BattleLosses } from "../GameUI/warReportLosses.jsx";
import { inspectWarBattle } from "../GameUI/warBattleInspect.js";
import { placeOf } from "../GameUI/warReport.js";
import { resolveUnitFlagUrl, unitFlagIdentityIndex } from "./unitFlagIcons.js";
import { reportsForMap } from "./warBattlePins.js";
import { clearWarLayout, movementOrders, publishWarLayout, warBattleAt, warFormations } from "./warCounters.js";
import { contactLines, paintWarRoom } from "./warRoomInk.js";
import { rankTowns } from "./warInkTowns.js";
import { counterHit } from "./warRoomInput.js";
import { useWarRoom } from "./warRoomStore.js";

const NONE = Object.freeze([]);
const selectRecords = (world) => world?.battlefields ?? NONE;
const selectPolities = (world) => world?.polityOverrides ?? null;
const selectCountry = (game) => String(game?.country ?? "");
const selectDate = (game) => String(game?.gameDate || game?.startDate || "");

// Resolve by stable polity identity, including flag edits. Use only bundled
// or locally supplied images here. A missing flag leaves the owner monogram.
const useFlags = (sides) => {
  const polities = useRuntimeState("world", selectPolities);
  const [flags, setFlags] = useState(() => new Map());
  useEffect(() => {
    let generation = 0;
    const load = async (event) => {
      const current = ++generation;
      const custom = await getNationFlags({ force: Boolean(event) }).catch(() => null);
      if (current !== generation) return;
      const identities = unitFlagIdentityIndex(polities);
      const next = new Map();
      await Promise.all([...new Set(sides.flat())].map(async (owner) => {
        const url = bundledFlagUrl(resolveUnitFlagUrl(owner, custom, polities, identities), { raster: true });
        try {
          if (!url || !(/^(data:image\/|blob:)/i.test(url) || new URL(url, document.baseURI).origin === location.origin)) return;
          const image = new Image();
          image.src = url;
          await image.decode();
          if (image.naturalWidth) next.set(owner, image);
        } catch { /* Missing bundled assets use the national monogram. */ }
      }));
      if (current === generation) setFlags(next);
    };
    load();
    window.addEventListener("oh:flags-updated", load);
    return () => {
      generation += 1;
      window.removeEventListener("oh:flags-updated", load);
    };
  }, [sides, polities]);
  return flags;
};

const CounterDetails = ({ hit, record, reviewing }) => {
  if (hit.event) {
    const { event } = hit;
    return (
      <>
        <strong style={{ color: "#e2c680" }}>Battle report · <span data-no-translate="">{event.date}</span></strong>
        <div data-no-translate="">{placeOf(event)}</div>
        <strong>{event.ours === "attacker"
          ? event.advanced ? <>We advanced</> : <>Our attack stalled</>
          : event.advanced ? <>Enemy advanced</> : <>Our line held</>}</strong>
        {event.advanced && <div>Farthest advance in combat {event.km} km</div>}
        {[event.attacker, event.defender].map((force, index) => (
          <div key={index} style={{ marginBlock: 4 }}>
            <span style={{ color: (event.ours === "attacker") === (index === 0) ? "#8ed0d8" : "#f39b87" }}>
              {index === 0 ? <>Attacking</> : <>Defending</>} · <span data-no-translate="">{force.members.join(", ")} ×{force.count}</span>
            </span>
            <BattleLosses force={force} />
            <div data-no-translate="">{force.before}% → {force.strength}%</div>
          </div>
        ))}
        <div style={{ color: "#b6c7c2" }}>Click to inspect</div>
      </>
    );
  }
  const { own, friendly, command, members, owner, strength } = hit;
  const name = own && !reviewing && command >= 0 ? record.brief?.carry?.generals?.[hit.side]?.[command] : "";
  const army = own && !reviewing && command >= 0 ? record.brief?.carry?.armies?.[hit.side]?.[command] : "";
  return (
    <>
      <strong style={{ color: own ? "#8ed0d8" : friendly ? "#a1d1ae" : "#f39b87" }}>
        <span data-no-translate>{owner}</span> · {own ? <>Your forces</> : friendly ? <>Ally</> : <>Opponent</>}
      </strong>
      {command >= 0 && <div data-no-translate>{own && !reviewing && hit.badge && <span style={{color:hit.badge.colour}}>{hit.badge.insignia} </span>}{army || commandTitle(command)}</div>}
      {name && <div data-no-translate>{name}</div>}
      <div style={{ color: "#e2c680", marginBlock: 3 }}>Strength {strength}% · ×{members.length}</div>
      {members.slice(0, 5).map((row) => (
        <div key={row.index} style={{ textTransform: "capitalize" }}>
          <span data-no-translate>{row.label || "#" + (row.index + 1)}</span> · {row.kind} · {row.state} · {Math.round(row.strength)}%
        </div>
      ))}
      {members.length > 5 && <div>+{members.length - 5}</div>}
      {own && !reviewing && members.length > 1 && <div style={{ color: "#8ed0d8", marginTop: 4 }}>Ctrl-click to pick one formation.</div>}
    </>
  );
};

// One passive canvas per room. Only projection, layout and drawing run on
// camera movement. Decoding the battlefield and finding contact edges do not.
const WarCounters = () => {
  const { current: ref } = useMap();
  const map = ref?.getMap?.() ?? ref;
  const container = map?.getContainer?.();
  const canvas = useRef(null);
  const cursor = useRef(null);
  const [hover, setHover] = useState(null);
  const records = useRuntimeState("world", selectRecords);
  const country = useRuntimeState("game", selectCountry);
  const date = useRuntimeState("game", selectDate);
  const name = useWarRoom((room) => room.battlefield);
  const side = useWarRoom((room) => room.side);
  const highlight = useWarRoom((room) => room.highlight);
  const selected = useWarRoom((room) => room.selected);
  const day = useWarRoom((room) => room.reviewDay);
  const reviewPlaying = useWarRoom((room) => room.reviewPlaying);
  const reviewDuration = useWarRoom((room) => room.reviewDuration);
  const focusedBattle = useWarRoom((room) => room.focusedBattle);
  const plans = useWarRoom((room) => room.plans);
  const known = useWarRoom((room) => room.known);
  const classicCounters = useWarRoom((room) => room.classicCounters === true);
  const individualRoutes = useWarRoom((room) => room.individualRoutes);
  const drafts = useWarRoom((room) => room.routeDrafts);
  const pointed = useWarRoom((room) => room.pointed);
  const focus = useWarRoom((room) => Boolean((room.aircraft && !room.draft && room.reviewDay == null) || room.fieldShade?.features.length || room.seaRegions?.features.length));
  const showOrders = useWarRoom((room) => room.showOrders);
  const showBattles = useWarRoom((room) => room.showBattles);
  const showFront = useWarRoom((room) => room.showFront);
  const showMarkers = useWarRoom((room) => room.showMarkers);
  const atlasCities = useWarRoom((room) => room.atlasCities);
  const towns = useMemo(() => day == null ? rankTowns(atlasCities) : NONE, [day, atlasCities]);
  const cover = useWarRoom((room) => room.cover);
  const rail = useWarRoom((room) => room.rail);
  const record = useMemo(() => normalizeBattlefields(records).find((row) => foldBattlefieldName(row.name) === foldBattlefieldName(name)), [records, name]);
  const flags = useFlags(record?.sides ?? NONE);
  const field = useMemo(() => {
    if (!record || ![0, 1].includes(side)) return null;
    const saved = frontViewOf(record);
    // A front can open before the first turn assigns generals. Use the same
    // initial assignments as the command panel, only for the current day.
    const view = day == null && saved.commands.some((list) => !list.length)
      ? { ...saved, commands: saved.commands.map((list, i) => list.length ? list : commandOfTroops(record, i)) }
      : saved;
    const { toLngLat } = projectorOf(record.frame);
    const events = frontEngagements(record, country, day, date);
    return {
      armyStyles: day == null ? record.brief?.carry?.armyStyles : null,
      rows: warFormations(view, side, country, day, toLngLat),
      lines: contactLines(view, side, day, toLngLat),
      events: reportsForMap(events, day),
    };
  }, [record, side, country, day, date]);
  const orders = useMemo(() => day == null ? movementOrders(individualRoutes ? plans : plans.filter(p=>!p.mark?.startsWith("army:")), drafts, pointed, known) : NONE, [day, plans, drafts, pointed, known, individualRoutes]);

  // Keep the preceding sample for playback within this run only. The layout
  // can then match indices scoped to this record, side and country.
  const motion = useMemo(() => ({}), [record, side, country, date, map]);

  useLayoutEffect(() => {
    const node = canvas.current;
    const ctx = node?.getContext("2d");
    if (!ctx || !container || !field) return undefined;
    const model = {
      ...field, focus, selected: new Set(selected), highlight: day == null ? highlight : -1, orders,
      reviewDay: day, reviewPlaying, reviewDuration, focusedBattle,
      showOrders, showBattles, showFront, showMarkers, towns, cover, rail, classicCounters, individualRoutes,
    };
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    let frame = 0;
    let dirty = false;
    let pressed = null;
    let layout;
    let last = null;
    const draw = () => {
      frame = 0;
      const width = container.clientWidth;
      const height = container.clientHeight;
      if (!width || !height) return;
      const scale = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(10000000 / (width * height)));
      const w = Math.round(width * scale);
      const h = Math.round(height * scale);
      if (node.width !== w || node.height !== h) {
        node.width = w;
        node.height = h;
      }
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      model.reduced = Boolean(reduced?.matches);
      model.held = pressed != null;
      layout = paintWarRoom(ctx, map, model, width, height, flags, motion, performance.now());
      publishWarLayout(map, name, layout.counters, layout.battles);
      node.dataset.counters = layout.counters.length;
      node.dataset.battles = layout.battles.length;
      node.dataset.warScale = layout.scale;
      node.dataset.orderGroups = layout.summaries.length;
      node.dataset.routePaths = layout.routePaths;
      if (!map.isMoving() && pressed == null) {
        if (cursor.current?.container === container) inspect(cursor.current);
        if (motion.animating && !frame) frame = requestAnimationFrame(draw);
      }
    };
    const trace = (indices) => {
      if (model.traced === indices) return;
      model.traced = indices;
      if (orders.length && !dirty && !frame && !map.isMoving()) frame = requestAnimationFrame(draw);
    };
    const leave = () => {
      trace(null);
      last = null;
      setHover(null);
    };
    // MapLibre moves the camera inside its own animation frame. A second
    // RAF here would put the overlay one camera frame behind the terrain.
    const invalidate = () => {
      if (last) leave();
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      dirty = true;
    };
    const render = () => {
      if (!dirty) return;
      dirty = false;
      draw();
    };
    const inspect = (event) => {
      const bounds = container.getBoundingClientRect();
      const x = event.clientX - bounds.left;
      const y = event.clientY - bounds.top;
      const hit = layout.battles.findLast((mark) => Math.hypot(x - mark.x, y - mark.y) <= mark.radius + 3)
        ?? counterHit(layout.counters, [x, y]);
      // Each paint returns fresh geometry. A moving highlight must not
      // remount the tooltip or trigger a React render on every frame.
      if (hit === last || (hit?.event && hit.event === last?.event) ||
          (hit?.members && last?.members && hit.side === last.side && hit.indices.length === last.indices.length &&
            hit.indices.every((id, i) => id === last.indices[i]))) return;
      last = hit;
      if (!hit) return leave();
      trace(hit.own ? hit.indices : null);
      const width = Math.min(290, bounds.width - cover - rail - 18);
      const left = hit.x + width + 60 < bounds.width - cover ? hit.x + 55 : hit.x - width - 55;
      const top = Math.min(Math.max(8, hit.y - 48), Math.max(8, bounds.height - (hit.event ? 275 : 230)));
      setHover({ hit, top, width, left: Math.max(rail + 8, Math.min(left, bounds.width - cover - width - 8)) });
    };
    const forget = () => { cursor.current = null; leave(); };
    const pointer = (event) => {
      if (event.buttons || event.pointerType === "touch" || !layout ||
          !event.target?.closest?.(".maplibregl-canvas, [data-oh-war-room-sheet]")) return forget();
      cursor.current = { clientX: event.clientX, clientY: event.clientY, container };
      if (dirty || map.isMoving()) return leave();
      inspect(cursor.current);
    };
    // Freeze a regrouping gesture at the last displayed position from
    // pointerdown to pointerup. A click must use the box the player pressed.
    const press = (event) => {
      forget();
      if (pressed == null) pressed = event.pointerId;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      motion.paused = motion.drawnAt;
    };
    const release = (event) => {
      if (pressed == null || (event.type !== "blur" && pressed !== event.pointerId)) return;
      pressed = null;
      if (!dirty && !frame) frame = requestAnimationFrame(draw);
    };
    const blur = (event) => { forget(); release(event); };
    const preference = () => {
      if (!dirty && !frame) frame = requestAnimationFrame(draw);
    };
    // During a review there is no tool sheet. Only report inspection is live.
    const reviewClick = (event) => {
      if (event.button !== 0 || !event.target?.closest?.(".maplibregl-canvas")) return;
      const bounds = container.getBoundingClientRect();
      const id = warBattleAt(map, name, event.clientX - bounds.left, event.clientY - bounds.top);
      // MapLibre dispatches the same native click to the region inspector.
      // Consume it at the container before the canvas receives it.
      event.preventDefault();
      event.stopImmediatePropagation();
      if (id) inspectWarBattle(name, id);
    };
    draw();
    map.on("move", invalidate);
    map.on("moveend", invalidate);
    map.on("resize", invalidate);
    map.on("render", render);
    reduced?.addEventListener?.("change", preference);
    window.addEventListener("pointerup", release, true);
    window.addEventListener("pointercancel", release, true);
    window.addEventListener("blur", blur);
    if (day != null) container.addEventListener("click", reviewClick, true);
    container.addEventListener("pointermove", pointer, true);
    container.addEventListener("pointerleave", forget);
    container.addEventListener("pointerdown", press, true);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      map.off("move", invalidate);
      map.off("moveend", invalidate);
      map.off("resize", invalidate);
      map.off("render", render);
      reduced?.removeEventListener?.("change", preference);
      window.removeEventListener("pointerup", release, true);
      window.removeEventListener("pointercancel", release, true);
      window.removeEventListener("blur", blur);
      if (day != null) container.removeEventListener("click", reviewClick, true);
      container.removeEventListener("pointermove", pointer, true);
      container.removeEventListener("pointerleave", forget);
      container.removeEventListener("pointerdown", press, true);
      clearWarLayout(map);
      setHover(null);
    };
  }, [container, map, name, field, flags, selected, highlight, orders, day, cover, rail, motion, focus,
    showOrders, showBattles, showFront, showMarkers, towns, reviewPlaying, reviewDuration, focusedBattle, classicCounters, individualRoutes]);

  if (!container || !field) return null;
  return createPortal(
    <>
      <canvas ref={canvas} aria-hidden="true" data-oh-war-counters="" data-oh-route-preview={showOrders && drafts.length && day == null ? drafts.length : undefined}
        data-ef-individual-routes={individualRoutes ? "true" : undefined} data-ef-counter-style={classicCounters ? "classic" : "slim"}
        style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none", zIndex: 3 }} />
      {hover && hover.width > 145 && (
        <div role="tooltip" data-oh-war-counter-detail="" style={{
          position: "absolute", top: hover.top, left: hover.left, width: hover.width, boxSizing: "border-box", zIndex: 5,
          color: "#fbf5e7", background: "#132327", border: "1px solid #64847f", borderRadius: 4, padding: "9px 12px",
          fontFamily: '"Montserrat", "Segoe UI", sans-serif', fontSize: 14, fontVariantNumeric: "tabular-nums",
          lineHeight: 1.45, boxShadow: "0 5px 16px #080f1166", pointerEvents: "none", overflowWrap: "anywhere",
        }}>
          <CounterDetails hit={hover.hit} record={record} reviewing={day != null} />
        </div>
      )}
    </>, container,
  );
};

export default WarCounters;
