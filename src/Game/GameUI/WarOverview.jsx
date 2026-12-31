/*! erafield | The war ledger and its dated maps. AGPL-3.0-or-later (see LICENSE). */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { JSON_URLS, readJson } from "../../runtime/assets.js";
import { diffGameDays, formatGameDateReadable } from "../../runtime/gameDates.js";
import { warTimeline } from "../../runtime/warArchive.js";
import { uiString } from "../../runtime/translator.js";
import { warGroups, geography, mapPath, measure, pointOK, theatre } from "./warHistory.js";
import { WarFlag, WarIcon } from "./WarAtlasKit.jsx";
import { SeaEngagement } from "./SeaEngagement.jsx";
import { materielGroups } from "./warReport.js";
import { MaterielRows } from "./warReportLosses.jsx";
import "./warOverview.css";

const format = date => formatGameDateReadable(date, "D MMM YYYY") || date;
const colors = ["#80dcd0","#f39985"];
const warName = war => war.title || [war.sideA?.[0],war.sideB?.[0]].filter(Boolean).join(" – ");
const status = s => s === "ended" ? <>Ended</> : s === "ceasefire" ? <>Ceasefire</> : <>Active</>;

function TheatreMap({ frames, frame, frontName }) {
  const [base,setBase]=useState(null);
  const camera=useMemo(()=>theatre(frames,frontName),[frames,frontName]);
  useEffect(()=>{
    let live=true;
    Promise.all([JSON_URLS.regionsGeojson,JSON_URLS.citiesGeojson].map(url=>readJson(url,{clone:false,defaultValue:null}).catch(()=>null)))
      .then(data=>{if(live)setBase(data);});
    return ()=>{live=false;};
  },[]);
  const {land,labels}=useMemo(()=>geography(base?.[0],base?.[1],camera),[base,camera]);
  const fronts=frame.fronts?.filter(f=>!frontName||frontName===f.name) ?? [];
  if(!camera)return <div className="ewh-empty">No positions were recorded for this war.</div>;
  const point=xy=>camera.project(xy).join(" ");
  const lines=fronts.flatMap(f=>f.lines??[]).map(line=>mapPath(line,camera)).join("");
  const contacts=fronts.flatMap(f=>f.battles??[]).filter(b=>pointOK(b.point));
  return <svg viewBox="0 0 680 390" role="img" aria-label="Recorded front lines and engagements" data-ef-war-theatre="">
    <defs>
      <pattern id="ewh-grid" width="56" height="56" patternUnits="userSpaceOnUse">
        <path d="M56 0H0V56" stroke="#bfd3cc" fill="none" strokeOpacity=".13"/><path d="M0 5V0H5" stroke="#bfd3cc" fill="none" strokeOpacity=".5"/>
      </pattern>
    </defs>
    <rect width="680" height="390" fill="#163139"/>
    <path d={land.join("")} fill="#354a48" fillRule="evenodd" stroke="#52605a" strokeWidth=".7"/>
    {fronts.map(f=>f.ground?.map((rings,s)=><path key={f.name+s}
      d={rings.map(r=>mapPath(r,camera,true)).join("")} fillRule="evenodd" fill={colors[s]} opacity=".22"/>))}
    <rect width="680" height="390" fill="url(#ewh-grid)"/>
    {labels.map(({x,y,label},i)=><g key={i} transform={'translate('+x+' '+y+')'}>
      <circle r="2.5" stroke="#d8d1b3" fill="#182729"/>
      <text x="7" y="4" paintOrder="stroke" stroke="#182729" strokeWidth="3" fill="#efe9d8" fontFamily="Crimson Text, Georgia, serif" fontSize="16">{label}</text>
    </g>)}
    <path d={lines} fill="none" stroke="#0a1a1d" strokeWidth="6" strokeLinejoin="round"/>
    <path d={lines} fill="none" stroke="#f4d791" strokeWidth="2.6" strokeLinejoin="round"/>
    {fronts.map(f=><g key={f.name}>
      {f.points?.map((row,side)=><g key={side} fill={colors[side]} stroke="#101c20" strokeWidth="1.25">
        {row.filter(pointOK).map((p,i)=><path key={i} transform={'translate('+point(p)+')'} d={side===0?"M-4-3h8v6h-8Z":"M0-4.6 4.6 0 0 4.6 -4.6 0Z"}/>)}
      </g>)}
    </g>)}
    {!frontName && frame.seaBattles?.filter(b=>pointOK([b.lng,b.lat])).map(b=>
      <g key={b.id} transform={'translate('+point([b.lng,b.lat])+')'}><circle r="10" fill="#183137" stroke="#9cd8e1"/>
        <path d="M-6 0H6L3 4H-3ZM-3-1V-4H3V-1M0-4V-7" fill="#9cd8e1" stroke="#9cd8e1"/><title>{b.place}</title></g>)}
    {contacts.map((b,i)=><g key={i} transform={'translate('+point(b.point)+')'}>
      <circle r="9" stroke="#f6cd76" fill="#302d24"/>
      <path d="M-4-4L4 4M-4 4L4-4" stroke="#f6cd76" strokeWidth="2"/><title>{b.name}</title>
    </g>)}
    <g fill="#e1dec9" fontSize="12" fontWeight="600">
      <text x="650" y="24">N</text><path d="M655 30l-7 22 7-5 7 5Z" fill="#e4ca8b"/>
      <path d={'M20 364v6h'+camera.span+'v-6'} fill="none" stroke="#e1dec9" strokeWidth="2"/>
      <text x="20" y="358">{camera.km} km</text>
      <text x="658" y="370" textAnchor="end">{format(frame.date)}</text>
    </g>
  </svg>;
}

