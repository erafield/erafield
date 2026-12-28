/*! erafield | Campaign membership. AGPL-3.0-or-later. */
import React,{useContext,useState} from "react";
import {Country,CountryContext} from "./InstitutionCountries.jsx";
import {institutionMembershipDisplayLabel} from "./institutionMembershipPresentation.js";
import {formatGameDateReadable} from "../../runtime/gameDates.js";
const key=s=>String(s??"").trim().toLowerCase();

export default function InstitutionRoster({members,player,rights,canManage,actions}){
  const lookup=useContext(CountryContext);
  const [query,search]=useState("");
  const [filter,setFilter]=useState("");
  const [expanded,expand]=useState("");
  const matches=members.filter(m=>(!filter||m.status===filter)&&
    (lookup?.(m.polity)?.search||[key(m.polity)]).some(value=>value.includes(key(query))));
  const mine=m=>key(player)===key(m.polity);
  const title=m=>lookup?.(m.polity)?.short||m.polity;
  matches.sort((a,b)=>Number(mine(b))-Number(mine(a))||title(a).localeCompare(title(b)));
  return <section className="oh-ic-members-directory">
    <div className="ia-filters">
      <input type="search" value={query} onChange={e=>search(e.target.value)} aria-label="Search members" placeholder="Search by country or official name"/>
      <select aria-label="Filter by membership status" value={filter} onChange={e=>setFilter(e.target.value)}>
        <option value="">All statuses ({members.length})</option>
        {[...new Set(members.map(m=>m.status))].map(s=><option key={s} value={s}>{s} ({members.filter(m=>m.status===s).length})</option>)}
      </select>
    </div>
    <div className="ia-columns ia-label"><span>Country</span><span>In the Council</span><span>Joined</span></div>
    {!matches.length&&<p role="status">{members.length?"No matching countries.":"No members yet."}</p>}
    {matches.map(m=>{
      const open=expanded===m.polity;
      const right=rights.get(key(m.polity));
      const status=institutionMembershipDisplayLabel(m);
      const power=right?.veto?"Can veto":right?"Can vote":"No vote";
      return <div key={m.polity} className="ia-member">
        <button className="ia-columns" type="button" aria-expanded={open} onClick={()=>expand(open?"":m.polity)}>
          <span className="ia-who"><Country polity={m.polity}/>{mine(m)&&<span className="ia-tag">You</span>}</span>
          <span className={right?"ia-positive":""}>{status!=="member"&&<small>{status}</small>}{power}</span>
          <span>{formatGameDateReadable(m.since,"YYYY")||m.since||"–"}</span><span aria-hidden="true">{open?"−":"›"}</span>
        </button>
        {open&&<div className="ia-card ia-stack">
          <strong>{status}{m.since&&" · "+(formatGameDateReadable(m.since)||m.since)}</strong>
          <div>{right?right.description:"This country cannot vote on ordinary proposals."}</div>
          {m.conditions&&<p data-no-translate>{m.conditions}</p>}
          {canManage&&!mine(m)&&actions(m)}
        </div>}
      </div>;
    })}
  </section>;
}
