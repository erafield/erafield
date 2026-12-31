/*! Air workspace inspectors use the shared scenario draft and military controls. */
import React,{useState} from "react";
import {mapKm,worldMeasureOf} from "../../../server/mapDistance.js";
import {uiString} from "../../runtime/translator.js";
import {CAPABILITY_LIMITS,MAX_CAPABILITY_RULES,warCapabilitiesOf} from "../../runtime/warSettings.js";
import {eraOf} from "../../runtime/unitMotion.js";
import {AIR_REACH_KM} from "../../runtime/fronts/airBasesConfig.js";
import {NumericControl} from "./DesignerMilitaryControls.jsx";
import {aircraftEntry,editAircraft,editAirRule,editAirfield,removeAirfield,editWing,wingDraft} from "./designerAir.js";

const modes=[["auto","Automatic"],["mixed","Mixed"],["placed","Placed only"]];
const roles=[["auto","Automatic"],["fighter","Fighter"],["support","Close support"],["recon","Reconnaissance"],["bomber","Bomber"]];
const metrics=[
 ["capacity","Base capacity",1,20000,""],
 ["reach","Wing range",1,10000,"km"],
 ["readiness","Readiness",0,100,"%"],
 ["superiority","Air superiority",0,3,""],
 ["interception","Interception",0,3,""],
 ["support","Ground support",0,3,""],
];
const pointText=({lng,lat})=>lat.toFixed(2)+"°, "+lng.toFixed(2)+"°";

export function AirFigure({label,disabled,reset,onChange,step=1,...props}){
 return <div className="oh-war-metric">
  <NumericControl {...{label,disabled,onChange,step}} slider={false} {...props}/>
  {reset&&<div className="oh-war-metric-footer"><button type="button" disabled={disabled}
   aria-label={uiString("Reset {{label}}",{label:uiString(label)})} onClick={reset}>Reset</button></div>}
 </div>;
}

export function AirRules({world,settings,player,date,rule,global,onGlobal,busy,onChange}){
 const value=world.warSettings,config=settings.airBases??{};
 const own=global?config:rule,scope=global?"":player;
 const mode=own.mode??config.mode??"mixed";
 const edit=fields=>onChange(editAirRule(value,scope,fields));
 const era=AIR_REACH_KM[eraOf(date,settings.era)]??0;
 const defaults={capacity:120,readiness:100,reach:era,superiority:1,interception:1,support:1};
 const current=warCapabilitiesOf(world,date,scope).aircraft;
 const entry=aircraftEntry(value,scope,date);
 const stockLocked=!entry&&(settings.capabilities?.length??0)>=MAX_CAPABILITY_RULES&&!settings.capabilities.some(row=>row.country===scope&&row.year===null);
 const changeStock=n=>onChange(editAircraft(value,scope,date,n));
 return <>
  <div className="oh-air-tabs" role="group" aria-label={uiString("Apply settings to")}>
   <button type="button" aria-pressed={!global} onClick={()=>onGlobal(false)}>Selected country</button>
   <button type="button" aria-pressed={global} onClick={()=>onGlobal(true)}>World defaults</button>
  </div>
  <p>{global?"Country overrides take priority. The preview stays on the selected country.":"Changes apply to this country. Reset a value to inherit the world default."}</p>
  <div className="oh-war-metric-footer"><strong>Airfield sources</strong>
   {own.mode&&<button type="button" disabled={busy} onClick={()=>edit({mode:undefined})}>Reset sources</button>}</div>
  <div className="oh-air-tabs" role="group" aria-label={uiString("Airfield sources")}>
   {modes.map(([id,label])=><button type="button" key={id} disabled={busy} aria-pressed={id===mode} onClick={()=>edit({mode:id})}>{uiString(label)}</button>)}
  </div>
  <p>{mode==="mixed"?"Combine placed airfields with automatic city sites.":mode==="auto"?"Use cities and map units. Placed sites stay in the draft.":"Use only placed airfields and airport markers. No city fallback."}</p>
  <div className="oh-air-grid">
   <AirFigure label="Aircraft" min={0} max={CAPABILITY_LIMITS.aircraft} value={current??""}
    disabled={busy||stockLocked} onChange={changeStock} reset={entry&&(()=>changeStock(undefined))}/>
   {metrics.map(([key,label,min,max,unit])=><AirFigure key={key} {...{label,min,max,unit}}
    value={own[key]??config[key]??(defaults[key]||"")} disabled={busy}
    step={max===3 ? .01 : 1} multiplier={max===3} onChange={n=>edit({[key]:n})}
    reset={own[key]!=null&&(()=>edit({[key]:undefined}))}/>)}
  </div>
  {stockLocked&&<p role="alert">Remove an equipment rule before adding another.</p>}
  {current==null&&<p>Aircraft are uncounted. Set a stock to track individual aircraft, or enter zero to disable them.</p>}
  {!era&&<p role="alert">This warfare era has no aircraft range. Choose a later era in Warfare rules to enable wing operations.</p>}
  <p>Mission multipliers use 1 for normal effect and 0 for no effect. Adjust stock changes by year under Equipment by era.</p>
 </>;
}

