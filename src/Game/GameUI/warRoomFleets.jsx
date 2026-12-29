/*! Open Historia — the war room's fleets © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "The war room should also be able to command fleets."
//
// The rail's Fleets key puts out a plate beside it (beside the map its orders
// are given on): the player's fleets, one to pick out, and for the one picked
// what it can be told (runtime/naval/fleetOps.js):
//
//   a posture    Patrol, Blockade, Seek battle, Hold, Withdraw, Escort: what it
//                does where it is, as the war at sea reads it (naval/engine.js)
//   a place      Sail to, or Patrol at, a place clicked on the map, at sea
//   a blockade   of a country the player is at war with, from the water off its
//                coast nearest the fleet
//   an escort    of one of the player's convoys at sea, from the middle of what
//                is left of its way
//   Call off     its standing order
//
// In the drawer, the fleets as they stand: strength, posture, and where each
// is going. Like the rail, these only show and ask: the panel (warRoom.jsx)
// sends every order through runtime/warRoomWrites.js.

import React, { useEffect, useMemo, useState } from "react";
import { DEFAULT_PATROL_RADIUS_KM, kmOnMap } from "../../runtime/unitMotion.js";
import { formatGameDateShort } from "../../runtime/gameDates.js";
import { useWarRoom } from "../Map/warRoomStore.js";
import { focusWarPoint, WarIcon } from "./WarAtlasKit.jsx";
import { besideRailStyle } from "./warRoomFortify.jsx";
import { BONE, BONE_SOFT, STEEL, keyStyle, linkStyle, stencilStyle, trayStyle } from "./warRoomTheme.js";
import { withdrawingForRefit } from "../../runtime/naval/fleetOps.js";
import { missionWar } from "../../runtime/naval/maritimeRules.js";
import { fleetAssignments, fleetRefits, seaReports } from "./warSea.js";
import { NavalControl } from "./NavalControl.jsx";
import { SeaEngagement } from "./SeaEngagement.jsx";
import "./warSea.css";

const softText = { color: BONE_SOFT, fontSize: "var(--war-caption-size, 0.78rem)", lineHeight: 1.4, overflowWrap: "anywhere" };
const smallKey = (on, disabled) => ({ ...keyStyle(on, disabled), fontSize: "0.7rem", padding: "0.34rem 0.45rem" });
const selectStyle = { backgroundColor: "rgba(0,0,0,0.5)", border: `1px solid ${STEEL.sunkLine}`, borderRadius: "3px", color: BONE, flex: 1, fontFamily: "inherit", fontSize: "0.78rem", minWidth: 0, padding: "0.3rem 0.4rem" };

// The postures the war room gives, each with its key.
const POSTURE_KEYS = Object.freeze(["patrol", "blockade", "assaulting", "holding", "withdrawing", "transit"]);
const PostureKey = ({ posture }) => {
  if (posture === "patrol") return <>Patrol</>;
  if (posture === "blockade") return <>Blockade</>;
  if (posture === "assaulting") return <>Seek battle</>;
  if (posture === "holding") return <>Hold</>;
  if (posture === "withdrawing") return <>Withdraw</>;
  return <>Escort</>;
};

const Assignment = ({ task }) => task.mission === "screen" ? <>Protect shipping</>
  : task.mission === "restrict" ? <>Restrict traffic</>
  : <>Blockade <span data-no-translate>{task.country}</span></>;

const FleetStatus = ({ fleet, refit, task }) => {
  if (fleet.fittingUntil) return <>Fitting out</>;
  if (fleet.pending) return <>Pending</>;
  if (fleet.committed) return <>In battle</>;
  if (refit) return <>Refitting</>;
  if (fleet.status === "moving") return <>Under way</>;
  if (task) return <Assignment task={task}/>;
  if (fleet.posture === "massing") return <>Massing</>;
  if (fleet.posture === "exercise") return <>On exercise</>;
  if (POSTURE_KEYS.includes(fleet.posture)) return <PostureKey posture={fleet.posture} />;
  return <>At sea</>;
};

// Only report the order and the actual distance. An order for a blockade
// station or convoy rendezvous is not evidence that it has taken effect.
const OrderLine = ({ fleet, task }) => {
  const order = fleet.order;
  if (fleet.fittingUntil) return <>Ready on <span data-no-translate>{formatGameDateShort(fleet.fittingUntil)}</span></>;
  if (fleet.pending) return <>Awaiting confirmation when time advances. Until then this fleet cannot sail or fight.</>;
  if (fleet.committed) return <>Under battlefield command.</>;
  if (task) {
    const km = Math.round(kmOnMap(fleet.lat, fleet.lng, task.lat, task.lng));
    return <><Assignment task={task}/> · {km} km from station
      <button type="button" className="ef-sea-locate oh-tap" aria-label="Show station on map" title="Show station on map"
        onClick={() => focusWarPoint(task.lng, task.lat)}><WarIcon name="loc" size="1.25em" /></button>
    </>;
  }
  if (!order) {
    if (fleet.posture === "assaulting") return <>Seek out nearby enemy fleets.</>;
    if (fleet.posture === "withdrawing") return <>Withdraw toward home waters.</>;
    if (fleet.posture === "holding") return <>Hold this position.</>;
    if (fleet.posture === "blockade") return <>Blockade enemy coasts within reach.</>;
    return <>No standing order.</>;
  }
  if (order.kind === "patrol") {
    const radius = Math.round(order.radiusKm || DEFAULT_PATROL_RADIUS_KM.naval);
    return <>Patrol within {radius} km of the station.</>;
  }
  const km = Math.round(kmOnMap(fleet.lat, fleet.lng, order.toLat, order.toLng));
  return <>{order.targetLabel ? <>Sail to <span data-no-translate>{order.targetLabel}</span></> : <>Sail to destination</>} · {km} km away</>;
};

function RefitLine({ date }) {
  return date && <div className="ef-sea-refit" data-ef-fleet-refit="">
    <WarIcon name="clock" size="1.1em" />
    <span>Refit ends <span data-no-translate>{formatGameDateShort(date)}</span></span>
  </div>;
}

function Locate({ point, battle = false }) {
  if (!Number.isFinite(point.lng) || !Number.isFinite(point.lat) || Math.abs(point.lat) > 90) return null;
  const label = battle ? "Show battle on map" : "Show fleet on map";
  return <button type="button" className="ef-sea-locate oh-tap" aria-label={label} title={label}
    onClick={() => focusWarPoint(point.lng, point.lat)}><WarIcon name="loc" size="1.4em" /></button>;
}

function SeaReport({ report }) {
  if (report.kind === "blockade") return (
    <div className="ef-sea-report" data-ef-sea-report="blockade" data-loss={report.home}>
      <div className="ef-sea-line">
        <WarIcon name="navy" size="1.3em" />
        <strong>{report.home ? <>Home waters under blockade</> : <>Blockade</>}</strong>
        {report.days > 0 && <span>{report.days === 1 ? <>1 day</> : <>{report.days} days</>}</span>}
      </div>
      <span data-no-translate>{report.country}</span> · <b>{report.cut}%</b> of trade cut
    </div>
  );
  return (
    <div className="ef-sea-report" data-ef-sea-report="battle" data-loss={report.result === "lost"}>
      <div className="ef-sea-line">
        <WarIcon name="sword" size="1.3em" />
        <strong>{report.result === "won" ? <>Naval victory</> : report.result === "lost" ? <>Naval defeat</> : <>Inconclusive battle</>}</strong>
        <Locate point={report} battle />
      </div>
      <span data-no-translate>{formatGameDateShort(report.date)} · {report.place}</span>
      {report.opponents.length > 0 && <div>Against <b data-no-translate>{report.opponents.join(", ")}</b></div>}
      <details>
        <summary data-ef-battle-inspect="">Inspect battle</summary>
        <SeaEngagement battle={report.battle} country={report.fleets[0]?.owner} />
      </details>
    </div>
  );
}

function SeaReports({ reports }) {
  if (!reports.length) return null;
  return <div className="ef-sea-reports">
    <SeaReport report={reports[0]} />
    {reports.length > 1 && <details>
      <summary>More naval reports ({reports.length - 1})</summary>
      {reports.slice(1).map(report => <SeaReport key={report.kind + ":" + (report.id ?? report.country)} report={report} />)}
    </details>}
  </div>;
}

function useSeaBrief({ country, date, battles, blockades, refits, fleets, maritimeOrders, units }) {
  const tasks = useMemo(() => fleetAssignments({ maritimeOrders, units, country }), [maritimeOrders, units, country]);
  const reports = useMemo(() => seaReports({ battles, blockades, country, date }), [battles, blockades, country, date]);
  const dates = useMemo(() => fleetRefits({ fleets, refits, country, date }), [fleets, refits, country, date]);
  return { reports, dates, tasks };
}

// A heading stencilled on the plate, ruled off to the right (as the drawer's own are).
const Heading = ({ children, style = null }) => (
  <div style={{ alignItems: "center", display: "flex", gap: "0.55rem", ...style }}>
    <div style={stencilStyle}>{children}</div>
    <div aria-hidden="true" style={{ background: "rgba(201,165,76,0.3)", flex: 1, height: "1px" }} />
  </div>
);

//   fleets     the player's fleets (fleetOps.js fleetsOf); picked, the id of the one picked out
//   enemies    the countries the player is at war with; convoys, its convoys at sea
//   locked     nothing can be ordered now
//   tool, station   the tool in hand, and what a click orders for the fleet
//   onPick(id), onOrder(op), onPlace("move" | "patrol"), onClose()
export const FleetsPlate = (props) => {
  const { isMobile, fleets, picked, enemies, convoys, locked, tool, station, onPick, onOrder, onPlace, onClose } = props;
  const { reports, dates, tasks } = useSeaBrief(props);
  const rail = useWarRoom((state) => state.rail);
  const fleet = fleets.find((entry) => entry.id === picked) ?? null;
  // The first is picked out while none is (and when the one picked is gone).
  useEffect(() => {
    if (!fleet && fleets.length > 0) onPick(fleets[0].id);
  }, [fleet, fleets, onPick]);
  const [enemy, setEnemy] = useState("");
  const [convoy, setConvoy] = useState("");
  const target = enemies.includes(enemy) ? enemy : enemies[0] ?? "";
  const task = tasks.get(fleet?.id);
  const trade = props.tradeEnabled !== false;
  const war = target && missionWar(props.wars, props.country, target);
  const restrict = war ? "restrict|" + war.id : "";
  const covered = convoys.some((entry) => entry.id === convoy) ? convoy : convoys[0]?.id ?? "";
  const held = !fleet || fleet.pending || !!fleet.fittingUntil || fleet.committed;
  const withdrawing = withdrawingForRefit(props.refits, fleet?.id, props.country, props.date);
  const off = locked || held || withdrawing;
  const stopDisabled = locked || held || !(fleet?.order || task);
  const placing = (kind) => tool === "fleet" && (station || "move") === kind;
  return (
    <div role="dialog" aria-label="Fleets" data-oh-war-room-fleets="" className="ef-naval-panel" style={besideRailStyle(rail, isMobile)}>
      <div style={{ alignItems: "center", display: "flex", gap: "0.5rem" }}>
        <div className="ef-sea-head"><WarIcon name="navy" size="1.1em" />Naval control</div>
        <button type="button" onClick={onClose} style={linkStyle}>Close</button>
      </div>
      {props.notice && <div role="alert" style={{ ...softText, color: "#ffb4a8" }}>{props.notice}</div>}
      <NavalControl {...props} reports={reports} />
      {reports.length > 0 && <SeaReports reports={reports} />}
      <Heading>Fleets</Heading>
      {fleets.length === 0 && <div style={softText}>You have no fleets.</div>}
      <div role="listbox" aria-label="Your fleets" style={{ display: "flex", flexDirection: "column", flexShrink: 0, gap: "0.2rem", maxHeight: "9rem", overflowY: "auto" }}>
        {fleets.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="option"
            aria-selected={entry.id === picked}
            className="oh-tap"
            data-oh-war-room-fleet-key={entry.id}
            onClick={() => onPick(entry.id)}
            style={{ ...trayStyle(entry.id === picked), alignItems: "baseline", color: BONE, cursor: "pointer", display: "flex", gap: "0.45rem", padding: "0.3rem 0.45rem", textAlign: "left" }}
          >
            <span data-no-translate style={{ flex: 1, fontSize: "0.78rem", fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{entry.name}</span>
            <span style={{ ...softText, maxWidth: "60%" }}>{entry.strength}% · <FleetStatus fleet={entry} refit={dates.get(entry.id)} task={tasks.get(entry.id)} /></span>
          </button>
        ))}
      </div>
      {fleet && (
        <>
          <div className="ef-sea-report" data-ef-fleet-course="" aria-live="polite">
            <div className="ef-sea-line">
              <WarIcon name="navy" size="1.3em" />
              <strong data-no-translate>{fleet.name}</strong>
              <Locate point={fleet} />
            </div>
            <RefitLine date={dates.get(fleet.id)} />
            {withdrawing ? <span data-ef-refit-locked="">Withdrawing for refit. New orders are unavailable.</span> : !off && placing("move") ? <>Pick a destination at sea on the map.</> :
              !off && placing("patrol") ? <>Pick a patrol station at sea on the map.</> :
              !off && placing("screen") ? <>Pick a place at sea to protect commercial shipping.</> :
              !off && restrict && placing(restrict) ? <>Pick a place at sea to restrict all shipping, including neutral vessels.</> :
              <OrderLine fleet={fleet} task={task} />}
          </div>
          <Heading>Posture</Heading>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.25rem" }}>
            {POSTURE_KEYS.filter(posture => posture !== "blockade" && posture !== "transit").map((posture) => (
              <button
                key={posture}
                type="button"
                className="oh-tap"
                aria-pressed={(!task || task.mission === "ports") && fleet.posture === posture}
                data-oh-war-room-posture={posture}
                disabled={off}
                onClick={() => onOrder({ op: "posture", unit: fleet.id, posture })}
                style={smallKey((!task || task.mission === "ports") && fleet.posture === posture, off)}
              ><PostureKey posture={posture} /></button>
            ))}
          </div>
          <Heading style={{ marginTop: "0.2rem" }}>Orders</Heading>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.25rem" }}>
            <button type="button" className="oh-tap" aria-pressed={placing("move")} disabled={off} onClick={() => onPlace("move")} title="Sail to a place at sea: click it on the map" style={smallKey(placing("move"), off)}>Sail to</button>
            <button type="button" className="oh-tap" aria-pressed={placing("patrol")} disabled={off} onClick={() => onPlace("patrol")} title="Patrol a place at sea: click it on the map" style={smallKey(placing("patrol"), off)}>Patrol at</button>
            {trade && <button type="button" className="oh-tap" aria-pressed={placing("screen")} disabled={off}
              onClick={() => onPlace("screen")} style={smallKey(placing("screen"), off)}>Protect shipping</button>}
            <button type="button" className="oh-tap" disabled={stopDisabled} onClick={() => onOrder({ op: "stand", unit: fleet.id })} style={smallKey(false, stopDisabled)}>Call off</button>
          </div>
          {trade && <div style={softText}>Protect shipping at sea to reduce trade disruption, even in peacetime.</div>}
          {enemies.length > 0 && (
            <>
              <Heading style={{ marginTop: "0.2rem" }}>Trade restrictions</Heading>
              <div style={{ display: "flex", gap: "0.35rem" }}>
                <select data-no-translate value={target} disabled={off || Boolean(restrict && placing(restrict))} onChange={(event) => setEnemy(event.target.value)} aria-label="Opposing country" style={selectStyle}>
                  {enemies.map((name) => <option key={name} value={name}>{name}</option>)}
                </select>
                <button type="button" className="oh-tap" disabled={off || !target} onClick={() => onOrder({ op: "blockade", unit: fleet.id, country: target })} style={smallKey(false, off || !target)}>Blockade</button>
              </div>
              <div style={softText}>Blockade the nearest reachable coast of this country.</div>
              {trade && restrict && <>
                <div role="note" style={{ ...softText, color: "#e2c680" }}>Restricting a sea lane disrupts trade for every country using it, including neutrals.</div>
                <button type="button" className="oh-tap" aria-pressed={placing(restrict)} disabled={off}
                  onClick={() => onPlace(restrict)} style={smallKey(placing(restrict), off)}>
                  {placing(restrict) ? <>Cancel placement</> : <>Restrict international traffic</>}
                </button>
              </>}
            </>
          )}
          {convoys.length > 0 && (
            <>
              <Heading style={{ marginTop: "0.2rem" }}>Escort a convoy</Heading>
              <div style={{ display: "flex", gap: "0.35rem" }}>
                <select data-no-translate value={covered} disabled={off} onChange={(event) => setConvoy(event.target.value)} aria-label="The convoy to escort" style={selectStyle}>
                  {convoys.map((entry) => <option key={entry.id} value={entry.id}>{[entry.kind, entry.to?.name].filter(Boolean).join(" · ")}</option>)}
                </select>
                <button type="button" className="oh-tap" disabled={off || !covered} onClick={() => onOrder({ op: "escort", unit: fleet.id, transport: covered })} style={smallKey(false, off || !covered)}>Escort</button>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
};

// The drawer keeps the last report even when no fleet came home.
//   onPick(id)   the fleet is picked out on the plate beside the rail
export const FleetsList = (props) => {
  const { fleets, picked, onPick } = props;
  const { reports, dates, tasks } = useSeaBrief(props);
  if (!fleets.length && !reports.length) return null;
  return (
    <>
      <Heading style={{ marginTop: "0.8rem" }}>Fleets</Heading>
      <SeaReports reports={reports} />
      {!fleets.length && <div style={softText}>You have no fleets.</div>}
      {fleets.map((fleet) => (
        <div key={fleet.id} data-oh-war-room-fleet={fleet.id} style={{ ...trayStyle(fleet.id === picked), display: "flex", gap: "0.55rem", marginTop: "0.3rem", padding: "0.4rem 0.5rem" }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div data-no-translate style={{ fontSize: "0.8rem", fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{fleet.name}</div>
            <div style={softText}>{fleet.strength}% strength · <FleetStatus fleet={fleet} refit={dates.get(fleet.id)} task={tasks.get(fleet.id)} /></div>
            <RefitLine date={dates.get(fleet.id)} />
            <div style={softText}><OrderLine fleet={fleet} task={tasks.get(fleet.id)} /></div>
          </div>
          <button type="button" className="oh-tap" onClick={() => onPick(fleet.id)} title="Pick out this fleet" style={{ ...linkStyle, alignSelf: "center", flex: "0 0 auto" }}>Pick</button>
        </div>
      ))}
    </>
  );
};