function ReportList({reports,country,air}){
  const visible=reports.filter(f=>air ? f.strikes?.length : f.lanes?.length||f.blockades?.length||f.seaBattles?.length);
  if(!visible.length)return <div className="ewh-empty">No reports recorded by this date.</div>;
  return <div className="ewh-sea">{visible.map(f=>
    <section key={f.date} className="ewh-operation">
      <strong>{format(f.date)}</strong>
      {air ? f.strikes.map((s,i)=><div key={s.id+i}>
        <span data-no-translate>{s.owner} &rarr; {s.country}</span>
        <span>{s.kind} &middot; {s.outcome}</span>
        <span>Sorties {measure(s.sorties)} &middot; Aircraft lost {measure(s.down)}</span>
      </div>) : <>
        {f.lanes?.map((l,i)=><div key={i}>
          <span data-no-translate>{l.name}</span>
          <span>{l.flow}% passing &middot; {l.diverted}% diverted</span>
          <span>{l.restricted && <>Restricted </>}{l.protected && <>Protected</>}</span>
        </div>)}
        {f.blockades?.map((b,i)=><div key={i}>
          <span data-no-translate>{b.country}</span>
          <span>National blockade pressure {measure(100*b.pressure)}%</span>
          <span data-no-translate>{b.by.join(", ")}</span>
        </div>)}
        {f.seaBattles?.map(b=><SeaEngagement key={b.id} battle={b} country={country}/>)}
      </>}
    </section>
  )}</div>;
}

