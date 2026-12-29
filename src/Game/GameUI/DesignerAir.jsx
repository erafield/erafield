/*! Air workspace for the existing Military scenario editor. */
import React,{useEffect,useMemo,useRef,useState} from "react";
import {mapKm,worldMeasureOf} from "../../../server/mapDistance.js";
import {uiString} from "../../runtime/translator.js";
import {airBasePlan,indexAirCities} from "../../runtime/fronts/airBases.js";
import {airPosition,baseKey} from "../../runtime/fronts/airBasesConfig.js";
import {frontCitiesOf} from "../../runtime/frontCities.js";
import {downloadScenarioJsonAsset} from "../../runtime/library.js";
import {warCapabilitiesOf,warSettingsOf} from "../../runtime/warSettings.js";
import {withWarMechanic,withWarSettings} from "./scenarioWarSettings.js";
import {loadDeploymentMap} from "./DeploymentPointPicker.jsx";
import {useDesignerScenarioFlags} from "./DesignerPoliticsPrimitives.jsx";
import {ConfigurationSave,CountryPicker} from "./DesignerMilitaryControls.jsx";
import DesignerCapabilities from "./DesignerCapabilities.jsx";
import DesignerAirMap from "./DesignerAirMap.jsx";
import {Airfields,AirRules,AirWings} from "./DesignerAirControls.jsx";
import {airDesignerChart,countryAirRule,editAirfield,editWing} from "./designerAir.js";
import "./designerMilitaryConfiguration.css";
import "./designerAir.css";

const sections=[["sites","Airfields"],["wings","Wings"],["rules","Rules"]];
const emptyPlan={bases:[],wings:[],conflicts:[]};
function useMapData(id,world,date){
 const [result,setData]=useState(null),[retry,reload]=useState(0);
 const data=result?.id===id && result.world===world && result.retry===retry ? result.data : null;
 useEffect(()=>{
  let live=true;
  Promise.all([loadDeploymentMap(id,world),downloadScenarioJsonAsset(id,"citiesGeojson")])
   .then(([map,cities])=>{if(live)setData({id,world,retry,data:{...map,cities}});})
   .catch(()=>{if(live)setData({id,world,retry,data:{failed:true}});});
  return()=>{live=false;};
 },[id,world,retry]);
 const chart=useMemo(()=>data?.regions?airDesignerChart(world,data.regions,frontCitiesOf(data.cities,world,{gameDate:date})):null,[data,world,date]);
 return {data,chart,tryAgain:()=>reload(n=>n+1)};
}

