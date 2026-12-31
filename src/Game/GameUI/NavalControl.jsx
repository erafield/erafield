/*! erafield | The naval chart and its key. AGPL-3.0-or-later. */
import React, { useEffect, useMemo, useState } from "react";
import { missionWar } from "../../runtime/naval/maritimeRules.js";
import { formatGameDateShort } from "../../runtime/gameDates.js";
import { shippingReport } from "./warSea.js";
import { warRegions } from "../../runtime/naval/seaControl.js";
import { warRoomChart } from "../AI/gameplayLazy.js";
import { seasForMap } from "../AI/placement.js";
import { navalFeatures, sectorName } from "../Map/navalRegions.js";
import { setWarRoom } from "../Map/warRoomStore.js";
import { focusWarPoint, WarIcon } from "./WarAtlasKit.jsx";
import { AIR_TINT } from "./warAirMission.js";

function Status({ state }) {
  if (state === "friendly") return <>Friendly</>;
  if (state === "contested") return <>Contested</>;
  if (state === "enemy") return <>Enemy</>;
  return <>Unknown</>;
}

function Sector({ region, seas, active }) {
  const name = sectorName(region, seas);
  const pct = region.share == null ? null : Math.round(region.share * 100);
  return (
    <button type="button" className="ef-sea-area" data-ef-sea-region={region.id}
      data-state={region.state} data-selected={active} style={{ "--sea": AIR_TINT[region.state] }}
      title="Show on map" onClick={() => focusWarPoint(...region.point)}>
      <span className="ef-sea-line"><strong data-no-translate>{name}</strong><WarIcon name="loc" size="1.1em" /></span>
      <span className="ef-sea-line"><b><Status state={region.state} /></b>
        {pct != null && <span>{pct}% friendly</span>}
      </span>
      {pct != null && <span className="ef-sea-balance" aria-hidden="true"><span style={{ width: pct + "%" }} /></span>}
    </button>
  );
}

function Shipping({ traffic, date }) {
  const report = shippingReport(traffic, date);
  if (!report) return null;
  return <details data-ef-shipping="">
    <summary>Commercial traffic · {report.interrupted} of {report.lanes.length} lanes disrupted</summary>
    <p><span data-no-translate>{formatGameDateShort(report.date)}</span> · Affected markets {report.affected}</p>
    {report.lanes.map((lane, i) => <button key={i} type="button" className="ef-sea-area"
      style={{ "--sea": lane.flow < 100 ? AIR_TINT.contested : AIR_TINT.friendly }}
      title="Show on map" onClick={() => focusWarPoint(lane.lng, lane.lat)}>
      <span className="ef-sea-line"><strong data-no-translate>{lane.name}</strong><WarIcon name="loc" size="1.1em" /></span>
      <span className="ef-sea-line"><b>{lane.flow}% passing</b><span>{lane.diverted}% diverted</span></span>
      {lane.restricted && <span>Restrictions in force. </span>}
      {lane.protected && <span>Escort on station. </span>}
      {lane.countries.length > 0 && <span data-no-translate>{lane.countries.join(", ")}</span>}
    </button>)}
  </details>;
}

export function NavalControl({ units, country, wars, warId, seas, picked, reports, date, maritimeTraffic, tradeEnabled }) {
  const [chart, setChart] = useState(undefined);
  const sectors = useMemo(() => warRegions({ wars, warId, units, country, date,
    battles: reports.filter(r => r.kind === "battle").map(r => r.battle) }), [wars, warId, units, country, reports, date]);
  useEffect(() => {
    let live = true;
    setChart(undefined);
    warRoomChart().then(c => { if (live) setChart(c); }, () => { if (live) setChart(null); });
    return () => { live = false; };
  }, [country, warId]);
  const names = useMemo(() => seasForMap({ declared: seas,
    regionAt: chart ? point => chart.holds(country, ...point) != null : null }), [seas, country, chart]);
  useEffect(() => {
    if (!chart || !sectors.length) return;
    const frame = requestAnimationFrame(() => { setWarRoom({ seaRegions: navalFeatures(chart, sectors) }); });
    return () => { cancelAnimationFrame(frame); setWarRoom({ seaRegions: null }); };
  }, [chart, sectors]);

  const atWar = Boolean(missionWar(wars, country, "", warId));
  const selected = sectors.find(s => s.fleets.some(f => f.id === picked)) ?? sectors[0];
  const row = s => <Sector region={s} seas={names} active={selected === s} key={s.id}/>;
  return (
    <div className="ef-sea-control" data-ef-sea-control="">
      {atWar && <div className="ef-sea-key">
        {Object.keys(AIR_TINT).map(state => <span key={state}><i style={{ background: AIR_TINT[state] }}/><Status state={state} /></span>)}
      </div>}
      {selected ? row(selected) : atWar ? <p>No fleets on station in this war.</p> :
        <p>Peacetime patrols are available. Sea control is reported during war.</p>}
      {sectors.length > 1 && <details>
        <summary>Other sea regions ({sectors.length - 1})</summary>
        {sectors.filter(s => s !== selected).map(row)}
      </details>}
      {atWar && <p>Fleet strength sets control. At 45–55% the region is contested. Control limits blockades.</p>}
      {tradeEnabled !== false && <Shipping traffic={maritimeTraffic} date={date} />}
      {chart === undefined && <p role="status">Reading the sea chart…</p>}
      {chart === null && <p role="status">Sea chart unavailable.</p>}
    </div>
  );
}