function RecordTable({sides,ground,reports,labels}){
  const seaBattles=reports.flatMap(f=>f.seaBattles||[]);
  const strikes=reports.flatMap(f=>f.strikes||[]);
  const lanes=reports.find(f=>f.lanes?.length);
  const groups=materielGroups(sides.map(s=>s.materiel));
  return <section className="ewh-ledger">
    <h3>Belligerents</h3>
    <div className="ewh-parties">
      {sides.map((s,i)=><div key={i} style={{"--side":colors[i]}}>
        <small>{labels[i]}</small>
        {s.members.map(m=><div key={m} data-no-translate><WarFlag name={m} width="1.8em"/>{m}</div>)}
      </div>)}
    </div>
    {!ground?<div data-ef-operations-only="">
      <h3>Recorded operations</h3>
      {seaBattles.length>0&&<p>Naval battles &middot; {measure(seaBattles.length)}</p>}
      {strikes.length>0&&<p>Air strikes &middot; {measure(strikes.length)}</p>}
      {lanes&&<p>Shipping report &middot; {format(lanes.date)}</p>}
      <p>No land front recorded by this date.</p>
    </div>:<>
    <table aria-label="War totals" data-ef-war-totals="">
      <thead><tr><th>Personnel</th><th>{labels[0]}</th><th>{labels[1]}</th></tr></thead>
      <tbody>
        <tr title="Current field strength plus recorded casualties"><th>Committed</th>{sides.map((s,i)=><td key={i}>{measure(s.committed)}</td>)}</tr>
        <tr><th>In the field</th>{sides.map((s,i)=><td key={i}>{measure(s.current)}</td>)}</tr>
        <tr className="ewh-loss"><th>Casualties</th>{sides.map((s,i)=><td key={i}>{measure(s.casualties)}</td>)}</tr>
        <MaterielRows groups={groups}/>
        <tr className="ewh-heading"><th colSpan="3">Territory · km²</th></tr>
        <tr><th>Gained</th>{sides.map((s,i)=><td key={i}>{measure(s.gainedKm2)}</td>)}</tr>
        <tr><th>Lost</th>{sides.map((s,i)=><td key={i}>{measure(s.lostKm2)}</td>)}</tr>
      </tbody>
    </table>
    <p>Personnel covers ground forces. {groups.length>0&&<>Totals cover all fronts through this date. </>}
      {groups.some(g=>g.id==="destroyed")&&<>Ground equipment losses include captures. </>}
      Territory is approximate and counts recaptures. A dash means no figure was recorded.</p></>}
  </section>;
}

function LossChart({frames,index}){
  const values=frames.flatMap(f=>f.sides.map(s=>s.casualties)).filter(Number.isFinite);
  if(!values.length)return <div className="ewh-empty">Casualty figures were unavailable.</div>;
  const high=Math.max(4,4*Math.ceil(Math.max(...values)/4));
  const span=Math.max(1,diffGameDays(frames[0].date,frames.at(-1).date));
  const x=i=>18+644*diffGameDays(frames[0].date,frames[i].date)/span;
  const y=v=>334-v*288/high;
  return <svg viewBox="0 0 680 390" aria-label="Cumulative casualties by side" role="img">
    {[0,1,2,3,4].map(t=><g key={t} transform={'translate(0 '+y(t*high/4)+')'}>
      <path d="M18 0H662" stroke="#435658" strokeDasharray="3 4"/>
      <text x="18" y="-7" fill="#b9c9c4" fontSize="14">{measure(t*high/4)}</text>
    </g>)}
    <path d={'M'+x(index)+' 35V334'} stroke="#e8ce95"/>
    {colors.map((color,s)=>{
      let pen=false;
      const d=frames.map((f,i)=>{
        const v=f.sides[s].casualties;
        if(!Number.isFinite(v)){pen=false;return "";}
        const cmd=pen?"L":"M";pen=true;return cmd+x(i)+" "+y(v);
      }).join("");
      const value=frames[index].sides[s].casualties;
      return <g key={s}><path d={d} strokeWidth="3" stroke={color} fill="none" strokeDasharray={s?"7 4":undefined}/>
        {Number.isFinite(value)&&<circle cx={x(index)} cy={y(value)} r={s?4:6} stroke="#132428" fill={color}/>}</g>;
    })}
    <text x="18" y="365" fill="#dfdccd" fontSize="14">{format(frames[0].date)}</text>
    {frames.length>1&&<text x="662" y="365" textAnchor="end" fill="#dfdccd" fontSize="14">{format(frames.at(-1).date)}</text>}
  </svg>;
}

