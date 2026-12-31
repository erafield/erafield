/*! erafield | Starting armies and custom templates. */
import React,{useState} from "react";
import {uiString} from "../../runtime/translator.js";
import {ICON_MOST,NAME_MOST,UNIT_TYPES_MOST,normalizeUnitTypes} from "../../runtime/unitTypes.js";
import {MAX_TROOPS_PER_SIDE,GENERAL_NAME_MAX} from "../../runtime/fronts/constants.js";
import {newUnitType} from "./scenarioUnitTypes.js";
import {BASE_LABELS} from "./ScenarioUnitTypes.jsx";
import {AcceptedNumber} from "./DesignerMilitaryControls.jsx";
import {armyList,withArmies,withRoster} from "./editorDeployment.js";

export function BattleNumber({label,value,min=1,max=MAX_TROOPS_PER_SIDE,onChange,step=1}){
 return <label>{uiString(label)}<AcceptedNumber aria-label={uiString(label)} value={value} min={min} max={max} step={step} onAccept={raw=>{
  const n=Number(raw);
  if(!raw.trim()||!Number.isFinite(n)||n<min||n>max||(step===1&&!Number.isInteger(n)))return false;
  onChange(n);return true;
 }}/></label>;
}

export function TemplateMaker({types,owner,allowed,onCreate,onTab,blocked}){
 const [spec,set]=useState({name:"",icon:"",base:"infantry",attack:1,toughness:1,speed:1,ground:1,private:false});
 const update=patch=>set({...spec,...patch});
 const kinds=allowed.filter(key=>BASE_LABELS[key]);
 const base=kinds.includes(spec.base)?spec.base:kinds[0];
 const create=()=>{
  const made=newUnitType(types,spec.name);
  if(!made||!base)return;
  const [next]=normalizeUnitTypes([{...made,...spec,base,owners:spec.private?[owner]:[]}]);
  if(next){onCreate(next);set({...spec,name:"",icon:""});}
 };
 return <div className="ef-eb-section">
  <h3>Custom unit type</h3>
  <label>Type name<input aria-label="Type name" value={spec.name} onChange={e=>update({name:e.target.value})} maxLength={NAME_MOST}/></label>
  <div className="ef-eb-pair"><label>Class<select aria-label="Class" value={base} onChange={e=>update({base:e.target.value})}>
    {kinds.map(key=><option key={key} value={key}>{uiString(BASE_LABELS[key])}</option>)}
   </select></label><label>Icon<input aria-label="Icon" maxLength={ICON_MOST} value={spec.icon} onChange={e=>update({icon:e.target.value})}/></label></div>
  <p>Use 1 for the standard rating of this class.</p>
  <div className="ef-eb-pair">
   {[["attack","Attack",10],["toughness","Toughness",10],["speed","Speed",5],...(["naval","air"].includes(base)?[]:[["ground","Ground taken",3]])].map(([key,title,max])=>
    <BattleNumber key={key} label={title} min={key==="ground"?0:.1} max={max} value={spec[key]} step={.1} onChange={n=>update({[key]:n})}/>)}
  </div>
  {owner&&<label className="ef-eb-check"><input type="checkbox" checked={spec.private} onChange={e=>update({private:e.target.checked})}/>Only this country can field it</label>}
  <button type="button" className="ef-eb-primary" disabled={blocked||!base||!spec.name.trim()||types.length>=UNIT_TYPES_MOST} onClick={create}>Create type</button>
  <button type="button" onClick={()=>onTab("types")}>Manage all unit types</button>
 </div>;
}