// The serializer trims names. Keep intermediate spaces while the input has focus.
function AirName({value,onChange,...props}){
 const [text,setText]=useState(null);
 return <input type="text" maxLength={120} {...props} value={text??value??""} onBlur={()=>setText(null)}
  onChange={e=>{setText(e.target.value);onChange(e.target.value);}}/>;
}

export function Airfields({world,player,rule,plan,station,busy,placing,start,onChange,select,names}){
 const value=world.warSettings;
 const sites=value?.airBases?.bases??[];
 const mine=sites.find(b=>b.id===station?.id);
 const generated=!!station&&(!mine||/^(city|marker|unit):/.test(station.id));
 const locked=busy||plan.mode==="auto"||(!mine&&sites.length>=4096);
 const update=fields=>{
  const {id,lng,lat,capacity,condition,name}=station;
  onChange(editAirfield(value,{id,owner:player,lng,lat,capacity,condition,name,...fields}));
 };
 const source=mine?(generated?"Edited site":"Placed airfield"):station?.source==="city"?"City":station?.source==="marker"?"Airport marker":"Map unit";
 const remove=(id,action)=>onChange(removeAirfield(value,player,id,action));
 const inactive=sites.filter(site=>site.owner===player&&!plan.bases.some(b=>b.id===site.id));
 const excluded=rule.excluded??[];
 return <>
  <div className="oh-war-metric-footer">
   <strong>Airfields</strong>
   <button type="button" aria-pressed={placing==="add"} disabled={busy||plan.mode==="auto"||sites.length>=4096} onClick={()=>start("add")}>Place airfield</button>
  </div>
  {plan.mode==="auto"&&<p>Switch to Mixed or Placed only in Rules to place or edit airfields.</p>}
  {sites.length>=4096&&<p role="alert">The scenario has reached its airfield limit.</p>}
  {station?<div key={station.id} className="oh-air-form">
   <label>Airfield<select value={station.id} onChange={e=>select(e.target.value)}>
    {plan.bases.map(b=><option key={b.id} value={b.id} data-no-translate>{b.name} · {b.used??0}/{b.available??0}</option>)}
   </select></label>
   {station.source==="carrier"?<small>Carrier deck. Edit capacity and position in Naval.</small>:<>
   <div className="oh-war-metric-footer"><small>{uiString(source)}</small><small data-no-translate>{pointText(station)}</small></div>
   <label>Airfield name<AirName disabled={locked} value={station.name} onChange={name=>update({name})}/></label>
   <div className="oh-air-grid">
    <AirFigure label="Capacity" min={1} max={20000} value={station.capacity} disabled={locked} onChange={capacity=>update({capacity})}/>
    <AirFigure label="Condition" min={0} max={100} unit="%" value={station.condition} disabled={locked} onChange={condition=>update({condition})}/>
   </div>
   <div className="oh-air-actions">
    <button type="button" disabled={locked} aria-pressed={placing==="move"} onClick={()=>start("move")}>Move</button>
    {mine&&generated&&<button type="button" disabled={busy} onClick={()=>remove(station.id,"reset")}>Restore original</button>}
    <button type="button" disabled={busy||(generated&&excluded.length>=1024)} onClick={()=>remove(station.id,generated?"exclude":"delete")}>{generated?"Exclude":"Remove"}</button>
   </div>
   <small>Removing or excluding a site returns its wings to automatic basing and clears their patrols.</small></>}
  </div>:<p>No airfields available. Check the source rules or place an airfield on friendly land.</p>}
  {!!excluded.length&&<details><summary>Excluded sites ({excluded.length})</summary>
   {excluded.map(id=><div className="oh-war-metric-footer" key={id}><small data-no-translate>{names.get(id)||id}</small>
    <button type="button" disabled={busy} onClick={()=>onChange(editAirRule(value,player,{excluded:excluded.filter(k=>k!==id)}))}>Restore</button>
   </div>)}
  </details>}
  {!!inactive.length&&<details><summary>Inactive sites ({inactive.length})</summary>
   {inactive.map(site=><div className="oh-war-metric-footer" key={site.id}><small data-no-translate>{site.name} · {pointText(site)}</small>
    <button type="button" disabled={busy} onClick={()=>remove(site.id,"delete")}>Remove</button>
   </div>)}
  </details>}
 </>;
}

