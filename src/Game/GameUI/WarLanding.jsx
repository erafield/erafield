/*! erafield | Naval invasion planning. AGPL-3.0-or-later (see LICENSE). */
// The map owns a single-click "invasion" tool. While active, each pick is
// consumed here once. Only a confirmed crossing writes a transport order.
import React, { useEffect, useMemo, useState } from "react";
import { warRoomChart } from "../AI/gameplayLazy.js";
import { transportMediaOn } from "../AI/frontsGate.js";
import { getWarRoom, setWarRoom, takeTool, useWarRoom } from "../Map/warRoomStore.js";
import { inSharedGame } from "../../multiplayer/client/sharedGameBridge.js";
import { gameDateYear } from "../../runtime/gameDates.js";
import { warSideOf } from "../../runtime/warRecord.js";
import { eraSettingOf } from "../../runtime/warSettings.js";
import { yearInEra } from "../../runtime/unitMotion.js";
import { transportFiguresOf } from "../../runtime/militaryStats.js";
import { carrierFor, transportBar, TRANSPORT_LOAD_MOST } from "../../runtime/fronts/transports.js";
import { FLEET_COVER_KM, landingPorts, pointForLanding, previewLanding } from "../../runtime/fronts/landingPlan.js";
import { WarIcon } from "./WarAtlasKit.jsx";
import "./warLanding.css";

const fold = name => String(name || "").trim().toLowerCase();
const leave = () => {
  if (getWarRoom().tool === "invasion") takeTool("pan");
  setWarRoom({ landingPreview: null, landingPick: null });
};

