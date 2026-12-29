/*! Open Historia — the war room's aircraft: Deploy Aircraft © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import React, { useMemo, useState } from "react";
import { diffGameDays, formatGameDateReadable } from "../../runtime/gameDates.js";
import { AirBasing, useAirChart } from "./AirBasing.jsx";
import { useWarRoom } from "../Map/warRoomStore.js";
import { WarIcon } from "./WarAtlasKit.jsx";
import { AIR_TINT, airControl, airDebrief, airPicture } from "./warAirMission.js";
import { placeName } from "./warRoomData.js";
import { besideRailStyle } from "./warRoomFortify.jsx";
import { AMBER } from "./warRoomTheme.js";
import "./warAirMission.css";

const dateLabel = (date) => formatGameDateReadable(date) || date;
const number = (v) => v == null ? "—" : v > 0 && v < 0.1 ? "<0.1" : v.toLocaleString(undefined, { maximumFractionDigits: 1 });

// Both archived and current orders use the same dated debrief.
const KindKey = ({ kind }) => {
  if (kind === "structure") return <>Structure</>;
  if (kind === "city") return <>City</>;
  return <>Troops</>;
};

// What a strike came to, in words.
export const OutcomeLine = ({ strike }) => {
  if (strike.outcome === "unopposed") return <>Unopposed</>;
  if (strike.outcome === "through") return <>Broke through</>;
  if (strike.outcome === "partly") return <>Partial strike</>;
  if (strike.outcome === "turned back") return <>Turned back without bombing</>;
  if (strike.outcome === "out of reach") return <>No flight · Out of range</>;
  return <>No flight · Wing unavailable</>;
};

// What is struck, by its name.
const TargetName = ({ order }) => <span data-no-translate>{placeName(order.target) || order.battlefield || order.country}</span>;

// Keep the report independent of the current wing. It may have moved,
// been reinforced or even been lost since it flew this mission.
const StrikeReport = ({ strike }) => {
  const { flew, reached, friendly, other } = airDebrief(strike);
  if (!flew) return null;
  return <>
    <div className="ef-air-stats">
      <span>Sorties <b>{strike.sorties}</b></span>
      <span>Shot down <b>{strike.down}</b></span>
      <span>Strength lost <b>{strike.lost}</b></span>
    </div>
    {strike.intercepted.length > 0 && <div>
      <strong>Intercepted by</strong>
      {strike.intercepted.map((unit, index) => (
        <div className="ef-air-row" key={index}>
          <span data-no-translate>{[unit.owner, unit.name].filter(Boolean).join(" · ")}</span>
          <span>Strength lost <b>{unit.lost}</b></span>
        </div>
      ))}
    </div>}
    {reached && <>
      {strike.kind === "structure" && <>
        {strike.status === "destroyed" && <div>Structure destroyed</div>}
        {strike.status === "damaged" && <div>Structure damaged</div>}
        {["active", "inactive", "under_construction"].includes(strike.status) && <div>Structure still standing</div>}
      </>}
      {strike.kind === "city" && <>
        {strike.dead > 0 && <div>About {strike.dead.toLocaleString()} killed.</div>}
        {strike.weariness > 0 && <div><span data-no-translate>{strike.country}</span> · War weariness +{strike.weariness.toLocaleString()}</div>}
      </>}
      {strike.kind === "troops" && !other && !friendly && <div>No formations hit.</div>}
      {other + friendly > 0 && <div>Formations hit <b>{other + friendly}</b></div>}
      {strike.hits.map((hit, index) => hit.n > 0 && <div key={index} className="ef-air-row" data-ef-air-hit={hit.own ? "own" : "other"}>
        <span data-no-translate>{hit.country}</span>
        <span>{hit.n} hit · Strength lost {hit.lost}</span>
      </div>)}
      {friendly > 0 && <strong className="ef-air-warning">Friendly formations hit <b>{friendly}</b></strong>}
    </>}
  </>;
};

export function Legacy({ legacy, locked, onCallOff }) {
  if (!legacy || !(legacy.orders.length || legacy.flown.length)) return null;
  return <>
    {legacy.orders.map((order) => (
      <div key={order.id} data-ef-air-legacy="" className="ef-air-mission">
        <strong>{order.departure ? <>Strike ordered</> : <>Strike saved before air operations</>}</strong>
        <div><KindKey kind={order.kind} /> · <TargetName order={order} /></div>
        <button type="button" disabled={locked} onClick={() => onCallOff(order.unit)}>Call off strike</button>
      </div>
    ))}
    {legacy.flown.length > 0 && <details>
      <summary>Previous strike reports</summary>
      {legacy.flown.map((strike) => (
        <div className="ef-air-mission" key={strike.id}>
          <div className="ef-air-row">
            <strong><OutcomeLine strike={strike} /></strong>
            <span data-no-translate>{dateLabel(strike.date)}</span>
          </div>
          <div><KindKey kind={strike.kind} /> · <TargetName order={strike} /></div>
          <StrikeReport strike={strike} />
        </div>
      ))}
    </details>}
  </>;
}

function Assignment({ mission, reason }) {
  if (reason === "unbased") return <>Awaiting an airfield</>;
  if (reason === "empty") return <>No aircraft available</>;
  if (reason === "crews") return <>Awaiting crews</>;
  if (reason === "maintenance") return <>Under maintenance</>;
  if (reason === "weather") return <>Weather prevents flight</>;
  if (reason === "range") return <>Front out of range</>;
  if (reason === "depleted") return <>No strength left</>;
  if (reason === "reserve") return <>Held in reserve</>;
  if (reason === "no-target") return <>No eligible mission</>;
  if (reason === "conserve") return <>Resting to conserve aircraft</>;
  if (reason === "grounded" || mission === "grounded") return <>Grounded</>;
  if (mission === "support") return <>Ground support</>;
  if (mission === "interdiction") return <>Interdiction</>;
  if (mission === "recon") return <>Reconnaissance</>;
  if (mission === "intercept") return <>Interception</>;
  if (mission === "strike") return <>Ground attack</>;
  if (mission === "naval") return <>Naval patrol</>;
  if (mission === "defense") return <>Home defense</>;
  if (mission === "pending") return <>Awaiting assignment</>;
  if (mission === "reserve") return <>Reserve</>;
  return <>No report</>;
}

function PriorityHint({ value }) {
  if (value === "superiority") return <>Favor interceptions to weaken enemy air missions.</>;
  if (value === "support") return <>Give close support to troops fighting on this front.</>;
  if (value === "defense") return <>Favor home defense and interceptions.</>;
  if (value === "conserve") return <>Limit deployments and rest weakened wings.</>;
  return <>Command assigns wings each day as fighting, range and weather allow.</>;
}

function Control({ picture, record }) {
  const { margin, share, sides, effects } = picture;
  const [ours, theirs] = sides;
  const observed = margin != null;
  const control = airControl(margin);
  const ops = picture.operation;
  const activeEffects = ["support", "recon", "interdiction", "intercept"].filter((key) => effects?.[key] > 0);
  return (
    <section className="ef-air-control" data-ef-air-control={control} style={{ "--air-marker": AIR_TINT[control] }}>
      <div className="ef-air-row">
        <strong>{!observed ? <>No air report</> : control === "contested" ? <>Contested front</>
          : margin > 0 ? <>Friendly air advantage</> : <>Enemy air advantage</>}</strong>
        {observed && record.asOf && <span data-no-translate>{dateLabel(record.asOf)}</span>}
      </div>
      <div className="ef-air-legend" title="Local control where aircraft flew">
        <span style={{ "--tint": AIR_TINT.friendly }}>Friendly</span>
        <span style={{ "--tint": AIR_TINT.contested }}>Contested</span>
        <span style={{ "--tint": AIR_TINT.enemy }}>Enemy</span>
      </div>
      {!observed && <div>No local control reported yet. The dashed circle shows range.</div>}
      <div className="ef-air-sides">
        <span data-no-translate>{ours.names.join(" · ")}</span>
        {theirs.names.length > 0 && <span data-no-translate>{theirs.names.join(" · ")}</span>}
      </div>
      {observed && <>
        <div className="ef-air-balance" aria-hidden="true"><div style={{ width: share + "%" }} /></div>
        <div className="ef-air-band">Contested at 45–55% air power</div>
        <div className="ef-air-table">
          <b>{number(share)}%</b><span>Front air power</span><b>{number(100 - share)}%</b>
          <b>{number(ours.wings)}</b><span>Wings</span><b>{number(theirs.wings)}</b>
          {ours.sorties != null && <>
            <b>{number(ours.sorties)}</b><span>Daily sorties</span><b>{number(theirs.sorties)}</b>
            <b>{number(ours.loss)}</b><span>Daily strength lost</span><b>{number(theirs.loss)}</b>
          </>}
        </div>
        <div className="ef-air-sides">
          <span><Assignment mission={ours.mission} /></span>
          <span><Assignment mission={theirs.mission} /></span>
        </div>
        {(activeEffects.length > 0 || picture.strike > 0 || ops) && <details>
          <summary>Mission effects</summary>
          <div className="ef-air-effects">
          {ops?.drones > 0 && <div className="ef-air-row">Drone scouting <strong>+{number(ops.recon * 100)}%</strong></div>}
          {ops?.disruption > 0 && diffGameDays(ops.date, ops.repairs) > 0 &&
            <div className="ef-air-row">Missile disruption <strong>-{number(ops.disruption * 100)}%</strong></div>}
          {picture.strike > 0 && <div className="ef-air-row" data-ef-air-effect="strike">
            Strike coverage <strong>{number(picture.strike * 100)}%</strong>
          </div>}
          {activeEffects.map((key) => (
            <div className="ef-air-row" key={key} data-ef-air-effect={key}>
              {key === "support" && <>Attack and defense</>}
              {key === "recon" && <>Attack from scouting</>}
              {key === "interdiction" && <>Enemy movement speed</>}
              {key === "intercept" && <>Enemy mission strength</>}
              <strong>{key === "support" || key === "recon" ? "+" : "−"}{number(effects[key] * 100)}%</strong>
            </div>
          ))}
          </div>
        </details>}
      </>}
    </section>
  );
}

function Wing({ wing, selected, pick, away = false }) {
  return (
    <button className="ef-air-wing" type="button" data-ef-air-wing="" aria-pressed={selected} onClick={pick}>
      <span className="ef-air-row">
        <b>{wing.delivery ? <>Delivered aircraft</> : wing.name ? <span data-no-translate>{wing.name}</span> : <>Wing {wing.number}</>}</b>
        <span>{number(wing.strength)}%</span>
      </span>
      {wing.aircraft != null && <span>Aircraft {number(wing.aircraft)} · Serviceable {number(wing.ready)}</span>}
      <span className="ef-air-strength" aria-hidden="true"><span style={{ width: wing.strength + "%" }} /></span>
      <span>{wing.trainingUntil ? <>Training until {dateLabel(wing.trainingUntil)}</> : <Assignment {...wing} />}{wing.battlefield && away && <span data-no-translate> &middot; {wing.battlefield}</span>}</span>
    </button>
  );
}

function TurnReport({ report, date, units, country }) {
  if (!report.length) return null;
  return (
    <details>
      <summary>All missions this turn</summary>
      <div className="ef-air-row">
        <b>Total sorties</b><strong>{number(report.reduce((sum, r) => sum + (r.sorties ?? 0), 0))}</strong>
      </div>
      {date && <div>Through <span data-no-translate>{dateLabel(date)}</span></div>}
      {report.map((row, i) => <div key={i} className="ef-air-report">
        <strong><Assignment mission={row.mission} /></strong>
        {row.battlefield && <span data-no-translate> · {row.battlefield}</span>}
        {row.station && row.mission === "naval" && <div data-no-translate>
          {units?.find((u) => u.id === row.station && u.ownerCode === country && u.type === "naval")?.name}
        </div>}
        <div className="ef-air-row">
          <span>Sorties <b>{number(row.sorties)}</b></span>
          <span>Strength lost <b>{number(row.loss)}</b></span>
          {row.aircraftLost != null && <span>Aircraft lost <b>{number(row.aircraftLost)}</b></span>}
        </div>
      </div>)}
    </details>
  );
}

function NationalRoster({ picture, capabilities }) {
  const { local, away, stock } = picture;
  const known = capabilities.aircraft != null;
  if (!known && !stock?.delivered) return null;
  const wings = [...local, ...away].filter(w => known || w.delivery);
  const sum = (field, rows = wings) => rows.reduce((total, wing) => total + (wing[field] ?? 0), 0);
  const lost = (known ? stock?.lost ?? 0 : 0) + (stock?.aidLost ?? 0);
  const remaining = Math.max(0, (capabilities.aircraft ?? 0) - (stock?.lost ?? 0))
    + Math.max(0, (stock?.delivered ?? 0) - (stock?.aidLost ?? 0));
  return <section>
    <strong>{known ? <>National aircraft</> : <>Delivered aircraft only</>}</strong>
    <div className="ef-air-stats">
      <span>Total <b>{number(remaining)}</b></span>
      <span>Serviceable <b>{remaining > 0 && !wings.some(w => w.ready != null) ? <>Unreported</> : number(sum("ready"))}</b></span>
      <span>Lost to date <b>{number(lost)}</b></span>
    </div>
    <div className="ef-air-row">
      <span>Assigned here <b>{number(sum("assigned", local))}</b></span>
      <span>Flew here today <b>{number(sum("flown", local))}</b></span>
    </div>
    {wings.every(w => w.ready != null) && sum("aircraft") > sum("ready") && <div>Grounded or awaiting maintenance <b>{number(sum("aircraft") - sum("ready"))}</b></div>}
  </section>;
}

function ModernOperations({ picture, capabilities, disabled, onDelegation }) {
  const { stock, operation: row, priority, policy } = picture;
  const drones = Math.max(0, capabilities.drones - (stock?.droneLosses ?? 0));
  const missiles = Math.max(0, capabilities.missiles - (stock?.launches ?? 0));
  if (!capabilities.drones && !capabilities.missiles && !row) return null;
  const repairing = diffGameDays(row?.date, row?.repairs) > 0;
  return <section>
    <strong>Delegated operations</strong>
    {capabilities.drones > 0 && <button type="button" disabled={disabled} aria-pressed={policy?.drones !== false}
      onClick={() => onDelegation(priority, { drones: policy?.drones === false })}>
      Drone reconnaissance · {policy?.drones === false ? <>Off</> : <>Automatic</>} · {number(drones)} left
    </button>}
    {capabilities.missiles > 0 && <button type="button" disabled={disabled} aria-pressed={policy?.missiles !== false}
      onClick={() => onDelegation(priority, { missiles: policy?.missiles === false })}>
      Missile strikes · {policy?.missiles === false ? <>Off</> : <>Automatic</>} · {number(missiles)} left
    </button>}
    <div>These orders apply here. All fronts share the same stock.</div>
    {row?.drones > 0 && <div className="ef-air-report">
      <div className="ef-air-row"><b>Drone patrol</b><span data-no-translate>{dateLabel(row.date)}</span></div>
      <div>Deployed {row.drones} · Lost {row.down} · Defence {number(row.defence * 100)}%</div>
      <div>Attack from scouting +{number(row.recon * 100)}%</div>
      {row.recon >= .01 ? <>Movement reports available today.</> : <>Too little evidence to confirm movement.</>}
    </div>}
    {row?.missiles > 0 && <div className="ef-air-report">
      <div className="ef-air-row"><b>Last missile strike</b><span data-no-translate>{dateLabel(row.strikeDate)}</span></div>
      <div>Launched {row.missiles} · Intercepted {row.intercepted}</div>
      {!row.disruption ? <>No confirmed disruption.</> : repairing ? <>
        <div>Enemy movement speed −{number(row.disruption * 100)}%</div>
        <div>Routes restored on <span data-no-translate>{dateLabel(row.repairs)}</span></div>
      </> : <>Military routes repaired.</>}
    </div>}
  </section>;
}

export function AircraftPlate({ world, game, onBasing, onRaid, navies, capabilities = {}, onDelegation, isMobile, country, record, side, campaign, units, reach, legacy, locked, shared, notice, onPriority, onCallOff, onClose }) {
  const rail = useWarRoom((state) => state.rail);
  const picture = useMemo(() => airPicture({ campaign, country, record, side, units, date:game.gameDate }), [campaign, country, record, side, units, game.gameDate]);
  const { priority, local, away, report } = picture;
  const requested = useWarRoom(state => state.wing);
  const [picked, pick] = useState(requested);
  const wing = local.find((item) => item.id === picked) ?? away.find((item) => item.id === picked)
    ?? local[0] ?? away.find((item) => !item.battlefield && !item.station && item.strength > 0);
  const active = record.status === "active";
  const available = active && !shared && reach > 0;
  const chart = useAirChart(world, game, available);

  return (
    <div role="dialog" aria-label="Air operations" className="ef-air-plate" data-oh-war-room-aircraft="" style={besideRailStyle(rail, isMobile)}>
      <header>
        <WarIcon name="air" size="1.6em" color={AMBER} />
        <div>
          <strong>Air operations</strong>
          <div data-no-translate>{record.name}</div>
        </div>
        <div className="ef-air-buttons">
          {available && <button type="button" disabled={!chart} onClick={() => {
            const field = document.getElementById("ef-air-fields");
            field?.scrollIntoView({ block:"center" });
            field?.focus({ preventScroll:true });
          }}>Wings</button>}
          <button type="button" onClick={onClose}>Close</button>
        </div>
      </header>
      <Control {...{ picture, record }} />
      {!shared && <NationalRoster {...{ picture, capabilities }} />}
      <section>
        <div className="ef-air-row"><strong>Standing priority</strong><span data-no-translate>{country}</span></div>
        <select aria-label="Standing priority" data-ef-air-priority="" value={priority} disabled={locked || !available}
          onChange={(event) => onPriority(event.target.value)}>
          <option value="auto">Automatic</option>
          <option value="superiority">Air superiority</option>
          <option value="support">Ground support</option>
          <option value="defense">Defensive operations</option>
          <option value="conserve">Conserve aircraft</option>
        </select>
        <div role="status">
          {shared ? <>Air priorities are read-only in a shared game.</>
            : record.status === "frozen" ? <>A ceasefire has paused operations on this front.</>
            : !active ? <>Select an active front to set an air priority.</>
            : !reach ? <>Air priorities are unavailable in this era.</>
            : <PriorityHint value={priority} />}
        </div>
        {notice && <div data-no-translate className="ef-air-warning">{notice}</div>}
      </section>
      {available && <AirBasing key={JSON.stringify([game.gameDate, picked])} {...{ world, game, chart, picture, side, locked, onBasing, onRaid, navies, picked, pick }}
        zones={record.asOf === game.gameDate ? record.brief?.air?.zones : null} front={record.name} />}
      {!shared && <ModernOperations {...{ picture, capabilities, onDelegation }} disabled={locked || !available} />}
      <section>
        <div className="ef-air-row">
          <strong>Wing readiness</strong>
          {campaign?.asOf && <span data-no-translate>{dateLabel(campaign.asOf)}</span>}
        </div>
        {!local.length && <div className="ef-air-idle">
          {!campaign?.asOf ? <>Awaiting the first daily assignment.</>
            : !away.length ? <>No wings available.</>
            : <>No wings assigned to this front.</>}
        </div>}
        {local.map((item) => <Wing key={item.id} wing={item} selected={wing === item} pick={() => pick(item.id)} />)}
        {away.length > 0 && <details open={!local.length}>
          <summary>Other wings ({away.length})</summary>
          {away.map((item) => <Wing key={item.id} wing={item} selected={wing === item} pick={() => pick(item.id)} away />)}
        </details>}
      </section>
      <TurnReport units={units} country={country} report={report} date={campaign?.asOf} />
      <Legacy {...{ legacy, locked, onCallOff }} />
    </div>
  );
}