export default function DesignerAir({details,form,onChange,countries,busy,dirty,saveDisabled,onSave}){
 const source=details.data.world,id=details.scenario.id,date=form.gameDate,value=form.warSettings;
 const flags=useDesignerScenarioFlags(details,true);
 const [selected,choose]=useState(form.country),[tab,setTab]=useState("sites"),[global,setGlobal]=useState(false);
 const [placing,setPlacing]=useState(""),[error,setError]=useState("");
 const [site,pickSite]=useState(""),[slot,pickWing]=useState(0);
 const mapRef=useRef(null);
 const player=countries.find(c=>c.code===selected)?.code??countries[0]?.code??"";
 const world=useMemo(()=>({...source,warSettings:value}),[source,value]);
 const settings=warSettingsOf(world),rule=countryAirRule(settings.airBases,player);
 const {data,chart,tryAgain}=useMapData(id,source,date);
 const cityIndex=useMemo(()=>chart?indexAirCities(chart):null,[chart]);
 const regional=cityIndex?.(player);
 const plan=regional&&player?airBasePlan(world,{player,date,chart:regional,designer:true}):emptyPlan;
 const fallback=regional?.cities.find(c=>c.capital)??regional?.cities[0]??chart?.anchor(player);
 const stock=warCapabilitiesOf(world,date,player).aircraft;
 const wings=plan.wings.filter(w=>w.slot>=0&&w.slot<8).sort((a,b)=>a.slot-b.slot);
 const selectedWing=wings[slot]??wings[0];
 const station=tab==="wings"?plan.bases.find(b=>b.id===selectedWing?.baseId):plan.bases.find(b=>b.id===site)??plan.bases[0];
 const names=(()=>{
  const labels=new Map();
  if(!rule.excluded?.length)return labels;
  for(const c of regional?.cities??[])labels.set("city:"+c.lng+","+c.lat,c.name);
  for(const m of Array.isArray(source.markers)?source.markers:[])labels.set("marker:"+(m.id||m.lng+","+m.lat),m.name);
  for(const unit of Array.isArray(source.units)?source.units:[])labels.set("unit:"+unit.id,unit.name);
  return labels;
 })();
 const activeWing=tab==="wings"?selectedWing:plan.wings.find(w=>w.baseId===station?.id&&w.ready>0);
 const ready=plan.wings.reduce((n,w)=>n+(Number.isFinite(w.aircraft)?w.ready:0),0);
 const capHit=(settings.airBases?.countries?.length??0)>=512&&!settings.airBases.countries.includes(rule);
 const cancel=()=>{setPlacing("");setError("");};
 const start=mode=>{
  setError("");setPlacing(mode===placing?"":mode);
  if(mode!==placing)mapRef.current?.scrollIntoView?.({block:"nearest"});
 };
 const selectSite=id=>{cancel();pickSite(id);setTab("sites");};
 const selectWing=i=>{cancel();pickWing(i);};
 const selectCountry=country=>{cancel();choose(country);pickSite("");pickWing(0);setGlobal(false);};
 const onPick=([x,y])=>{
  if(busy||!placing||!chart)return;
  const lng=worldMeasureOf(world).flat?x:x-360*Math.floor((x+180)/360);
  const point={lng:Number(lng.toFixed(5)),lat:Number(y.toFixed(5))};
  if(!airPosition(point)){setError("Choose a point inside the map.");return;}
  if(placing==="patrol"){
   const base=plan.bases.find(b=>b.id===selectedWing?.baseId);
   const distance=base?mapKm(worldMeasureOf(world),base.lng,base.lat,point.lng,point.lat):Infinity;
   if(!base||distance+1>selectedWing.reach){
    setError("Choose a patrol center within wing range.");return;
   }
   const index=selectedWing.slot;
   const radius=Math.min(rule.wings?.[index]?.patrol?.radius??100,Math.floor(selectedWing.reach-distance));
   onChange(editWing(value,player,wings,index,{baseId:base.id,patrol:{...point,radius}}));
  }else{
   if(!chart.holds(player,point.lng,point.lat)){setError("Choose land held by the selected country.");return;}
   if(placing==="move"&&!station)return;
   if(plan.bases.some(b=>!(placing==="move"&&b===station)&&mapKm(worldMeasureOf(world),b.lng,b.lat,point.lng,point.lat)<.1)){
    setError("An airfield already occupies this location.");return;
   }
   const placement=placing==="move"?station:{
    id:"site:"+crypto.randomUUID(),owner:player,capacity:rule.capacity??settings.airBases?.capacity??120,condition:100,
    name:uiString("Airfield {{n}}",{n:plan.bases.length+1}),
   };
   onChange(editAirfield(value,{...placement,...point}));
   pickSite(placement.id);
  }
  cancel();
 };
 const changeTab=key=>{cancel();setTab(key);};
 const patch=fields=>onChange(withWarSettings(value,fields));
 const common={world,player,rule,plan,station,placing,start,busy:busy||!player||capHit,onChange};
 return <div className="oh-military-config oh-warfare-rules oh-air-editor" onKeyDown={event=>{
  if(placing&&event.key==="Escape"){event.preventDefault();event.stopPropagation();cancel();}
 }}>
  <div className="oh-war-scroll"><div className="oh-war-page">
   <header className="oh-war-heading">
    <div><small>Military</small><h1>Air operations</h1><p>Place airfields and assign wings to preview their reach at scenario start.</p></div>
    <CountryPicker label="Preview country" countries={countries} value={player} onChange={selectCountry} flags={flags} disabled={busy} allowCustom={false}/>
   </header>
   {!settings.mechanics.air&&<div className="oh-war-metric-footer"><strong>Air operations are disabled in Warfare rules.</strong>
    <button type="button" disabled={busy} onClick={()=>onChange(withWarMechanic(value,"air",true))}>Enable air</button>
   </div>}
   {capHit&&<p role="alert">The scenario has reached its limit for country air rules.</p>}
   {!player&&<p role="alert">Add a country before placing airfields.</p>}
   <div className="oh-war-summary" aria-live="polite">
    <div><small>Aircraft</small><strong>{stock??uiString("Uncounted")}</strong><span>National stock</span></div>
    <div><small>Airfields</small><strong>{chart?plan.bases.length:"—"}</strong><span>{uiString(plan.mode==="auto"?"Automatic":plan.mode==="placed"?"Placed only":"Mixed")}</span></div>
    <div><small>Wings</small><strong>{chart?plan.wings.length:"—"}</strong><span>Including map units</span></div>
    <div><small>Available aircraft</small><strong>{chart&&stock!=null&&settings.mechanics.air?ready:"—"}</strong><span>After basing and readiness</span></div>
   </div>
   <div className="oh-air-layout">
    <div className="oh-war-column oh-air-chart" ref={mapRef}>
     <div className="oh-military-card">
      <div className="oh-war-metric-footer"><strong>{placing==="patrol"?"Choose a patrol center":placing==="add"?"Choose an airfield location":placing==="move"?"Choose a new location":"Coverage preview"}</strong>
       {placing?<button type="button" onClick={cancel}>Cancel</button>:<small data-no-translate>{date}</small>}
      </div>
      {error&&<p role="alert">{uiString(error)}</p>}
      {chart?<DesignerAirMap world={world} loaded={data} plan={plan} player={player} wing={activeWing} station={station} fallback={fallback}
       mode={placing} onPick={onPick} onSelect={selectSite}/>:data?.failed?<div role="alert"><p>The scenario map could not be loaded.</p>
       <button type="button" onClick={tryAgain}>Try again</button></div>:<p>Loading map…</p>}
      <small>Circles show the reach of ready wings over land and water. Select a dot to inspect an airfield.</small>
     </div>
     {!!plan.conflicts.length&&<div className="oh-military-card"><strong>Check assignments</strong>
      <ul className="oh-air-conflicts">{plan.conflicts.map((msg,i)=><li data-no-translate key={i}>{msg}</li>)}</ul>
     </div>}
    </div>
    <div className="oh-war-column">
     <div className="oh-air-tabs" role="group" aria-label={uiString("Air configuration")}>
      {sections.map(([key,label])=><button type="button" key={key} aria-pressed={tab===key} disabled={!chart&&key!=="rules"} onClick={()=>changeTab(key)}>{uiString(label)}</button>)}
     </div>
     <div className="oh-military-card oh-air-form" key={baseKey(player)+tab}>
      {tab==="sites"&&chart&&<Airfields {...common} select={selectSite} names={names}/>}
      {tab==="wings"&&chart&&<AirWings {...common} wings={wings} wing={selectedWing} select={selectWing}/>}
      {tab==="rules"&&<AirRules {...common} settings={settings} date={date} global={global||!player} onGlobal={setGlobal} busy={busy||(!global&&!!player&&capHit)}/>}
     </div>
    </div>
   </div>
   <DesignerCapabilities settings={settings} gameDate={date} patch={patch} countries={countries} flags={flags} busy={busy}/>
  </div></div>
  <ConfigurationSave {...{dirty,saveDisabled,onSave,busy}}/>
 </div>;
}
