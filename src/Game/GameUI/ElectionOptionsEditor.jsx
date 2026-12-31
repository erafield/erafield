/*! erafield - optional national election settings. AGPL-3.0-or-later. */
import React, { useState } from "react";
import { nationalElectionWindows } from "../../runtime/electionSettings.js";
import { uiString } from "../../runtime/translator.js";
import {
  authoringInputStyle as input, authoringButtonStyle as button,
  authoringOptionStyle as option, authoringLabelStyle as label,
} from "./scenarioAuthoringStyles.js";

const stack = {display:"grid",minWidth:0,gap:"0.6rem"};
const grid = {...stack,gridTemplateColumns:"repeat(auto-fit,minmax(min(100%,10rem),1fr))",alignItems:"end"};
const card = {...stack,border:"1px solid var(--oh-grey-border)",borderRadius:6,padding:"0.7rem"};
const list = rows => Array.isArray(rows) ? rows : [];
const action = (caption,onClick,disabled=false) =>
  <button type="button" style={{...button,justifySelf:"start"}} {...{onClick,disabled}}>{uiString(caption)}</button>;
const field = (caption,control) => <label style={{...label,...stack,gap:4}}>{uiString(caption)}{control}</label>;
const integer = (caption,value,onChange,min=0,placeholder="") => field(caption,
  <input type="number" step={1} {...{min,placeholder}} style={input} value={value ?? ""}
    onChange={event=>onChange(event.target.value === "" ? undefined : Number(event.target.value))}/>);
const office = kind => kind === "legislative" ? uiString("Legislature") : kind === "head-of-state"
  ? uiString("Head of state") : kind === "head-of-government" ? uiString("Head of government") : uiString("Unspecified");
const compact = object => Object.fromEntries(Object.entries(object).filter(([,value])=>value !== undefined));

function Districts({actor,settings,change,size}) {
  const [selected,setSelected] = useState(0);
  const rows = list(settings.districts);
  const index = Math.min(selected,rows.length-1);
  const district = rows[index];
  const replace = patch => change({districts:rows.map((entry,i)=>i===index ? {...entry,...patch} : entry)});
  const vote = (partyId,votes) => {
    const results = list(district.results).filter(item=>item.partyId!==partyId);
    if (votes !== undefined) results.push({partyId,votes});
    replace({results,totalVotes:results.reduce((sum,item)=>sum+item.votes,0)});
  };
  return <div style={stack}>
    <small>{uiString("Automatic counting under this electoral system needs prior support in every district. Without it, the election stays open.")}</small>
    {district && <>
      <div style={grid}>
        {field("District",<select style={input} value={index} onChange={e=>setSelected(Number(e.target.value))}>
          {rows.map((item,i)=><option style={option} key={i} value={i} data-no-translate>{i+1} · {item.id}</option>)}
        </select>)}
        {field("District name or ID",<input style={input} maxLength={240} value={district.id || ""}
          onChange={e=>replace({id:e.target.value})}/>)}
      </div>
      <div style={grid}>{actor.parties.map(p=><div key={p.id}>
        {integer(uiString("Previous votes for {{party}}",{party:p.name}),list(district.results).find(item=>item.partyId===p.id)?.votes,
          value=>vote(p.id,value))}
      </div>)}</div>
      <small>{uiString("Total votes {{votes}}",{votes:district.totalVotes})}</small>
    </>}
    <div style={grid}>
      {action("Add district",()=>{
        setSelected(rows.length);
        change({districts:[...rows,{id:"",results:[],totalVotes:0}]});
      },!size || rows.length>=Math.min(size,2000))}
      {district && action("Remove district",()=>change({districts:rows.length>1 ? rows.filter((_,i)=>i!==index) : undefined}))}
    </div>
    {size>0 && <small>{uiString("{{count}} of {{size}} districts entered",{count:rows.length,size})}</small>}
  </div>;
}

function Candidates({settings,change,row}) {
  const people=list(settings.nominees);
  const update=(i,patch)=>change({nominees:people.map((p,j)=>i===j ? {...p,...patch} : p)});
  const blank=()=>({id:"",name:"",weight:0});
  if (!people.length) return action("Use candidate estimates",()=>change({mode:"dynamic",nominees:[blank(),blank()]}));
  if (people[0].partyId) return <small>{uiString("Candidates draw support from their sponsoring parties.")}</small>;
  return <details>
    <summary style={{cursor:"pointer"}}>{uiString("Candidate estimates ({{count}})",{count:people.length})}</summary>
    <div style={stack}>
      <small>{uiString("Use relative strengths, such as 3 and 2. The game converts them to shares and adjusts for the incumbent’s approval. It ignores party influence and AI advice.")}</small>
      {people.map((p,i)=><div key={i} style={grid}>
        {field("Candidate name",<input style={input} value={p.name} onChange={e=>update(i,{name:e.target.value})}/>)}
        {field("Person ID",<input style={input} value={p.id} onChange={e=>update(i,{id:e.target.value})}/>)}
        {field("Relative strength",<input style={input} type="number" step="any" min={0} max={100} value={p.weight ?? ""}
          onChange={e=>update(i,{weight:e.target.value==="" ? undefined : Number(e.target.value)})}/>)}
        {action("Remove candidate",()=>change({nominees:people.filter((_,j)=>i!==j)}),people.length<=2)}
      </div>)}
      {action("Add candidate",()=>change({nominees:[...people,blank()]}),people.length>=96)}
      {row.rules.system==="runoff" && !row.rules.finalists &&
        field("Runoff date if needed",<input style={input} type="date" value={settings.runoffDate || ""}
          onChange={e=>change({runoffDate:e.target.value || undefined})}/>)}
      {action("Remove candidate estimates",()=>change({nominees:undefined,runoffDate:undefined}))}
    </div>
  </details>;
}

