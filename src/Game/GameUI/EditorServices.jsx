/*! erafield | Scenario War Room air and naval inspectors. AGPL-3.0-or-later (see LICENSE). */
import React,{useEffect,useMemo,useState} from "react";
import {warsOf} from "../../../server/gameFeatures.js";
import {uiString} from "../../runtime/translator.js";
import {downloadScenarioJsonAsset} from "../../runtime/library.js";
import {militaryLookup} from "../../runtime/militaryStats.js";
import {CAPABILITY_LIMITS,MAX_CAPABILITY_RULES,warCapabilitiesOf,warSettingsOf} from "../../runtime/warSettings.js";
import {mayFieldUnitType,normalizeUnitTypes,unitFigures} from "../../runtime/unitTypes.js";
import {aircraftEntry,countryAirRule,editAircraft,editAirRule} from "./designerAir.js";
import {deckId} from "../../runtime/carrier.js";
import {withWarSettings,withWarMechanic} from "./scenarioWarSettings.js";
import {AirFigure,Airfields,AirWings} from "./DesignerAirControls.jsx";
import {MAX_FLEET_BATCH,airDrop,fleetDrop,fleetRoster,fleetStances,serviceChart,servicePlan} from "./editorServices.js";
import "./EditorServices.css";

// Reuse the map's read-only geometry and build the country index once, not
// whenever the designer changes a name, inventory or patrol.
export function useServiceChart(details,date,loaded){
 const id=details?.scenario?.id,world=details?.data?.world;
 const [result,set]=useState(null);
 useEffect(()=>{
  if(!id)return;
  let live=true;
  downloadScenarioJsonAsset(id,"citiesGeojson")
   .then(cities=>{if(live)set({id,cities});})
   .catch(()=>{if(live)set({id,cities:null});});
  return()=>{live=false;};
 },[id]);
 const regions=loaded?.regions;
 return useMemo(()=>{
  if(!world||!regions||!result||result.id!==id)return null;
  return {...serviceChart(world,regions,result.cities,date),missingCities:!result.cities};
 },[id,world,regions,result,date]);
}

const choose=(ids,id)=>Array.isArray(ids)?ids.includes(id):ids?.has?.(id);
const airId=id=>"airfield:"+id;
function AirService({world,chart,owner,date,onChange,selectedIds,onSelect,requestPoint,onTab,blocked,features}){
 const value=world.warSettings,settings=warSettingsOf(world);
 const [tab,setTab]=useState("sites"),[slot,setSlot]=useState(0),[error,setError]=useState("");
 const plan=servicePlan(world,owner,date,chart);
 const rule=countryAirRule(settings.airBases,owner);
 const wings=plan?.wings.filter(w=>w.slot>=0&&w.slot<8).sort((a,b)=>a.slot-b.slot)??[];
 const wing=wings[slot]??wings[0];
 const station=plan?.bases.find(b=>choose(selectedIds,airId(b.id)))??plan?.bases[0];
 const based=wings.filter(w=>w.baseId===station?.id).length;
 const stock=warCapabilitiesOf(world,date,owner).aircraft;
 const entry=aircraftEntry(value,owner,date);
 const stockLocked=!entry&&(settings.capabilities?.length??0)>=MAX_CAPABILITY_RULES&&!settings.capabilities.some(row=>row.country===owner&&row.year===null);
 const capHit=(settings.airBases?.countries?.length??0)>=512&&!settings.airBases.countries.includes(rule);
 const commit=warSettings=>{setError("");onChange({warSettings});};
 const updateStock=aircraft=>commit(editAircraft(value,owner,date,aircraft));
 const select=id=>onSelect(airId(id),false);
 const begin=action=>{
  setError("");
  requestPoint(coords=>{
   const result=airDrop({world,owner,plan,station,wing,wings,chart,coords,action,
    name:uiString("Airfield {{n}}",{n:plan.bases.length+1}),id:"site:"+crypto.randomUUID()});
   if(result.error){setError(result.error);return;}
   commit(result.warSettings);select(result.site);
  },uiString(action==="patrol"?"Choose a patrol center within wing range.":"Choose land held by the selected country."));
 };
 const names=new Map();
 for(const c of chart?.forOwner(owner)?.cities??[])names.set("city:"+c.lng+","+c.lat,c.name);
 for(const m of world.markers??[])names.set("marker:"+(m.id||m.lng+","+m.lat),m.name);
 for(const u of world.units??[])names.set("unit:"+u.id,u.name);
 const common={world,player:owner,rule,plan,station,placing:"",start:begin,busy:blocked||capHit,onChange:commit};
 const ready=plan?.wings.reduce((n,w)=>n+(Number.isFinite(w.aircraft)?w.ready:0),0);
 return <>
  <div className="oh-es-title"><strong>Air force</strong><small>{plan&&uiString(plan.wings.length===1?"1 wing":"{{n}} wings",{n:plan.wings.length})}</small></div>
  {!features.air&&<p role="alert">Air units are disabled in scenario features.</p>}
  {!settings.mechanics.air&&<div className="oh-es-actions"><span>Air operations disabled</span>
   <button type="button" onClick={()=>commit(withWarMechanic(value,"air",true))}>Enable air</button></div>}
  <div className="oh-es-row">
   <AirFigure label="Aircraft" min={0} max={CAPABILITY_LIMITS.aircraft} value={stock??""} disabled={blocked||stockLocked}
    onChange={updateStock} reset={entry&&(()=>updateStock(undefined))}/>
   <div className="oh-es-stock"><strong data-no-translate>{stock!=null&&plan&&features.air&&settings.mechanics.air?ready:"–"}</strong><small>Ready at launch</small></div>
  </div>
  {stockLocked&&<p role="alert">Remove an equipment rule before adding another.</p>}
  {stock==null&&<small>Enter a national aircraft total, or zero to disable the air force.</small>}
  {chart?.missingCities&&<p role="alert">City data unavailable. Automatic airfields may be missing from the preview.</p>}
  {capHit&&<p role="alert">The scenario has reached its limit for country air rules.</p>}
  {error&&<p role="alert">{uiString(error)}</p>}
  {plan?<><div className="oh-es-tabs" role="group" aria-label={uiString("Air configuration")}>
   <button type="button" aria-pressed={tab==="sites"} onClick={()=>setTab("sites")}>Airfields</button>
   <button type="button" aria-pressed={tab==="wings"} onClick={()=>setTab("wings")}>Wings</button>
  </div>
  {tab==="sites"?<>
   <label>Airfield sources<select disabled={blocked||capHit} value={rule.mode??""}
    onChange={e=>commit(editAirRule(value,owner,{mode:e.target.value||undefined}))}>
    <option value="">{uiString("World default · {{mode}}",{mode:uiString(({auto:"Automatic",mixed:"Mixed",placed:"Placed only"})[settings.airBases?.mode??"mixed"])})}</option>
    <option value="auto">Automatic</option><option value="mixed">Mixed</option><option value="placed">Placed only</option>
   </select></label>
   <Airfields {...common} select={select} names={names}/>
   {station&&<small>{uiString(based===1?"1 wing based here":"{{n}} wings based here",{n:based})}</small>}
  </>:<AirWings {...common} wings={wings} wing={wing} select={i=>{setSlot(i);if(wings[i]?.baseId)select(wings[i].baseId);}}/>}
  {!!plan.conflicts.length&&<ul className="oh-es-warnings">{plan.conflicts.map((msg,i)=><li data-no-translate key={i}>{msg}</li>)}</ul>}
  </>:<small>Loading map.</small>}
  <button type="button" onClick={()=>onTab("air")}>Air rules and equipment</button>
 </>;
}

