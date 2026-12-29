/*! erafield | Standing home patrols. AGPL-3.0-or-later (see LICENSE). */
import React, { useMemo, useState } from "react";
import { homeAirView } from "../../runtime/fronts/homeAir.js";
import { formatGameDateReadable } from "../../runtime/gameDates.js";
import { Legacy } from "./warRoomAircraft.jsx";
import { AirBasing, useAirChart } from "./AirBasing.jsx";
import { useWarRoom } from "../Map/warRoomStore.js";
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

export function HomeAircraftPlate({ world, game, name, locked, notice, onBasing, onRaid, navies, legacy, onPatrol, onClose, isMobile }) {
  const rail = useWarRoom(state => state.rail);
  const player = game.country, date = game.gameDate;
  const requested = useWarRoom(state => state.wing);
  const [picked, pick] = useState(requested);
  const chart = useAirChart(world, game, true);
  const view = useMemo(() => homeAirView(world, { player, date, chart, naval:!!navies }), [world, player, date, chart, navies]);
  const atWar = view.reason === "war";
  const { ordered, eligible, total } = view;
  const reports = atWar && world?.airCampaign?.asOf === date
    ? world.airCampaign.wings?.filter(w => w.owner === player && w.aircraft != null) ?? [] : [];
  const sum = key => reports.reduce((n, w) => n + (w[key] ?? 0), 0);
  const ready = reports.length && sum("aircraft") === total ? sum("ready") : view.ready;
  const assigned = atWar ? sum("assigned") : view.assigned;
  const flown = atWar ? sum("flown") : view.flown;
  const asOf = reports.length ? date : view.asOf;
  const suspended = ordered && Boolean(view.reason);
  return (
    <div role="dialog" aria-label="Air patrols" className="ef-air-plate" data-oh-war-room-aircraft="" data-ef-home-air=""
      style={besideRailStyle(rail, isMobile)}>
      <header>
        <WarIcon name="air" size="1.6em" color={AMBER} />
        <div><strong>{atWar ? <>Air operations</> : <>Air patrols</>}</strong><div data-no-translate>{player}</div></div>
        <button type="button" onClick={onClose}>Close</button>
      </header>
      <section className="ef-air-control" style={{ "--air-marker": suspended ? AMBER : ordered ? "var(--air-mint)" : "#a8bab9" }}>
        <div className="ef-air-row" role="status">
          <strong>{atWar ? <>Wartime assignments</> : suspended ? <>Patrol suspended</> : ordered ? assigned ? <>Patrol assigned</> : <>Patrol ordered</> : <>On standby</>}</strong>
          {asOf && <span data-no-translate>{formatGameDateReadable(asOf) || asOf}</span>}
        </div>
        <div><PatrolHint view={view} /></div>
        {!atWar && <button type="button" data-ef-patrol="" aria-pressed={ordered} disabled={locked || (!ordered && !eligible)}
          onClick={() => onPatrol(!ordered)}>{ordered ? <>Stop patrol</> : <>Start patrol</>}</button>}
        {notice && <span role="alert" data-no-translate className="ef-air-warning">{notice}</span>}
      </section>
      <section>
        <div className="ef-air-row"><strong>{view.deliveredOnly ? <>Delivered aircraft</> : <>National aircraft</>}</strong><b>{count(total)}</b></div>
        {Number.isFinite(ready) && total > 0 && <div className="ef-air-strength"><span style={{ width: Math.min(100, 100 * ready / total) + "%" }} /></div>}
        <div className="ef-air-row"><span>Serviceable</span><b data-ef-ready="">{count(ready)}</b></div>
        {view.grounded > 0 && <div className="ef-air-row"><span>Grounded</span><b>{count(view.grounded)}</b></div>}
        <div className="ef-air-row"><span>{atWar ? <>Assigned</> : <>Assigned to patrol</>}</span><b data-ef-assigned="">{count(assigned)}</b></div>
        <div className="ef-air-row"><span>Flew today</span><b data-ef-flown="">{count(flown)}</b></div>
        {ready == null && total > 0 && <span>Readiness is reported when time advances.</span>}
      </section>
      {view.reason !== "unavailable" && <AirBasing key={JSON.stringify([date, picked])} {...{ world, game, chart, locked, onBasing, onRaid, navies, picked, pick }} home={view} front={name} />}
      <Legacy legacy={legacy} locked={locked} onCallOff={unit => onRaid({ op:"unairstrike", unit })} />
    </div>
  );
}