const sideLabels = war => (war.conflict?.pair ?? [0,1]).map(i=>uiString(["Side A","Side B","Side C","Side D","Side E","Side F"][i]));

function Campaign({war,world,date,country}){
  const labels=sideLabels(war);
  const frames=useMemo(()=>warTimeline(world,war,{date,viewer:country}),[world,war,date,country]);
  const [tab,setView]=useState("");
  const [front,setFront]=useState("");
  const [index,setIndex]=useState(null);
  const [running,play]=useState(false);
  const [speed,pace]=useState(1);
  const last=frames.length-1, position=Math.min(last,index??last);
  const frame=frames[position]??{date:war.endedDate||war.lastUpdatedDate||war.startedDate,status:war.status,
    sides:[{members:war.sideA},{members:war.sideB}],fronts:[]};
  const names=useMemo(()=>Array.from(new Set(frames.flatMap(f=>f.fronts.map(b=>b.name)))),[frames]);
  const reports=useMemo(()=>frames.slice(0,position+1).reverse(),[frames,position]);
  const hasSea=frames.some(f=>f.seaBattles?.length||f.lanes?.length||f.blockades?.length);
  const hasAir=frames.some(f=>f.strikes?.length);
  const ground=frame.fronts.length>0;
  const fallback=ground?"map":hasSea?"sea":hasAir?"air":"empty";
  const view=(tab==="map"||tab==="loss")&&!ground?fallback:tab||fallback;
  useEffect(()=>{
    if(!running)return;
    if(position>=last){play(false);return;}
    const task=setTimeout(()=>setIndex(position+1),1050/speed);
    return ()=>clearTimeout(task);
  },[running,position,last,speed]);
  const seek=n=>{play(false);setIndex(n);};
  const toggle=()=>{if(position>=last)setIndex(0);play(!running);};
  return <>
    <div className="ewh-caption">
      <span>{format(war.startedDate)} <WarIcon name="arrow" size="1.2em"/> {format(frame.date)}</span>
      <strong data-ef-archive-status={frame.status}>{status(frame.status)}</strong>
    </div>
    <div className="ewh-main">
      <section className="ewh-plot">
        <div className="ewh-tabs">
          {ground&&<button type="button" aria-pressed={view==="map"} onClick={()=>setView("map")}><WarIcon name="loc" size="1.1em"/>Fronts</button>}
          {ground&&<button type="button" aria-pressed={view==="loss"} onClick={()=>setView("loss")}><WarIcon name="line" size="1.15em"/>Casualties</button>}
          {hasAir&&<button type="button" aria-pressed={view==="air"} onClick={()=>setView("air")}><WarIcon name="air" size="1em"/>Air</button>}
          {hasSea&&<button type="button" aria-pressed={view==="sea"} onClick={()=>setView("sea")}><WarIcon name="navy" size="1em"/>Naval</button>}
          {view==="map" && names.length>1&&<select aria-label="Map focus" value={front} onChange={e=>setFront(e.target.value)}>
            <option value="">All fronts</option>{names.map(n=><option key={n} value={n}>{n}</option>)}
          </select>}
        </div>
        <div className="ewh-canvas">
          {!frames.length||view==="empty"?<div className="ewh-empty">No dated operations were recorded by this date.</div>
            :view==="map"?<TheatreMap {...{frames,frame}} frontName={front}/>
            :view==="loss"?<LossChart frames={frames} index={position}/>
            :<ReportList reports={reports} country={country} air={view==="air"}/>}
        </div>
        <div className="ewh-key">
          {view==="map"||view==="loss"?<><span><i/>{labels[0]}</span><span><i/>{labels[1]}</span></>:
            view==="sea"?<>Commercial flow relative to normal traffic</>:view==="air"?<>Confirmed missions between belligerents</>:null}
          {view==="map" && <><span><i/>Front line</span><span><b>×</b>Battle</span></>}
        </div>
      </section>
      <RecordTable labels={labels} sides={frame.sides} reports={reports} ground={ground}/>
    </div>
    <div className="ewh-controls">
      <div className="ewh-when"><small>War replay</small><strong data-ef-history-date="">{format(frame.date)}</strong></div>
      <button type="button" disabled={position<=0} title="Previous report" aria-label="Previous report" onClick={()=>seek(position-1)}><WarIcon name="back" size="1.15em"/></button>
      <button type="button" className="ewh-play" disabled={last<1} onClick={toggle}>
        <WarIcon name={running?"pause":"play"} size="1.15em"/>{running?<>Pause</>:position===last?<>Replay</>:<>Play</>}
      </button>
      <button type="button" disabled={position>=last} title="Next report" aria-label="Next report" onClick={()=>seek(position+1)}><WarIcon name="back" size="1.15em" style={{transform:"rotate(180deg)"}}/></button>
      {last>0?<input type="range" min="0" max={last} value={position} aria-label="War replay date" aria-valuetext={format(frame.date)} onChange={e=>seek(Number(e.target.value))}/>
        :<small>{last===0?<>One dated report</>:<>Replay unavailable</>}</small>}
      <button type="button" disabled={last<1} title="Replay speed" aria-label="Replay speed" onClick={()=>pace(speed===4?1:speed*2)}>{speed}×</button>
      <button type="button" disabled={position===last} onClick={()=>seek(last)}>Latest</button>
    </div>
  </>;
}