export function ArmyOrders({front,side,army,onUpdate,onMode,mode,onSpread,onDissolve}){
 const update=patch=>onUpdate(withArmies(front,side,armyList(front,side).map(a=>a.id===army.id?{...a,...patch}:a)));
 return <section className="ef-eb-section">
  <label>Army name<input aria-label="Army name" maxLength={GENERAL_NAME_MAX} value={army.name??""} onChange={e=>update({name:e.target.value})}/></label>
  <label>Commander<input aria-label="Commander" maxLength={GENERAL_NAME_MAX} placeholder={uiString("Automatic name")} value={army.general??""} onChange={e=>update({general:e.target.value})}/></label>
  <div className="ef-eb-pair">
   <button type="button" aria-pressed={mode==="front"} onClick={()=>onMode("front")}>Redraw line</button>
   <button type="button" aria-pressed={mode==="border"} onClick={()=>onMode("border")}>Select border</button>
   <button type="button" disabled={!army.line?.length} onClick={onSpread}>Redistribute</button>
   <button type="button" disabled={!army.line?.length||army.kind==="fallback"} aria-pressed={mode==="attack"} onClick={()=>onMode("attack")}>Offensive line</button>
  </div>
  {army.kind==="fallback"&&<p>This inland line holds friendly ground. Draw a frontline along the border to plan an attack.</p>}
  {army.attack?.length>0&&<>
   {front.war&&!front.armistice?<label className="ef-eb-check"><input type="checkbox" checked={!!army.execute} onChange={e=>update({execute:e.target.checked})}/>Execute on day one</label>:<p>The objective stays on hold until war begins.</p>}
   <button type="button" onClick={()=>update({attack:[],execute:false})}>Remove objective</button>
  </>}
  <button type="button" onClick={onDissolve}>Ungroup army</button>
 </section>;
}

export function OpeningRules({front,side,onUpdate}){
 const plan=front.deployment?.[side],assigned=plan?.ids.length??0,placed=plan?.mode==="placed";
 return <section className="ef-eb-section">
  <h3>Starting force</h3>
  <label>Initial stance<select value={front.stance[side]} onChange={e=>onUpdate({...front,stance:front.stance.map((s,i)=>i===side?e.target.value:s)})}>
   <option value="hold">Hold</option><option value="dig in">Dig in</option>{front.war&&!front.armistice&&<option value="advance">Attack</option>}
  </select></label>
  {plan&&!assigned&&<button type="button" onClick={()=>onUpdate(withRoster(front,side,[],null))}>Use nearby formations</button>}
  {assigned>0&&<div className="ef-eb-pair">{[["placed","Placed only"],["fill","Fill to total"]].map(([mode,text])=>
   <button key={mode} type="button" aria-pressed={plan.mode===mode} onClick={()=>onUpdate(withRoster(front,side,plan.ids,mode))}>{uiString(text)}</button>)}</div>}
  {!placed&&<BattleNumber label="Initial formations" min={plan?Math.max(front.sides.length-1,assigned):0} value={front.troops[side]} onChange={n=>onUpdate({...front,troops:front.troops.map((t,i)=>i===side?(n?Math.max(front.sides.length-1,n):0):t)})}/>}
  {front.sides.length>2&&<p>Allow at least one formation per opposing side or choose Automatic allocation.</p>}
  <p>{!plan?"Nearby formations join automatically. Zero lets the engine choose a force size.":placed?"Only assigned formations enter this front.":uiString("{{n}} more formations will be raised on day one.",{n:Math.max(0,front.troops[side]-assigned)})}</p>
 </section>;
}

export function DayOne({row,loading,issues,error}){
 if(loading)return <p role="status">Assembling both sides...</p>;
 if(error||!row)return <p role="alert">{uiString(error||issues[0]||"No shared battlefield could be opened.")}</p>;
 return <div className="ef-eb-section">
  <h3>Day one</h3><p>Opening positions for both sides on this front. No time has passed.</p>
  {issues.map(text=><p role="alert" key={text}>{uiString(text)}</p>)}
  {row.sides.map((side,i)=>{
   const units=row.units.filter(u=>u.side===i);
   const commands=[...new Set(units.map(u=>u.command))];
   return <div className="ef-eb-opening" key={i}>
    <strong data-no-translate>{side.join(", ")}</strong>
    <p>{uiString("{{n}} formations",{n:units.length})}</p>
    {commands.map(c=>{
     const list=units.filter(u=>u.command===c);
     return <div key={c} className="ef-eb-head"><div data-no-translate><b>{list[0].army}</b><small>{list[0].general}</small></div><b>{list.length}</b></div>;
    })}
   </div>;
  })}
 </div>;
}
