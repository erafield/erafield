/*! erafield | Wing orders and airfields. AGPL-3.0-or-later (see LICENSE). */
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { warRoomChart } from "../AI/gameplayLazy.js";
import { setWarRoom } from "../Map/warRoomStore.js";
import { airBasePlan } from "../../runtime/fronts/airBases.js";
import { militarySites, missionId } from "../../runtime/fronts/airStrikeOps.js";
import { carrierOrders, DECK_SIZE, DECK_COST, DECK_DAYS } from "../../runtime/carrier.js";
import { fleetRegistry } from "../../runtime/naval/fleetRegistry.js";
import { eraOf } from "../../runtime/unitMotion.js";
import { AIR_BASE_COST } from "../../runtime/fronts/airBasesConfig.js";
import { mapKm } from "../../../server/mapDistance.js";
import { currentMapMeasure } from "../../runtime/mapMeasure.js";
import { WarIcon, focusWarPoint } from "./WarAtlasKit.jsx";

const describe = p => [p.lat, p.lng].map(n => n.toFixed(2) + "°").join(", ");
const title = base => base.name || describe(base);
const wingName = (w, i) => w.name || "Wing " + (i + 1);
const empty = { bases:[], wings:[] };

export function useAirChart(world, game, enabled) {
  const [lookup, setLookup] = useState(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    warRoomChart({ world, game }).catch(() => null).then(chart => {
      if (live) setLookup({ world, game, chart });
    });
    return () => { live = false; };
  }, [world, game, enabled]);
  // Retain the chart during a same-turn data refresh to keep open details
  // and a pending placement in place. The writer always checks live control.
  return enabled && lookup?.game.country === game.country && lookup.game.gameDate === game.gameDate
    && lookup.game.round === game.round ? lookup.chart : undefined;
}

function Role({ role }) {
  if (role === "fighter") return <>Fighter</>;
  if (role === "bomber") return <>Bomber</>;
  if (role === "support") return <>Ground support</>;
  if (role === "recon") return <>Reconnaissance</>;
  return <>Multi-role</>;
}

function DeckOrder({ world, player, date, locked, send }) {
  const [picked, select] = useState("");
  if (eraOf(date, world?.warSettings?.era) < 2) return null;
  const decks = new Set(carrierOrders(world).map(o => o.fleetId));
  const fleet = fleetRegistry(world.units).filter(s => s.ownerCode === player && !decks.has(s.id));
  const ship = fleet.find(s => s.id === picked) ?? fleet[0];
  if (!ship) return null;
  return <details>
    <summary>Commission a carrier</summary>
    <div className="ef-basing-fields">
      <select aria-label="Carrier fleet" value={ship.id} onChange={e => select(e.target.value)}>
        {fleet.map(s => <option data-no-translate key={s.id} value={s.id}>{s.name || describe(s)}</option>)}
      </select>
      <span>Requires a fleet in home waters. After {DECK_DAYS} days, rebase up to {DECK_SIZE} aircraft here.</span>
      <button type="button" disabled={locked} onClick={() => send({ action:"carrier", fleetId:ship.id })}>
        Commission for {DECK_COST} war resources
      </button>
    </div>
  </details>;
}

function RaidOrder({ world, player, wing, locked, onRaid }) {
  const [picked, select] = useState("");
  const sites = useMemo(() => militarySites(world, player), [world, player]);
  if (!sites.length || !onRaid || !wing.baseId || !wing.ready || wing.blocked) return null;
  if (wing.defensiveOnly) return <span>Host permits defensive flights only.</span>;
  const target = sites.find(s => s.id === picked) ?? sites[0];
  const unit = missionId(wing);
  const km = Math.ceil(mapKm(currentMapMeasure(), wing.lng, wing.lat, target.lng, target.lat));
  const ordered = world.airStrikeOrders?.some(o => o.unit === unit && o.owner === player);
  if (ordered) return <span>Strike ordered</span>;
  return <details>
    <summary>Strike a military site</summary>
    <div className="ef-basing-fields">
      <select aria-label="Military site" value={target.id} onChange={e => select(e.target.value)}>
        {sites.map(s => <option data-no-translate key={s.id} value={s.id}>{s.ownerCode} · {s.name || describe(s)}</option>)}
      </select>
      <span>{km.toLocaleString()} km {km > wing.reach && <>· Out of range</>}</span>
      <button type="button" disabled={locked || km > wing.reach} onClick={() =>
        onRaid({ op: "airstrike", kind:"structure", marker:target.id, unit })}>Order strike</button>
    </div>
  </details>;
}