export function WarOverview({wars,world,country,selectedWar,date,onClose}){
  const ref=useRef(null);
  const [id,select]=useState(selectedWar);
  const war=wars.find(w=>w.id===id)??wars[0];
  const groups=warGroups(wars);
  const group=groups.find(g=>g.includes(war));
  useLayoutEffect(()=>{
    const dialog=ref.current;
    dialog.showModal();
    return ()=>dialog.close();
  },[]);
  return <dialog className="ewh" ref={ref} aria-labelledby="ewh-title" data-ef-overview=""
    onCancel={e=>{e.preventDefault();onClose();}}
    onKeyDown={e=>{e.stopPropagation();if(e.key==="Escape"){e.preventDefault();onClose();}}}
    onClick={e=>{if(e.target===e.currentTarget)onClose();}}>
    <div className="ewh-page">
      <header>
        <WarIcon name="sword" size="1.7em" color="#e2c680"/>
        <h2 id="ewh-title">War overview</h2>
        {groups.length>1?<select aria-label="Choose war" value={group[0].id} onChange={e=>select(e.target.value)}>
          {groups.map(([w])=><option key={w.id} value={w.id}>{w.conflict?.title||warName(w)} · {format(w.startedDate)}{!w.conflict&&" · "+w.status}</option>)}
        </select>:<strong data-no-translate>{war.conflict?.title||warName(war)}</strong>}
        <button type="button" aria-label="Close war overview" onClick={onClose}><WarIcon name="close" size="1.45em"/></button>
      </header>
      {war.conflict&&<div className="ewh-conflict">
        <label>Opposing sides
          <select aria-label="Opposing sides" value={war.id} onChange={e=>select(e.target.value)}>
            {group.map(w=>{
              const labels=sideLabels(w);
              return <option key={w.id} value={w.id}>{labels[0]} · {w.sideA[0]} / {labels[1]} · {w.sideB[0]} · {w.status} · {format(w.startedDate)}</option>;
            })}
          </select>
        </label>
        <span>Each pair can make peace separately. Reports cover the selected pair.</span>
      </div>}
      {war.status==="ceasefire"&&<div className="ewh-conflict">
        <strong>{war.truceUntil?uiString("Ceasefire until {{date}}",{date:format(war.truceUntil)}):uiString("Armistice in effect")}</strong>
        <span>Troops hold their positions. Open Peace in diplomacy to settle the war or resume fighting.</span>
      </div>}
      <Campaign key={war.id} {...{war,world,date,country}}/>
    </div>
  </dialog>;
}