function DistrictRunoff({actor,settings,change,size}) {
  const transfers=list(settings.runoffTransfers);
  const parties=list(actor.parties);
  const save=items=>change({runoffTransfers:items.length ? items : undefined});
  const update=(i,patch)=>save(transfers.map((x,j)=>i===j ? {...x,...patch} : x));
  const selectParty=(caption,value,options,edit)=>field(caption,
    <select style={input} value={value} onChange={event=>edit(event.target.value)}>
      <option style={option} value="">{uiString("Select a party")}</option>
      {options.map(p=><option style={option} value={p.id} key={p.id} data-no-translate>{p.name || p.id}</option>)}
    </select>);
  const estimates=!!settings.estimateDistricts;
  return <div style={stack}>
    <strong>{uiString("Two-round districts")}</strong>
    <small>{uiString("A candidate needs more than half the votes to win immediately. In all other districts the top two meet again. The outgoing chamber stays in place until the final count.")}</small>
    <div style={grid}>
      {field("District runoff date",<input type="date" style={input} value={settings.runoffDate || ""}
        onChange={event=>change({runoffDate:event.target.value || undefined})}/>)}
      <label style={label}><input type="checkbox" checked={estimates} disabled={!!settings.districts}
        onChange={event=>change({estimateDistricts:event.target.checked || undefined})}/>
        {uiString("Estimate constituencies from national support")}</label>
    </div>
    <small>{estimates
      ? uiString("The simulation creates {{count}} equal-sized districts. It uses prior seats to estimate local strongholds. These districts are fictional.",{count:size || 0})
      : uiString("Enter prior votes for every district below. Remove those entries before switching to estimates.")}</small>
    <label style={label}><input type="checkbox" checked={settings.useRunoffAllies!==false}
      onChange={event=>change({useRunoffAllies:event.target.checked ? undefined : false})}/>
      {uiString("Use coalition and ideology ties")}</label>
    <small>{settings.useRunoffAllies!==false
      ? uiString("If only one finalist shares an eliminated party's governing coalition or ideology family, half of that party's voters back the finalist. Otherwise they abstain.")
      : uiString("Voters for eliminated parties abstain unless you specify a transfer below.")}</small>
    <details>
      <summary style={{cursor:"pointer"}}>{uiString("Vote transfers ({{count}})",{count:transfers.length})}</summary>
      <div style={{...stack,marginTop:"0.5rem"}}>
        <small>{uiString("Each entry overrides party ties. The specified share transfers only when the preferred party qualifies. All remaining voters from the eliminated party abstain.")}</small>
        {transfers.map((row,i)=><div key={i} style={{...grid,gridTemplateColumns:"repeat(auto-fit,minmax(min(100%,13rem),1fr))"}}>
          {selectParty("Eliminated party",row.from,parties.filter(p=>p.id!==row.to &&
            !transfers.some((x,j)=>i!==j && x.from===p.id)),from=>update(i,{from}))}
          {selectParty("Preferred finalist",row.to,parties.filter(p=>p.id!==row.from),to=>update(i,{to}))}
          {field("Support transferred (%)",<input style={input} type="number" min={1} max={100} step={1}
            value={row.percent ?? ""} onChange={e=>update(i,{percent:e.target.value==="" ? undefined : Number(e.target.value)})}/>)}
          {action("Remove transfer",()=>save(transfers.filter((_,j)=>i!==j)))}
        </div>)}
        {action("Add vote transfer",()=>save([...transfers,{from:"",to:"",percent:50}]),
          parties.length<2 || transfers.length>=parties.length)}
      </div>
    </details>
  </div>;
}

