/*! erafield Worldwright administrative formation creation. AGPL-3.0-or-later. */
import React,{useEffect,useRef,useState} from "react";
import {loadAdminFormationContext,reviewAdminFormation,applyAdminFormation} from "../../runtime/adminFormationService.js";
import {unitAdminContextKey,unitAdminReadOnly,getInteractionMode,setInteractionMode} from "../Map/unitsController.js";
import {isSimulationBusy} from "../AI/simulationStatus.js";
import { LAND_UNIT_TYPES } from "../../runtime/unitTypes.js";
import { activeWars } from "../../runtime/gameFeatures.js";
import {uiString} from "../../runtime/translator.js";

const empty=()=>({owner:"",typeChoice:"",name:"",strength:"100",personnel:"",composition:"",note:"",lng:"",lat:""});
const TYPE_NAMES={infantry:"Infantry",armor:"Armor",air:"Air",naval:"Naval",artillery:"Artillery",garrison:"Garrison"};

export default function AdminFormationPanel({disabled,onFocus,template=null,initialOwner="",onDirty}) {
  const [context,setContext]=useState(null);
  const [draft,setDraft]=useState(()=>template?{
    ...empty(),owner:template.ownerCode,typeChoice:template.unitType?"own:"+template.unitType:template.type,
    composition:template.composition??"",personnel:String(template.personnel??template.frontService?.personnel??""),strength:String(template.strength),note:template.note??"",
  }:{...empty(),owner:initialOwner});
  const original=useRef(draft);
  const [review,setReview]=useState(null);
  const [receipt,setReceipt]=useState(null);
  const [working,setWorking]=useState(false);
  const [error,setError]=useState("");
  const [uncertain,setUncertain]=useState(false);
  const latch=useRef(false),epoch=useRef(0);
  useEffect(()=>{
    const invalidate=()=>{epoch.current++;};
    return invalidate;
  },[]);
  useEffect(()=>{
    onDirty?.(working || (!receipt && (Boolean(review) || JSON.stringify(draft)!==JSON.stringify(original.current))));
  },[draft,review,working,receipt,onDirty]);
  const locked=disabled||working;
  const stale=Boolean(context&&context.context.view!==unitAdminContextKey());
  const choices=context?.owners.find(row=>row.owner===draft.owner);
  const custom=draft.typeChoice.startsWith("own:")?choices?.custom.find(row=>"own:"+row.id===draft.typeChoice):null;
  const land=activeWars().battlefields&&LAND_UNIT_TYPES.includes(custom?.base??draft.typeChoice);
  const change=(key,value)=>{
    setDraft(old=>({...old,[key]:value,...(key==="owner"?{typeChoice:""}:{})}));
    setReview(null);setReceipt(null);setError("");setUncertain(false);
  };
  const run=async work=>{
    if(locked||latch.current||unitAdminReadOnly()||isSimulationBusy()||getInteractionMode().kind!=="idle")return;
    latch.current=true;const started=epoch.current;
    setWorking(true);setError("");
    try{await work(()=>started===epoch.current);}
    catch(failure){if(started===epoch.current)setError(String(failure?.message||failure));}
    finally{latch.current=false;if(started===epoch.current)setWorking(false);}
  };
  const load=()=>run(async valid=>{
    const next=await loadAdminFormationContext();
    if(!valid())return;
    setContext(next);setReview(null);setReceipt(null);setUncertain(false);
    setDraft(old=>{
      const choices=next.owners.find(row=>row.owner===old.owner);
      const permitted=choices&&(choices.base.includes(old.typeChoice)||choices.custom.some(t=>"own:"+t.id===old.typeChoice));
      return {...old,owner:choices?old.owner:"",typeChoice:permitted?old.typeChoice:""};
    });
  });
  const pick=()=>{
    if(locked||stale||uncertain||!context||latch.current||unitAdminReadOnly()||isSimulationBusy()||getInteractionMode().kind!=="idle")return;
    const started=epoch.current,view=unitAdminContextKey();
    setInteractionMode({kind:"admin-create",onPoint:point=>{
      if(started!==epoch.current||view!==unitAdminContextKey()||unitAdminReadOnly())return;
      setDraft(old=>({...old,lng:String(point.lng),lat:String(point.lat)}));setReview(null);setReceipt(null);setError("");setUncertain(false);
    }});
  };
  const makeReview=()=>run(async valid=>{
    setReview(null);setReceipt(null);setUncertain(false);
    const lng=draft.lng.trim()?Number(draft.lng):NaN,lat=draft.lat.trim()?Number(draft.lat):NaN;
    const next=await reviewAdminFormation(context?.context,{owner:draft.owner,type:custom?.base??draft.typeChoice,unitType:custom?.id??"",name:draft.name,
      strength:draft.strength.trim()?Number(draft.strength):NaN,...(land&&draft.personnel.trim()?{personnel:Number(draft.personnel)}:{}),composition:draft.composition,note:draft.note,lng,lat});
    if(valid())setReview(next);
  });
  const apply=()=>run(async valid=>{
    if(!review||uncertain||stale||receipt)return;
    try{
      const result=await applyAdminFormation(review);
      if(valid()){original.current=draft;setReceipt(result);setReview(null);}
    }catch(failure){
      if(valid())setUncertain(true);
      throw failure;
    }
  });
  const canEdit=Boolean(context&&!stale&&!locked&&!uncertain);
  return <section className="ef-admin-formation">
    {template&&<p>Template · {template.name}. Choose a new name and position. Orders and combat status are not copied.</p>}
    <p className="ef-force-hint">Creates a formation immediately for an existing country. This administrative action skips player recruitment costs and training.</p>
    <button className="ef-button" type="button" disabled={locked} onClick={load}>{context?"Reload eligible countries":"Load countries and map"}</button>
    {stale&&<p role="alert" className="ef-force-error">Campaign context changed. Reload before creating a formation.</p>}
    {context&&<>
      <fieldset className="ef-force-fields ef-admin-formation-fields" disabled={!canEdit}>
        <label>Formation owner<select aria-label="Administrative formation owner" value={draft.owner} onChange={event=>change("owner",event.target.value)}><option value="">Select a polity</option>{context.owners.map(row=><option key={row.owner} value={row.owner} data-no-translate="">{row.owner}</option>)}</select></label>
        <label>Formation type<select aria-label="Administrative formation type" value={draft.typeChoice} onChange={event=>change("typeChoice",event.target.value)}><option value="">Select a type</option>{choices?.base.map(type=><option key={type} value={type}>{uiString(TYPE_NAMES[type]??type)}</option>)}{choices?.custom.map(type=><option key={type.id} value={"own:"+type.id} data-no-translate="">{type.name}</option>)}</select></label>
        <div className="ef-force-field-grid">
          <label>Formation name<input aria-label="Administrative formation name" maxLength={80} value={draft.name} onChange={event=>change("name",event.target.value)}/></label>
          <label>Strength (%)<input aria-label="Administrative formation strength" type="number" min={1} max={100} step={1} value={draft.strength} onChange={event=>change("strength",event.target.value)}/></label>
        </div>
        {land&&<label>Personnel at full strength<input aria-label="Administrative formation personnel" type="number" min={1} max={1000000} step={1} placeholder={uiString("Scenario default")} value={draft.personnel} onChange={event=>change("personnel",event.target.value)}/></label>}
        <label>Composition<input aria-label="Administrative formation composition" maxLength={200} value={draft.composition} onChange={event=>change("composition",event.target.value)}/></label>
        <label>Note<textarea aria-label="Administrative formation note" maxLength={200} rows={2} value={draft.note} onChange={event=>change("note",event.target.value)}/></label>
        <div className="ef-force-field-grid">
          <label>Longitude<input aria-label="Administrative formation longitude" type="number" step="any" value={draft.lng} onChange={event=>change("lng",event.target.value)}/></label>
          <label>Latitude<input aria-label="Administrative formation latitude" type="number" step="any" value={draft.lat} onChange={event=>change("lat",event.target.value)}/></label>
        </div>
        <button className="ef-button" type="button" onClick={pick}>Pick formation position</button>
        <button className="ef-button" type="button" disabled={!draft.owner||!draft.typeChoice||!draft.name.trim()||!draft.lng.trim()||!draft.lat.trim()} onClick={makeReview}>Review formation</button>
      </fieldset>
      {review&&<section className="ef-admin-formation-review" aria-label="Administrative formation review">
        <h3>Review new formation</h3>
        {review.unit.personnel&&<p>{uiString("Personnel at full strength")}: {review.unit.personnel.toLocaleString()}</p>}
        <div>{review.unit.composition}</div><div>{review.unit.note}</div>
        <p data-no-translate="">{review.unit.name} · {review.unit.ownerCode} · {review.unit.strength}% · {review.unit.unitType||review.unit.type}</p>
        <p data-no-translate="">{review.position.medium} · {review.position.regionName||"—"} · {review.unit.lng}, {review.unit.lat}</p>
        {review.position.controller&&<p>{uiString("Controller")}: <span data-no-translate="">{review.position.controller}</span></p>}
        {review.unit.covert&&<p role="alert" className="ef-force-hint">Native supply classification marks this formation as an unconfirmed presence.</p>}
        <p className="ef-force-hint">Only the displayed formation and its GM change receipt will be added. Native formation limits, terrain, ownership and current campaign are checked again at Apply.</p>
        <details><summary>Inspect exact formation record</summary><pre data-no-translate="">{JSON.stringify(review.unit,null,2)}</pre></details>
        <button className="ef-button" data-variant="primary" type="button" disabled={!canEdit||uncertain} onClick={apply}>Create formation</button>
      </section>}
      {receipt&&<section className="ef-admin-formation-review" role="status">
        <strong>Administrative formation created</strong>
        <p data-no-translate="">{receipt.unit.name} · {receipt.unit.id}</p>
        <p data-no-translate="">{receipt.receipt.summary}</p>
        <button className="ef-button" type="button" onClick={()=>onFocus(receipt.unit)}>Focus created formation</button>
      </section>}
    </>}
    {working&&<p role="status">Checking native formation state…</p>}
    {uncertain&&<p role="alert" className="ef-force-error">Application was not confirmed. Reload creation context and inspect the formation registry before retrying.</p>}
    {error&&<p role="alert" className="ef-force-error">{error}</p>}
  </section>;
}
