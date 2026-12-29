/*! erafield — institution navigation and Council reading mode. AGPL-3.0-or-later. */
import React, { useState } from "react";
import { formatGameDateReadable } from "../../runtime/gameDates.js";
import mosaic from "../../../branding/Logo-V3/erafield_globe_transparent_2048.svg";
import { activeInstitutionAgendaCount } from "./institutionCommandBriefing.js";
import "./institutionAtlas.css";

const paths = {
  brief:"M3 4h18v16H3z M7 9h4v6H7zM14 9h4m-4 3h4m-4 3h4",
  globe:"M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2c-6 5-6 15 0 20 6-5 6-15 0-20",
  search:"M18 18l4 4 M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0",
  expand:"M3 10V3h7M14 3h7v7M21 14v7h-7M10 21H3v-7",
  restore:"M3 10h7V3M14 3v7h7M21 14h-7v7M10 21v-7H3",
  close:"M5 5l14 14M19 5 5 19", plus:"M12 4v16M4 12h16",
  lock:"M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3",
  back:"M20 12H4m7-7-7 7 7 7", date:"M3 5h18v16H3zM7 2v6m10-6v6M3 11h18",
};
export function AtlasIcon({name}) {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]}/></svg>;
}

export default function InstitutionAtlas({children, current, view, playerCountry, gameDate, onClose, flag,
  attention, home, found, founding, open, rows, allRows, channels, unread, Emblem, busy, council, focused, onFocus}) {
  const [query,setQuery] = useState("");
  const world = view === "world" || (current && !current.member);
  const items = (world ? allRows : rows).filter(({institution:i}) =>
    [i.name,i.shortName,i.kind].some(v=>v?.toLowerCase().includes(query.trim().toLowerCase())));
  const hasMail = row => row.member && unread.has(String(channels.get(row.institution.id)?.id));
  const score = row => (hasMail(row)?1000:0) + (row.playerPendingBallotCount || 0)*100
    + activeInstitutionAgendaCount(row.institution,gameDate);
  items.sort((a,b)=>score(b)-score(a));
  const selected = current?.institution;
  return <div className="ef-ia" data-focused={focused || undefined}>
    <header className="ef-ia-top">
      {focused ? <><Emblem institution={selected} size={38}/><strong data-no-translate>{selected.name}</strong></>
        : <><button type="button" className="ef-ia-brand" onClick={()=>home("briefing")} disabled={busy}>
          <img alt="" src={mosaic}/>Institutions</button>
          <div className="ef-ia-player">{flag}<b data-no-translate>{playerCountry}</b><AtlasIcon name="date"/>
            <time>{formatGameDateReadable(gameDate) || gameDate}</time></div></>}
      <div className="ef-ia-actions">
        {!focused && !founding && <button type="button" className="ef-ia-btn" aria-label="Found institution" onClick={found} disabled={busy}>
          <AtlasIcon name="plus"/><span>Found institution</span></button>}
        {council && <button type="button" className="ef-ia-icon" aria-label={focused?"Restore directory":"Expand Council"}
          title={focused?"Restore directory":"Expand Council"} onClick={onFocus}><AtlasIcon name={focused?"restore":"expand"}/></button>}
        {onClose && <button type="button" className="ef-ia-icon" aria-label="Close institutions panel" onClick={onClose}><AtlasIcon name="close"/></button>}
      </div>
    </header>
    <div className="ef-ia-body">
      <aside className="ef-ia-rail" aria-label="Institution directory">
        <button type="button" aria-current={!selected&&!founding&&view==="briefing"?"page":undefined} disabled={busy} onClick={()=>home("briefing")}><AtlasIcon name="brief"/>Briefing{attention>0&&<small className="ia-tag">{attention}</small>}</button>
        <button type="button" aria-current={!selected&&!founding&&view==="world"?"page":undefined} disabled={busy} onClick={()=>home("world")}><AtlasIcon name="globe"/>World directory<small> ({allRows.length})</small></button>
        <button type="button" className="ef-ia-list-title" disabled={busy} onClick={()=>home(world?"world":"my")}>{world?"World directory":"My delegations"}<small> ({world?allRows.length:rows.length})</small></button>
        <label><AtlasIcon name="search"/><input type="search" aria-label="Find an institution" placeholder="Find an institution" value={query} onChange={e=>setQuery(e.target.value)}/></label>
        <div className="ef-ia-list">
          {items.map(row=><button type="button" key={row.institution.id} disabled={busy}
            aria-current={row.institution.id===selected?.id?"page":undefined}
            onClick={()=>open(row)} title={row.institution.name}>
            <Emblem institution={row.institution} size={36}/>
            <span><b data-no-translate>{row.institution.name.length>26 && row.institution.shortName || row.institution.name}</b>
            <small>{row.institution.kind?.replaceAll("_"," ")}</small></span>
          {hasMail(row)?<i aria-label="Unread"/>:row.playerPendingBallotCount>0?<i aria-label="Your vote is needed"/>:null}
          </button>)}
          {!items.length && <p>No institutions match those filters.</p>}
        </div>
        <button type="button" className="ef-ia-all" onClick={()=>home(world?"my":"world")} disabled={busy}>{world?"My delegations":"Explore the world directory"} →</button>
      </aside>
      <div className="ef-ia-main">{children}</div>
    </div>
  </div>;
}