function Contest({actor,row,settings,change}) {
  const runoff=row.rules?.system==="district-runoff";
  const oldRunoff=!runoff && (settings.estimateDistricts!==undefined || settings.runoffTransfers ||
    settings.useRunoffAllies!==undefined || (settings.runoffDate && row.kind==="legislative"));
  const g = actor.government;
  const useContext = settings.mode !== "simulated";
  const slate = settings.unopposedSeats!=null;
  const individual = list(settings.nominees).some(p=>!p.partyId);
  const legislative = row.kind === "legislative";
  const incoming = settings.legislatureSeats ?? g.legislatureSeats;
  const size = row.rules?.system === "mixed" ? row.rules.districtCount
    : incoming - (g.legislatureVacancies ?? 0) - (g.legislatureIndependentSeats ?? 0);
  return <div style={card}>
    <strong>{office(row.kind)} <span data-no-translate>{row.contestId} · {row.earliestDate}
      {row.latestDate!==row.earliestDate ? " – "+row.latestDate : ""}</span></strong>
    {legislative && !row.rules && (slate || (useContext && g.legislatureSeats>0 && !g.legislatureIndependentSeats &&
      !g.legislatureVacancies && settings.openingApproval==null && !settings.legislatureSeats && !list(actor.parties).some(p=>p.seats!=null))) &&
      <label style={label}><input type="checkbox" checked={slate} onChange={e=>change({mode:"dynamic",
        unopposedSeats:e.target.checked ? g.legislatureSeats : undefined,openingApproval:undefined})}/>
        {uiString("One unopposed nominee per seat. Record the election without assigning party seats.")}
      </label>}
    {!legislative && ["plurality","runoff"].includes(row.rules?.system) && <Candidates {...{settings,change,row}}/>}
    {runoff && slate && action("Clear unopposed ballot",()=>change({unopposedSeats:undefined}))}
    {oldRunoff && action("Clear two-round district options",()=>change({estimateDistricts:undefined,runoffTransfers:undefined,
      useRunoffAllies:undefined,runoffDate:undefined}))}
    {runoff && <DistrictRunoff {...{actor,settings,change,size}}/>}
    {!slate && <details>
      <summary style={{cursor:"pointer"}}>{uiString("Starting approval")}</summary>
      {field("Approval when support was estimated (%)",<input style={input} type="number" min={0} max={100} step="any"
        placeholder="50" value={settings.openingApproval ?? ""}
        onChange={e=>change({openingApproval:e.target.value==="" ? undefined : Number(e.target.value)})}/>)}
      <small>{uiString("Only later changes from this rating affect the count. Leave blank for a neutral starting point of 50%.")}</small>
    </details>}
    {!slate && !individual && <>
    <div style={grid}>
      {runoff ? <label style={label}><input type="checkbox" checked={!useContext}
        onChange={e=>change({mode:e.target.checked ? "simulated" : "dynamic"})}/>
        {uiString("Include a repeatable swing in party support")}</label>
      : <label style={{...label,display:"flex",alignItems:"center",gap:"0.5rem",alignSelf:"center"}}>
        <input type="checkbox" checked={useContext}
          onChange={event=>change({mode:event.target.checked ? "dynamic" : "simulated"})}/>
        {uiString("Use AI context when available")}
      </label>}
      {legislative && integer("Incoming chamber seats",settings.legislatureSeats,value=>change({legislatureSeats:value}),1,
        g.legislatureSeats ? String(g.legislatureSeats) : "")}
    </div>
    {!runoff && <small>{useContext ? uiString("The game may ask AI about past events and current political conditions. Election rules and campaign data determine the result.")
      : uiString("The game uses campaign data and a small repeatable swing without asking AI about political conditions.")}</small>}
    {legislative && <small>{uiString("Leave the seat count blank to keep the current chamber size. A new size takes effect when the result is confirmed.")}</small>}
    </>}
    {(["mixed","fptp"].includes(row.rules?.system) || runoff && !settings.estimateDistricts || settings.districts) &&
      <details>
        <summary style={{cursor:"pointer"}}>{uiString("District data for automatic counting")}</summary>
        <Districts {...{actor,settings,change,size}}/>
      </details>}
  </div>;
}

export default function ElectionOptionsEditor({actor,edit}) {
  const windows = nationalElectionWindows(actor.government);
  const entries = list(actor.government.electionSettings);
  const remove = item => edit("electionSettings",entries.filter(entry=>entry!==item));
  if (!windows.length && !entries.length) return null;
  return <div style={stack}>
    <strong>{uiString("National election options")}</strong>
    {windows.map((row,index)=>{
      const settings = entries.find(item=>item?.electionId===row.id) || {electionId:row.id,mode:"dynamic"};
      const change = patch => {
        const next = compact({...settings,...patch});
        const others = entries.filter(entry=>entry!==settings);
        if (next.mode!=="dynamic" || Object.keys(next).length>2) others.push(next);
        edit("electionSettings",others);
      };
      return <Contest key={row.id+index} {...{actor,row,settings,change}}/>;
    })}
    {entries.map((item,index)=>windows.some(row=>row.id===item?.electionId) ? null :
      <div key={index} style={card}>
        <small>{uiString("This election is no longer scheduled. Restore its original dates and office or remove these settings.")}</small>
        <span style={{overflowWrap:"anywhere"}} data-no-translate>{item?.electionId}</span>
        {action("Remove detached settings",()=>remove(item))}
      </div>)}
  </div>;
}