function Crossing({ world, game, record, side, selected, locked, act, year, enemy }) {
  const owner = game.country;
  const pick = useWarRoom(state => state.landingPick);
  const [chart, setChart] = useState(undefined);
  const [portIndex, setPortIndex] = useState(-1);
  const [trip, setTrip] = useState(null);
  const [warning, setWarning] = useState("");
  useEffect(() => {
    let current = true;
    warRoomChart({ world, game }).then(result => {
      if (current) setChart(result?.landingMap?.grid ? result : null);
    }).catch(() => { if (current) setChart(null); });
    return () => { current = false; };
  }, [world, game]);
  useEffect(() => () => setWarRoom({ landingPreview: null, landingPick: null }), []);

  const map = chart?.landingMap;
  const ports = useMemo(() => map ? landingPorts(map, owner)
    .filter(city => chart.holds(owner, city.lng, city.lat) === true) : [], [map, chart, owner]);
  const port = ports[portIndex];
  const choose = index => {
    setPortIndex(index);
    setTrip(null);
    setWarning("");
    setWarRoom({ landingPreview: null, landingPick: null });
  };
  useEffect(() => {
    if (!pick || !map || getWarRoom().landingPick !== pick) return;
    setWarRoom({ landingPick: null });
    if (locked || pick.battlefield !== record.name || !pointForLanding(pick.point)) return;
    if (!port) {
      let nearest = -1;
      let distance = 35;
      ports.forEach((city, i) => {
        const km = map.grid.km(...pick.point, city.lng, city.lat);
        if (km < distance) { nearest = i; distance = km; }
      });
      if (nearest < 0) setWarning("port");
      else choose(nearest);
      return;
    }
    const route = previewLanding(map, { owner, units: world.units, from: port, date:game.gameDate || game.startDate,
      target: pick.point, hostile: name => enemy.some(other => fold(other) === fold(name)), year });
    if (!route.error && chart.holds(route.holder, ...route.to) !== true) route.error = "no-shore";
    setWarning(route.error || "");
    setTrip(route.error ? null : route);
    setWarRoom({ landingPreview: route.error ? null : [[port.lng, port.lat], ...route.way, route.to] });
  }, [pick, map, ports, chart, port, locked, record.name, owner, world.units, year, enemy, game.gameDate, game.startDate]);

  const days = trip ? Math.max(1, Math.ceil(trip.km / carrierFor("sea", year).speed)) : 0;
  const confirm = async () => {
    if (locked || !port || !trip || getWarRoom().tool !== "invasion") return;
    const ok = await act({ op: "transport", medium: "sea", invasion: true,
      battlefield: record.name, troops: selected, from: [port.lng, port.lat], port: port.name,
      to: trip.to, name: trip.holder });
    if (ok && getWarRoom().battlefield === record.name && getWarRoom().side === side) {
      leave();
      setWarRoom({ selected: [] });
    }
  };

  return <div className="ewa-landing-plan">
    {chart === undefined ? <p>Checking ports and coastlines…</p>
      : !map ? <p role="alert">The coast chart is unavailable.</p>
      : !ports.length ? <p>No coastal city is under your control.</p>
      : <>
        <label>Departure port
          <select value={portIndex} disabled={locked} onChange={event => choose(Number(event.target.value))}>
            <option value={-1}>Choose a port</option>
            {ports.map((city, i) => <option key={i} value={i}>{city.name}</option>)}
          </select>
        </label>
        {!port ? <p>Pick one of your coastal cities here or on the map.</p>
          : !trip && <p>Click enemy land at the water's edge. A fleet must cover the departure within {FLEET_COVER_KM} km.</p>}
        {warning && <p role="alert">
          {warning === "port" ? <>Choose a marked coastal city or use the port list.</>
            : warning === "no-navy" ? <>Move an available fleet onto this sea within {FLEET_COVER_KM} km of the port.</>
            : warning === "no-sea-way" ? <>No crossing connects these shores. Try another coast or port.</>
            : <>Choose a shore held by an opponent in this war.</>}
        </p>}
        {trip && port && <div className="ewa-landing-trip" role="status">
          <strong>{port.name} → {trip.holder}</strong>
          <span>{selected.length === 1 ? <>1 division</> : <>{selected.length} divisions</>} · {trip.km} km · {days === 1 ? <>1 day at sea</> : <>{days} days at sea</>}</span>
          <span>Naval cover · {trip.fleet.name || owner}</span>
          <p>Troops embark when time advances. Enemy forces can intercept them.</p>
        </div>}
      </>}
    <div className="ewa-landing-actions">
      <button type="button" onClick={leave}>Cancel</button>
      {trip && port && <button type="button" disabled={locked} onClick={confirm}>Order invasion</button>}
    </div>
  </div>;
}

export function WarLanding({ world, game, record, side, selected, locked, act }) {
  const planning = useWarRoom(state => state.tool === "invasion");
  useEffect(() => () => {
    if (getWarRoom().tool === "invasion") leave();
  }, []);
  if (!record || record.home || record.status !== "active" || inSharedGame() || !transportMediaOn().includes("sea")) return null;
  const war = world.wars?.find(row => row?.id === record.warId && row.status === "active");
  const mine = warSideOf(war, game.country);
  if (!mine) return null;
  const enemy = (mine === "A" ? war.sideB : war.sideA) || [];
  const year = yearInEra(gameDateYear(game.gameDate), eraSettingOf(world));
  const barred = transportBar("sea", { military: transportFiguresOf(world, game.country) });
  const blocked = !selected.length || selected.length > TRANSPORT_LOAD_MOST || barred;
  const key = JSON.stringify([game.country, record.name, record.warId, game.gameDate, side, selected]);
  return <section className="ewa-landing">
    <button type="button" aria-expanded={planning} disabled={!planning && (locked || !!blocked)}
      onClick={() => planning ? leave() : takeTool("invasion")}>
      <WarIcon name="navy" size="1.15em"/> Naval invasion
    </button>
    {barred ? <p>Your country needs a navy for this crossing.</p>
      : !selected.length ? <p>Select an army or divisions to plan a crossing.</p>
      : selected.length > TRANSPORT_LOAD_MOST ? <p>Choose up to {TRANSPORT_LOAD_MOST} divisions per crossing.</p>
      : planning && <Crossing key={key} {...{ world, game, record, side, selected, locked, act, year, enemy }}/>}
  </section>;
}