function NavalService({world,owner,countries,selectedIds,onChange,onSelect,requestPoint,chart,onTab,blocked,features}){
 const fleet=fleetRoster(world,owner);
 const [creating,setCreating]=useState(null),[count,setCount]=useState(1),[error,setError]=useState("");
 const [draft,setDraft]=useState({name:"",posture:"patrol",strength:100,composition:"",unitType:""});
 const picked=fleet.find(u=>choose(selectedIds,u.id));
 const ship=creating===picked?.id||!fleet.length?null:picked??fleet[0];
 const custom=normalizeUnitTypes(world.unitTypes).filter(t=>t.base==="naval"&&mayFieldUnitType(t,owner));
 const fields=ship??draft,figures=unitFigures(custom,fields);
 const airBases=world.warSettings?.airBases??{};
 const capacity=airBases.carriers?.find(row=>row.fleetId===ship?.id)?.capacity??0;
 const setDeck=size=>{
  const carriers=(airBases.carriers??[]).filter(row=>row.fleetId!==ship.id);
  if(size)carriers.push({fleetId:ship.id,owner,capacity:size});
  const countries=size?airBases.countries:airBases.countries?.map(row=>({...row,wings:row.wings?.map(wing=>
   wing.baseId===deckId(ship.id)?{...wing,baseId:undefined,patrol:undefined}:wing)}));
  return {warSettings:withWarSettings(world.warSettings,{airBases:{...airBases,countries,carriers}})};
 };
 const defaultName=uiString("Fleet {{n}}",{n:fleet.length+1});
 const sea=world?.warSettings?.mechanics?.military===false?null:militaryLookup(world)(owner)?.sea;
 const select=id=>{setCreating(null);setError("");onSelect(id,false);};
 const edit=patch=>{
  setError("");
  if(ship){
   const next={...ship,...patch};
   if(!next.unitType)delete next.unitType;
   onChange({units:world.units.map(u=>u===ship?next:u)});
  }else setDraft({...draft,...patch});
 };
 const drop=()=>{
  setError("");
  requestPoint(coords=>{
   const result=fleetDrop({world,owner,countries,chart,coords,fields:{...fields,name:(fields.name??"").trim()||(count>1?uiString("Fleet"):defaultName)},
    count,moveId:ship?.id,makeId:()=>"unit_"+crypto.randomUUID()});
   if(result.error){setError(result.error);return;}
   onChange({units:result.units});select(result.selected);
   if(!ship){setDraft({...draft,name:""});setCount(1);}
  },uiString("Choose open water for this fleet."));
 };
 const remove=()=>{
  const units=world.units.filter(u=>u.id!==ship.id);
  onChange({units,...(capacity?setDeck(0):{})});select(fleet.find(u=>u.id!==ship.id)?.id??"");
 };
 return <>
  <div className="oh-es-title"><strong>Naval forces</strong><small>{uiString(fleet.length===1?"1 fleet":"{{n}} fleets",{n:fleet.length})}</small></div>
  {!features.navies&&<p role="alert">Navies are disabled in scenario features.</p>}
  {features.navies&&sea===0&&<p role="alert">Naval capability is zero. Raise it in Forces to let these fleets fight.</p>}
  {!fleet.length&&sea!==0&&features.navies&&<small>A coastal country without fleets may raise a Home Fleet at war. Set naval capability to zero in Forces to prevent this when military ratings are enabled.</small>}
  {!!fleet.length&&<div className="oh-es-actions">
   <select aria-label={uiString("Starting fleet")} value={ship?.id??""} onChange={e=>select(e.target.value)}>
    {!ship&&<option value="">New fleet</option>}
    {fleet.map(u=><option key={u.id} value={u.id} data-no-translate>{u.name} · {u.strength}%</option>)}
   </select>
   <button type="button" disabled={!ship} onClick={()=>{setCreating(picked?.id);setError("");}}>New fleet</button>
  </div>}
  <label>Fleet name<input maxLength={100} value={fields.name??""} placeholder={defaultName}
   onChange={e=>edit({name:e.target.value})}/></label>
  <label>Fleet type<select value={fields.unitType??""} onChange={e=>edit({unitType:e.target.value})}>
   <option value="">Standard fleet</option>
   {fields.unitType&&!custom.some(t=>t.id===fields.unitType)&&<option disabled value={fields.unitType}>Unavailable type</option>}
   {custom.map(t=><option key={t.id} value={t.id} data-no-translate>{t.icon} {t.name}</option>)}
  </select></label>
  <small>{uiString("Attack ×{{attack}} · Toughness ×{{defence}}",{attack:figures.attack,defence:figures.toughness})}</small>
  <div className="oh-es-row">
   <AirFigure label="Strength" value={fields.strength??100} min={1} max={100} unit="%" disabled={blocked}
    onChange={strength=>edit({strength})}/>
   {!ship?<AirFigure label="Fleets" min={1} max={MAX_FLEET_BATCH} value={count} disabled={blocked} onChange={setCount}/>:
    <small data-no-translate>{ship.lat.toFixed(3)}°, {ship.lng.toFixed(3)}°</small>}
  </div>
  {ship&&features.air&&<>
   <AirFigure label="Carrier capacity" value={capacity} min={0} max={200} disabled={blocked}
    onChange={size=>onChange(setDeck(size))}/>
   <small>Zero means no carrier. Assign existing wings to the deck in Air.</small>
  </>}
  <label>Starting posture<select value={fields.posture||"patrol"} onChange={e=>edit({posture:e.target.value})}>
   {fleetStances.map(([id,label])=><option value={id} key={id}>{uiString(label)}</option>)}
  </select></label>
  <label>Composition<input maxLength={240} value={fields.composition??""} placeholder={uiString("Describe the ships in this fleet")} onChange={e=>edit({composition:e.target.value})}/></label>
  <small>Composition describes the fleet. Its type and strength determine combat power.</small>
  {error&&<p role="alert">{uiString(error)}</p>}
  {ship&&chart?.isLand(ship.lng,ship.lat)&&<p role="alert">This fleet is on land. Move it into open water.</p>}
  {ship&&!ship.name?.trim()&&<p role="alert">Give the fleet a name before saving.</p>}
  {!ship&&count>1&&<small>Fleets share the selected position. Each gets its own number and can move independently.</small>}
  <div className="oh-es-actions">
   <button type="button" className="oh-es-primary" disabled={!chart} onClick={drop}>{ship?"Move fleet":count>1?"Place fleets":"Place fleet"}</button>
   {ship&&<button type="button" onClick={remove}>Remove</button>}
  </div>
  <div className="oh-es-actions"><button type="button" onClick={()=>onTab("types")}>Unit types</button><button type="button" onClick={()=>onTab("forces")}>Forces</button></div>
 </>;
}

export default function EditorServices(props){
 const {tab,owner,details,blocked}=props;
 const features=warsOf(details?.scenario?.features);
 if(!owner)return <p>Choose a country first.</p>;
 return <fieldset className="oh-editor-service" key={tab+owner} disabled={blocked}>
  {tab==="naval"?<NavalService {...props} features={features}/>:<AirService {...props} features={features}/>}
 </fieldset>;
}
