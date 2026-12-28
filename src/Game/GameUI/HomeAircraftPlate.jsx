/*! erafield | Standing home patrols. AGPL-3.0-or-later (see LICENSE). */
import React, { useEffect, useMemo, useState } from "react";
import { homeAirView } from "../../runtime/fronts/homeAir.js";
import { formatGameDateReadable } from "../../runtime/gameDates.js";
import { warRoomChart } from "../AI/gameplayLazy.js";
import { setWarRoom, useWarRoom } from "../Map/warRoomStore.js";
import { WarIcon } from "./WarAtlasKit.jsx";
import { besideRailStyle } from "./warRoomFortify.jsx";
import { AMBER } from "./warRoomTheme.js";
import "./warAirMission.css";

function PatrolHint({ view }) {
  switch (view.reason) {
    case "war": return <>Combat orders take priority. Home patrols resume after peace.</>;
    case "unavailable": return <>Air patrols are unavailable in this era.</>;
    case "unknown": return <>No aircraft inventory has been reported.</>;
    case "empty": return <>There are no aircraft available for patrol.</>;
    case "grounded": return <>Aircraft are grounded until readiness improves.</>;
  }
  if (view.weather && view.ordered) return <>Weather kept the patrol on the ground today.</>;
  return view.ordered
    ? <>Up to two aircraft fly each day as readiness and weather allow.</>
    : <>Assign up to two aircraft to patrol each day, starting tomorrow.</>;
}

const count = n => Number.isFinite(n) ? n.toLocaleString() : <span>Unreported</span>;

export function HomeAircraftPlate({ world, game, name, locked, notice, onPatrol, onClose, isMobile }) {
  const rail = useWarRoom(state => state.rail);
  const player = game.country, date = game.gameDate;
  const [lookup, setLookup] = useState(null);
  const [selected, select] = useState("");
  const [refit, fit] = useState(0);
  // Before the first daily report, national aircraft need the same
  // controlled home city that the simulator uses. Never guess coordinates.
  useEffect(() => {
    let current = true;
    warRoomChart({ world, game }).then(chart => {
      if (current) setLookup({ world, chart });
    }).catch(() => { if (current) setLookup({ world, chart: null }); });
    return () => { current = false; };
  }, [world, game]);
  const chart = lookup?.world === world ? lookup.chart : null;
  const view = useMemo(() => homeAirView(world, { player, date, chart }), [world, player, date, chart]);
  const { ordered, eligible, bases, ready, total, assigned, flown, asOf } = view;
  const base = bases.find(item => item.id === selected) ?? bases.find(item => item.assigned > 0) ?? bases[0];
  const canMap = base && base.reach > 0 && Number.isFinite(base.lng) && Number.isFinite(base.lat);
  const suspended = ordered && Boolean(view.reason);
  const label = base?.name || (canMap ? [base.lat, base.lng].map(v => v.toFixed(2) + "°").join(", ") : "");
  useEffect(() => {
    if (!canMap) return;
    setWarRoom({ airspace: {
      home: true, owner: player, front: name, ordered: ordered && !suspended, refit,
      lng: base.lng, lat: base.lat, reach: base.reach, label, assigned: ordered ? base.assigned : 0,
    } });
    return () => setWarRoom({ airspace: null });
  }, [canMap, player, name, ordered, suspended, base, refit, label]);

  return (
    <div role="dialog" aria-label="Air patrols" className="ef-air-plate" data-oh-war-room-aircraft="" data-ef-home-air=""
      style={besideRailStyle(rail, isMobile)}>
      <header>
        <WarIcon name="air" size="1.6em" color={AMBER} />
        <div><strong>Air patrols</strong><div data-no-translate>{player}</div></div>
        <button type="button" onClick={onClose}>Close</button>
      </header>
      <section className="ef-air-control" style={{ "--air-marker": suspended ? AMBER : ordered ? "var(--air-mint)" : "#a8bab9" }}>
        <div className="ef-air-row" role="status">
          <strong>{suspended ? <>Patrol suspended</> : ordered ? assigned ? <>Patrol assigned</> : <>Patrol ordered</> : <>On standby</>}</strong>
          {asOf && <span data-no-translate>{formatGameDateReadable(asOf) || asOf}</span>}
        </div>
        <div><PatrolHint view={view} /></div>
        <button type="button" data-ef-patrol="" aria-pressed={ordered} disabled={locked || (!ordered && !eligible)}
          onClick={() => onPatrol(!ordered)}>{ordered ? <>Stop patrol</> : <>Start patrol</>}</button>
        {notice && <span role="alert" data-no-translate className="ef-air-warning">{notice}</span>}
      </section>
      <section>
        <div className="ef-air-row"><strong>{view.deliveredOnly ? <>Delivered aircraft</> : <>National aircraft</>}</strong><b>{count(total)}</b></div>
        {Number.isFinite(ready) && total > 0 && <div className="ef-air-strength"><span style={{ width: Math.min(100, 100 * ready / total) + "%" }} /></div>}
        <div className="ef-air-row"><span>Serviceable</span><b data-ef-ready="">{count(ready)}</b></div>
        {view.grounded > 0 && <div className="ef-air-row"><span>Grounded</span><b>{count(view.grounded)}</b></div>}
        <div className="ef-air-row"><span>Assigned to patrol</span><b data-ef-assigned="">{count(assigned)}</b></div>
        <div className="ef-air-row"><span>Flew today</span><b data-ef-flown="">{count(flown)}</b></div>
        {ready == null && total > 0 && <span>Readiness is reported when time advances.</span>}
      </section>
      <section>
        <strong>Operational range</strong>
        {canMap ? <>
          {bases.length > 1 ? <select aria-label="Show range from" value={base.id} onChange={event => select(event.target.value)}>
            {bases.map(b => <option data-no-translate key={b.id} value={b.id}>{b.name || [b.lat, b.lng].map(v => v.toFixed(2) + "°").join(", ")}</option>)}
          </select> : <span data-no-translate>{label}</span>}
          <div className="ef-air-key">
            <span>{count(base.reach)} km</span>
            <button type="button" onClick={() => fit(n => n + 1)}>Show range</button>
          </div>
          <div>The circle shows how far aircraft can fly over land and sea. It does not indicate control.</div>
        </> : lookup?.world !== world ? <>Locating air bases…</> : <>No operating base reported.</>}
      </section>
    </div>
  );
}