export function AirBasing({ world, game, chart, front, picture, zones, side, home, locked, onBasing, navies, onRaid, picked, pick }) {
  const player = game.country, date = game.gameDate;
  const { bases, wings } = useMemo(() => chart
    ? airBasePlan(world, { player, date, chart, naval:!!navies }) : empty, [world, navies, player, date, chart]);
  const wing = wings.find(w => w.id === picked)
    ?? wings.find(w => w.id === picture?.local?.[0]?.id) ?? wings.find(w => w.baseId) ?? wings[0];
  const base = bases.find(b => b.id === wing?.baseId);
  const noted = picture?.local.find(w => w.id === wing?.id);
  const mission = world?.airCampaign?.asOf === date && noted?.lng === base?.lng && noted?.lat === base?.lat
    ? noted : null;
  const [site, choose] = useState("");
  const field = bases.find(b => b.id === site) ?? base ?? bases[0];
  const [refit, fit] = useState(0);
  const [draft, setDraft] = useState(null);
  const [name, rename] = useState("");
  const cancel = useCallback(() => { setDraft(null); rename(""); }, []);
  const previewAt = useCallback(p => setDraft(d => d && { ...d, point:p }), []);
  const confirmAt = useCallback(p => setDraft(d => d && { ...d, point:p, drawing:false }), []);
  const radius = Math.max(1, Math.round(wing?.patrol?.radius ?? Math.min(300, (wing?.reach ?? 200) / 2)));
  const showRange = base && !wing.pending && wing.reach > 0;
  const active = draft?.drawing && !locked;
  const ranges = useMemo(() => wings.filter(w => !w.pending && w.baseId && w.reach > 0 && w.ready !== 0), [wings]);
  useEffect(() => {
    if (!chart) return;
    const here = home?.bases?.find(b => b.lng === base?.lng && b.lat === base?.lat);
    setWarRoom({ airspace:{
      owner:player, front, home:!!home, zones, side,
      ordered:home?.ordered, assigned:here?.assigned ?? 0, label:base && title(base), refit,
      lng:base?.lng, lat:base?.lat, reach:wing?.reach, patrol:base && wing?.patrol, bases, ranges,
      targetLng:mission?.targetLng, targetLat:mission?.targetLat,
      preview:draft?.point, pick:active ? draft.action : "", radius, cancel, previewAt, confirmAt,
    } });
    return () => setWarRoom({ airspace:null });
  }, [player, front, home, base, wing, zones, side, mission, refit, bases, ranges, draft, radius,
      active, chart, cancel, previewAt, confirmAt]);

  if (chart === undefined) return <section>Locating airfields…</section>;
  if (!chart) return <section>Airfield map unavailable.</section>;
  const send = async op => {
    if (await onBasing({ op:"airbase", ...op })) {
      cancel();
      choose("");
    }
  };
  const drawingPatrol = draft?.action === "patrol";
  const point = draft?.point;
  const distance = point && drawingPatrol && showRange
    ? mapKm(currentMapMeasure(), base.lng, base.lat, point.lng, point.lat) : 0;
  const out = drawingPatrol && point && (!showRange || distance + point.radius > wing.reach + 1e-6);
  const free = field ? field.available - field.used : 0;
  return <section className="ef-basing" data-ef-basing="" id="ef-air-fields" tabIndex={-1}>
    <div className="ef-air-row">
      <strong>Wings and airfields</strong>
      {wing && <span>{wing.trainingUntil ? <>Training</> : wing.pending ? <>Pending</> : wing.manual ? <>Manual</> : <>Automatic</>}</span>}
    </div>
    {wing ? <>
      <select aria-label="Air wing" disabled={!!draft} value={wing.id} onChange={e => pick(e.target.value)}>
        {wings.map((w, i) => <option data-no-translate key={w.id} value={w.id}>{wingName(w,i)}</option>)}
      </select>
      <div className="ef-air-row"><span><Role role={wing.role} /></span>
        {wing.aircraft != null && <span>{wing.ready ?? "–"} / {wing.aircraft} ready</span>}</div>
      <div className="ef-air-row"><b data-no-translate>{base ? title(base) : wing.trainingUntil ? <span>In training</span> : wing.pending ? <span>Awaiting confirmation when time advances.</span> : <span>Awaiting an airfield</span>}</b>
        {base && <button aria-label="Locate wing" title="Locate wing" type="button" onClick={() => focusWarPoint(base.lng,base.lat)}>
          <WarIcon name="target" size="1.25em" /></button>}</div>
      {showRange && <div className="ef-air-key">
        <span>Range {wing.reach.toLocaleString()} km</span>
        {home && <button type="button" onClick={() => fit(n => n+1)}>Show range</button>}
      </div>}
      {wing.trainingUntil && <span>Training until {wing.trainingUntil}</span>}
      {wing.blocked && <span className="ef-air-warning">Check this wing’s base and patrol range.</span>}
      {wing.patrol && <div className="ef-air-row"><span>Patrol · {wing.patrol.radius} km</span>
        <button type="button" data-no-translate onClick={() => focusWarPoint(wing.patrol.lng,wing.patrol.lat)}>{describe(wing.patrol)}</button></div>}
      {!draft && <div className="ef-air-actions">
        <button type="button" disabled={locked || !showRange} onClick={() => setDraft({ action:"patrol", drawing:true })}>Draw patrol</button>
        {wing.manual && <button type="button" disabled={locked || wing.pending} onClick={() => send({ action:"clear", wingId:wing.id })}>Automate wing</button>}
      </div>}
      {!draft && <RaidOrder {...{ world, player, wing, locked, onRaid }} />}
      {home && home.reason !== "war" && wing.patrol && !home.ordered && <span>Start patrol to fly this area.</span>}
    </> : <span>No wings available.</span>}
    {draft ? <div className="ef-basing-draft">
      <strong>{drawingPatrol ? <>Patrol area</> : <>Build an airfield</>}</strong>
      {draft.drawing ? drawingPatrol ? <>Click the centre or drag out a circle over land or sea.</>
        : <>Choose a site on land you control.</> : null}
      {point && <>
        <span data-no-translate>{describe(point)}</span>
        {drawingPatrol ? <>
          <label className="ef-air-row">Radius (km)
            <input type="number" min="1" max="10000" value={point.radius || ""} onChange={e => previewAt({ ...point, radius:Number(e.target.value) })} />
          </label>
          {out ? <span className="ef-air-warning">Keep the entire patrol within range. Reduce the radius or choose a closer point.</span>
            : null}
        </> : <input aria-label="Airfield name" placeholder="Airfield name" value={name} maxLength={100} onChange={e => rename(e.target.value)} />}
      </>}
      <div className="ef-air-actions">
        {point && !draft.drawing && <button type="button" disabled={locked || out || (drawingPatrol &&
            (!Number.isInteger(point.radius) || point.radius < 1 || point.radius > 10000))}
          onClick={() => send({ action:draft.action, ...point, ...(drawingPatrol ? { wingId:wing.id } : { name }) })}>
          {drawingPatrol ? <>Assign patrol</> : <>Build · {AIR_BASE_COST.build}</>}</button>}
        <button type="button" onClick={cancel}>Cancel</button>
      </div>
    </div> : <details>
      <summary>Manage airfields ({bases.length})</summary>
      <div className="ef-basing-fields">
        {field && <>
          <select aria-label="Airfield" value={field.id} onChange={e => choose(e.target.value)}>
            {bases.map(b => <option data-no-translate key={b.id} value={b.id}>{title(b)} · {b.used}/{b.available}</option>)}
          </select>
          <div className="ef-air-row"><span>{field.condition}% condition · {free} free</span>
            <button type="button" aria-label="Locate airfield" onClick={() => focusWarPoint(field.lng,field.lat)}><WarIcon name="target" size="1.25em" /></button></div>
          {field.source === "carrier" && <span>Carrier deck {field.readyOn && <>· Ready {field.readyOn}</>}</span>}
          {field.host && <span><b data-no-translate>{field.host}</b> {field.strikes ? <>· Strikes authorised</> : <>· Defence only</>}</span>}
          {wing && <button type="button" disabled={locked || wing.pending || field === base || free <= 0}
            onClick={() => send({ action:"rebase", wingId:wing.id, baseId:field.id })}>
            {field === base ? <>Based here</> : <>Rebase wing here</>}</button>}
          {!field.host && field.source !== "carrier" && <><span>War resources</span>
          <div className="ef-air-actions">
            <button type="button" disabled={locked || field.capacity >= 20000}
              onClick={() => send({ action:"expand", baseId:field.id })}>Expand · {AIR_BASE_COST.expand}</button>
            <button type="button" disabled={locked || field.condition >= 100}
              onClick={() => send({ action:"repair", baseId:field.id })}>Repair · {AIR_BASE_COST.repair}</button>
          </div></>}
        </>}
        {navies && <DeckOrder {...{ world, player, date, locked, send }} />}
        <button type="button" disabled={locked} onClick={() => setDraft({ action:"build", drawing:true })}>Build airfield · {AIR_BASE_COST.build}</button>
        {wings.some(w => w.manual) && <button type="button" disabled={locked} onClick={() => send({ action:"delegate" })}>Automate all wings</button>}
      </div>
    </details>}
    <span className="ef-air-note">Teal shading shows combined reach. The dashed circle marks this wing's range.</span>
  </section>;
}