export function AirWings({world,player,rule,plan,wing,wings,select,busy,placing,start,onChange}){
 const value=world.warSettings,index=wings.indexOf(wing);
 const current=rule.wings?.[wing?.slot]??{};
 const update=fields=>onChange(editWing(value,player,wings,wing.slot,fields));
 const mapped=wings.some(w=>w.arm===false);
 const count=rule.wings?.length??wings.length;
 const resize=n=>{
  onChange(editAirRule(value,player,{wings:n?wingDraft(rule,wings,n):undefined}));
  select(n?Math.min(n-1,Math.max(0,index)):0);
 };
 const patrol=current.patrol;
 const base=plan.bases.find(b=>b.id===wing?.baseId);
 const maxRadius=base&&patrol?Math.max(1,Math.floor(wing.reach-mapKm(worldMeasureOf(world),base.lng,base.lat,patrol.lng,patrol.lat))):10000;
 return <>
  <div className="oh-war-metric-footer">
   <strong>{mapped?"Map wings":"National wings"}</strong>
   {rule.wings&&<button type="button" disabled={busy} onClick={()=>resize(null)}>Reset wings</button>}
  </div>
  {plan.wings.some(w=>w.slot>=8)&&<p>Only the first eight wing assignments can be customized. Remaining wings use defaults.</p>}
  <p>{mapped?"Edit wing assignments here. Add or remove air units under Deployment.":"National aircraft are divided across these wings."}</p>
  <div className="oh-air-actions">
   <button type="button" disabled={busy||mapped||count>=8||!wing} onClick={()=>{resize(count+1);select(count);}}>Add wing</button>
   <button type="button" disabled={busy||mapped||count<2} onClick={()=>resize(count-1)}>Remove last wing</button>
  </div>
  {wing?<div className="oh-air-form" key={index}>
   <label>Wing<select value={index} onChange={e=>select(Number(e.target.value))}>
    {wings.map((w,i)=><option value={i} key={i} data-no-translate>{w.name||uiString("Wing {{n}}",{n:i+1})}{Number.isFinite(w.aircraft)?" · "+w.ready+"/"+w.aircraft:""}</option>)}
   </select></label>
   <label>Wing name<AirName disabled={busy} value={current.name} placeholder={wing.name} onChange={name=>update({name})}/></label>
   <label>Home airfield<select value={current.baseId??""} disabled={busy} onChange={e=>update({baseId:e.target.value||undefined,patrol:undefined})}>
    <option value="">Automatic</option>
    {current.baseId&&!plan.bases.some(b=>b.id===current.baseId)&&<option value={current.baseId}>Unavailable airfield</option>}
    {plan.bases.map(b=><option value={b.id} key={b.id} data-no-translate>{b.name} · {b.used}/{b.available}</option>)}
   </select></label>
   <small>{base?<span data-no-translate>{base.name} · {pointText(base)}</span>:uiString("No home airfield")}</small>
   <label>Role<select value={current.role??"auto"} disabled={busy} onChange={e=>update({role:e.target.value})}>
    {roles.map(([id,label])=><option key={id} value={id}>{uiString(label)}</option>)}
   </select></label>
   <div className="oh-air-grid">
    <AirFigure label="Range" unit="km" min={1} max={10000} value={wing.reach||""} disabled={busy}
     onChange={reach=>update({reach})} reset={current.reach!=null&&(()=>update({reach:undefined}))}/>
    <AirFigure label="Readiness" unit="%" min={0} max={100} value={wing.readiness} disabled={busy}
     onChange={readiness=>update({readiness})} reset={current.readiness!=null&&(()=>update({readiness:undefined}))}/>
   </div>
   <strong>Starting patrol</strong>
   <small>Setting a patrol fixes its home airfield. Its radius is limited by range. Changing airfield clears the patrol.</small>
   {patrol&&<><small data-no-translate>{pointText(patrol)}</small>
    <AirFigure label="Patrol radius" unit="km" min={1} max={maxRadius} value={patrol.radius} disabled={busy}
     onChange={radius=>update({patrol:{...patrol,radius}})}/></>}
   <div className="oh-air-actions">
    <button type="button" disabled={busy||!base||!wing.reach} aria-pressed={placing==="patrol"} onClick={()=>start("patrol")}>{patrol?"Move patrol":"Set patrol"}</button>
    {patrol&&<button type="button" disabled={busy} onClick={()=>update({patrol:undefined})}>Clear patrol</button>}
   </div>
  </div>:<p>No national wings at launch. Check aircraft stock and era settings under Rules.</p>}
 </>;
}
