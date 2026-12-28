/*! Scenario equipment defaults and dated national overrides. */
import React,{useState} from "react";
import {nameKey} from "../../../server/nameKey.js";
import {uiString} from "../../runtime/translator.js";
import {CAPABILITY_LIMITS,CAPABILITY_PRESETS,MAX_CAPABILITY_RULES,warCapabilitiesOf} from "../../runtime/warSettings.js";
import {AcceptedNumber,CountryPicker,NumericControl} from "./DesignerMilitaryControls.jsx";
import DisclosureChevron from "./DisclosureChevron.jsx";

const labels={
 aircraft:"Aircraft", drones:"Drones", missiles:"Missile stock", airDefence:"Air defence (%)",
 airWear:"Aircraft attrition", airEffect:"Air mission effect", droneEffect:"Drone mission effect", missileEffect:"Missile strike effect"
};
const presets=[["","Inherited"],["date","By year"],...CAPABILITY_PRESETS];
export default function DesignerCapabilities({settings,gameDate,patch,countries,flags,busy}){
 const [country,select]=useState(""),[year,setYear]=useState(null);
 const rows=settings.capabilities??[];
 const index=rows.findIndex(r=>nameKey(r.country)===nameKey(country)&&r.year===year);
 const current=rows[index]??{country,year};
 const locked=busy||(index===-1&&rows.length>=MAX_CAPABILITY_RULES);
 const change=fields=>{
  const row={...current,...fields};
  patch({capabilities:index===-1?[...rows,row]:rows.map((r,i)=>i===index?row:r)});
 };
 const effective=warCapabilitiesOf({warSettings:settings},year===null?gameDate:String(year).padStart(4,"0")+"-01-01",country);
 return <details className="oh-military-card oh-war-outcomes">
  <summary><span><strong>Equipment by era</strong><small>Aircraft, drones, missiles and air defence</small></span><DisclosureChevron className="oh-war-disclosure"/></summary>
  <p>Set defaults for all countries or choose one country. A blank year applies from the start. Later settings apply from the year shown. Country settings take priority.</p>
  <div className="oh-war-metric-footer"><strong>{country||uiString("All countries")}</strong><button type="button" disabled={busy} onClick={()=>{select("");setYear(null);}}>All countries</button></div>
  <CountryPicker label="Choose a country" value={country} onChange={select} countries={countries} flags={flags} disabled={busy} allowCustom={false}/>
  <div className="oh-war-metric-footer"><strong>From year</strong>
   <AcceptedNumber aria-label={uiString("From year")} value={year??""} disabled={busy} placeholder={uiString("Start")} min={1} max={9999} step={1} onAccept={raw=>{
    if(!raw.trim()){setYear(null);return true;}
    const n=Number(raw);if(!Number.isInteger(n)||n<1||n>9999)return false;
    setYear(n);return true;
   }}/>
   <button type="button" disabled={busy||year===null} onClick={()=>setYear(null)}>From start</button>
  </div>
  <div className="oh-war-era" role="group" aria-label="Equipment preset">
   {presets.map(([id,name,from])=><button type="button" key={id} disabled={locked} aria-pressed={(current.preset??"")===id} onClick={()=>change({preset:id})}>{uiString(name)}{from>0&&<small data-no-translate> {from}</small>}</button>)}
  </div>
  <p>Presets leave movement eras and explicit figures unchanged. Set a stock to zero to disable it. Reset a figure to inherit its default.</p>
  {locked&&!busy&&<p role="alert">Remove a rule before adding another.</p>}
  <div className="oh-war-metrics">{Object.entries(CAPABILITY_LIMITS).map(([key,max])=>{
   const percent=key==="airDefence",factor=percent?100:1;
   const n=current[key]??effective[key]??(key==="airWear"?1:null);
   return <div key={key} className="oh-war-metric">
    <NumericControl label={labels[key]} value={n===null?"":Math.round(n*factor*100)/100} min={0} max={max*factor} step={max===3 ? .05 : 1} multiplier={max===3} disabled={locked} slider={false} onChange={value=>change({[key]:value/factor})}/>
    <div className="oh-war-metric-footer"><small>{current[key]!==undefined?"Authored":n===null?"Automatic":"Inherited"}</small><button type="button" disabled={locked||current[key]===undefined} onClick={()=>change({[key]:undefined})}>Reset</button></div>
   </div>;
  })}</div>
  <div className="oh-war-outcome-list">{rows.map((r,i)=><div className="oh-war-outcome-row" key={i}>
    <button type="button" aria-pressed={i===index} disabled={busy} onClick={()=>{select(r.country);setYear(r.year);}}>{r.country||uiString("All countries")}</button>
    <small>{r.year??uiString("From start")}</small><strong>{uiString(presets.find(([id])=>id===r.preset)?.[1]??"Override")}</strong>
    <button type="button" disabled={busy} onClick={()=>patch({capabilities:rows.filter((_,at)=>at!==i)})}>Remove</button>
  </div>)}</div>
 </details>;
}
