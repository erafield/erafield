/*! erafield | The World Editor War Room. */
import React,{useMemo,useState} from "react";
import {uiString} from "../../runtime/translator.js";
import {mayFieldUnitType,normalizeUnitTypes,UNIT_TYPES} from "../../runtime/unitTypes.js";
import {personnelOfFormation} from "../../runtime/fronts/formationPersonnel.js";
import {startingUnitTypePatch} from "../../runtime/startingUnitAuthoring.js";
import {blankScenarioFront,scenarioFrontLimit,MAX_SCENARIO_SIDES} from "../../runtime/fronts/scenarioFronts.js";
import {GENERAL_NAME_MAX} from "../../runtime/fronts/constants.js";
import {startingMilitaryCountries,startingFrontUsage,frontSideLabel,addFrontSide,removeFrontSide,peaceTransition} from "./designerStartingMilitary.js";
import {BASE_LABELS} from "./ScenarioUnitTypes.jsx";
import {PoliticsFlag,useDesignerScenarioFlags} from "./DesignerPoliticsPrimitives.jsx";
import {AcceptedNumber,CountryPicker} from "./DesignerMilitaryControls.jsx";
import {DesignerDraftNavigationDialog} from "./useDesignerDraftNavigation.jsx";
import {useRoomDraft,useOpening} from "./useEditorBattle.js";
import {editFront,armyList,attachArmy,availableLandUnits,detachUnits,makeUnits,unitOwner,relocate,withArmies} from "./editorDeployment.js";
import {ArmyOrders,OpeningRules,BattleNumber,DayOne,TemplateMaker} from "./EditorBattlePanel.jsx";
import {distributeLine} from "./editorBattleGeometry.js";
import EditorBattleMap from "./EditorBattleMap.jsx";
import EditorServices,{useServiceChart} from "./EditorServices.jsx";
import {serviceMarkers} from "./editorServices.js";
import "./editorWarRoom.css";

function Personnel({value,onChange}){
 return <label>Personnel per formation<AcceptedNumber aria-label="Personnel per formation" min={1} max={1000000} step={1}
  placeholder={uiString("Scenario default")} value={value??""} onAccept={raw=>{
   if(!raw.trim()){onChange(undefined);return true;}
   const n=Number(raw);
   if(!Number.isInteger(n)||n<1||n>1000000)return false;
   onChange(n);return true;
  }}/></label>;
}

const empty=[[],[]],none=[];
const uid=()=> "army_"+crypto.randomUUID();
const names={front:"Drag along the border, or draw inside friendly territory for a fallback line.",border:"Click a highlighted border to distribute the army along it.",attack:"Draw an objective on opposing land.",place:"Click to place the formation.",move:"Click the new position."};
const countryWord=(countries,c)=>countries.find(p=>p.code===c)?.name??c;
const counterName=(base,n)=>uiString("{{class}} {{n}}",{class:uiString(BASE_LABELS[base]??"Formation"),n});
const sideTitle=(front,i)=>front?.sides[i]?.[0]||uiString(frontSideLabel(i));
function flagLabel(flags,countries,c){return <><PoliticsFlag url={flags(c)}/><span data-no-translate>{countryWord(countries,c)}</span></>;}

export default function EditorWarRoom(props){
 const {details,form,onTab}=props;
 const state=useRoomDraft(props);
 const {world,draft,blocked,notify,change}=state;
 const {units,scenarioFronts:fronts}=draft;
 const flags=useDesignerScenarioFlags(details,true);
 const countries=useMemo(()=>startingMilitaryCountries(details.data.world),[details]);
 const land=useMemo(()=>startingMilitaryCountries(details.data.world,true),[details]);
 const types=useMemo(()=>normalizeUnitTypes(draft.unitTypes),[draft.unitTypes]);
 const [index,setIndex]=useState(0),[pickedSide,setSide]=useState(0),[who,setWho]=useState("");
 const [branch,setBranch]=useState("land"),[tool,setTool]=useState("inspect"),[service,setService]=useState(null);
 const [selected,select]=useState([]),[active,pick]=useState(""),[loaded,loadedMap]=useState(null);
 const [total,quantity]=useState(6),[type,chooseType]=useState("infantry"),[strength,setStrength]=useState(100);
 const [personnel,setPersonnel]=useState(undefined);
 const [label,setLabel]=useState(""),[name,setName]=useState(""),[leader,setLeader]=useState("");
 const [focus,setFocus]=useState(false),[preview,setPreview]=useState(false),[settings,configure]=useState(!fronts.length);
 const [query,search]=useState(""),[roster,expand]=useState(false);
 const front=fronts[index],sides=front?.sides??empty;
 const side=sides[pickedSide]?pickedSide:0;
 const limit=scenarioFrontLimit(world),usage=startingFrontUsage(fronts);
 const [border,chooseBorder]=useState("");
 const owner=(branch!=="land"||sides[side]?.includes(who)||!front?who:"")||sides[side]?.[0]||form.country||countries[0]?.code;
 const linked=!!front&&sides[side].includes(owner)&&sides.every(group=>group.length);
 const armies=armyList(front,side);
 const byId=useMemo(()=>new Map(units.map(u=>[u.id,u])),[units]);
 const army=armies.find(a=>a.id===active&&unitOwner(byId.get(a.ids[0]))===owner);
 const date=form.gameDate;
 const opening=useOpening({id:details.scenario.id,date,front,world,loaded,preview});
 // The editor can draw along one contact at a time. In preview every
 // battlefield stays reachable, including those between other rivals.
 const contacts=opening.records.filter(b=>preview||b.sides.some(group=>group.includes(owner)));
 const record=contacts.find(b=>b.name===border)??contacts[0];
 const row=opening.rows.find(r=>r.name===record?.name);
 const showContact=contacts.length>1&&(preview||branch==="land");
 const drawingSide=record?.sides.findIndex(names=>names.includes(owner))??-1;
 const visibleArmies=record?record.sides.map(names=>{
  const faction=sides.findIndex(group=>group.some(name=>names.includes(name)));
  return front?.armies?.[faction]??[];
 }):front?.armies??empty;
 const chart=useServiceChart(details,date,loaded);
 const choices=(world.allowedUnitTypes??UNIT_TYPES).filter(key=>UNIT_TYPES.includes(key));
 const landKinds=choices.filter(t=>!["naval","air"].includes(t));
 const custom=types.filter(t=>landKinds.includes(t.base)&&mayFieldUnitType(t,owner));
 const kind=landKinds.includes(type)||custom.some(t=>"own:"+t.id===type)?type:landKinds[0];
 const available=availableLandUnits(draft,index,side,owner);
 const picked=available.filter(u=>selected.includes(u.id));
 const single=picked.length===1?picked[0]:null;
 const markers=useMemo(()=>{
  if(preview)return (row?.units??[]).map(u=>({...u,id:u.id||"preview-"+u.side+"-"+u.index,unitType:byId.get(u.id)?.unitType,name:u.name||counterName(u.type,u.index+1)}));
  if(branch==="air")return [...units.filter(u=>u.type==="air"),...serviceMarkers(world,owner,date,chart)];
  return units.filter(u=>branch==="naval"?u.type==="naval":!["naval","air"].includes(u.type));
 },[world,units,row,branch,preview,owner,date,chart,byId]);
 const mode=blocked||preview?"inspect":service||tool==="move"?"place":tool;
 const cancel=()=>{setTool("inspect");setService(null);};
 const clear=()=>{cancel();select([]);pick("");notify("");search("");};
 const reset=()=>{clear();chooseBorder("");setPersonnel(undefined);setPreview(false);setWho("");setName("");setLeader("");expand(false);};
 const switchSide=i=>{reset();setSide(i);};
 const goTo=i=>{reset();setIndex(i);setSide(0);setBranch("land");configure(!fronts[i]);};
 const update=f=>change(editFront(draft,index,f));
 const chooseArmy=a=>{
  clear();pick(a.id);select(a.ids);setWho(unitOwner(byId.get(a.ids[0])));configure(false);
 };
 const chooseMode=m=>{cancel();setTool(tool===m?"inspect":m);notify("");};
 const commit=(patch)=>{cancel();change(patch);};
 const selectUnit=(id,add=false)=>{
  if(blocked||preview)return;
  const u=byId.get(id);
  cancel();notify("");
  if(branch!=="land"){select([id]);if(u)setWho(unitOwner(u));return;}
  if(!u)return;
  const target=unitOwner(u);
  const targetSide=sides.findIndex(s=>s.includes(target));
  if(front&&targetSide<0){notify("This formation belongs to another front. Choose its front or use National forces.");return;}
  const i=targetSide<0?side:targetSide;
  if(!availableLandUnits(draft,index,i,target).some(v=>v.id===id)){notify("This formation is already assigned elsewhere.");return;}
  setSide(i);setWho(target);
  const next=add&&target===owner?(selected.includes(id)?selected.filter(v=>v!==id):[...selected,id]):[id];
  const a=armyList(front,i).find(a=>a.ids.includes(id));
  select(next);pick(!add&&a?a.id:"");configure(false);
 };
 const createFront=()=>{
  if(usage>=limit)return;
  goTo(fronts.length);change({scenarioFronts:[...fronts,blankScenarioFront()]});configure(true);
 };
 const armyFields=()=>({id:uid(),ids:[],name:name.trim()||uiString("Army {{n}}",{n:armies.length+1}),general:leader.trim()||front?.generals[side]?.[armies.length]||""});
 const run=fn=>{if(!blocked&&!preview)try{fn();}catch(e){cancel();notify(e.message);}};
 const deploy=(points,action)=>{
  const one=action==="place";
  const moving=action==="move";
  if(moving&&single){commit({units:relocate(units,[single.id],points)});return;}
  if(!one&&!linked)throw Error("Choose a country for each side before drawing a line.");
  const objective=action==="attack";
  if(objective){
   if(!army?.line?.length||army.kind==="fallback")throw Error("Draw a frontline first.");
   update(attachArmy(front,side,{...army,attack:points,execute:false}));cancel();return;
  }
  const expanding=action==="expand";
  const movingArmy=!one&&!expanding&&army;
  const movingIds=movingArmy?army.ids:!one&&!expanding&&picked.length?picked.map(u=>u.id):[];
  const count=one?1:movingIds.length||total;
  const positions=one?points:distributeLine(points,count,record,owner);
  if(!positions.length||positions.length!==count)throw Error("Choose a longer section on friendly ground.");
  let changed=units;
  let ids=movingIds;
  if(ids.length)changed=relocate(units,ids,positions);
  else{
   const spec=startingUnitTypePatch(kind,types,owner);
   if(!spec)throw Error("Choose an available land unit type.");
   const formed=makeUnits(world,{...spec,name:label.trim()||custom.find(t=>t.id===spec.unitType)?.name||uiString(BASE_LABELS[spec.type]),strength,ownerCode:owner,...(personnel?{personnel}:{})},positions);
   ids=formed.map(u=>u.id);
   changed=[...units,...formed];
  }
  let patch={units:changed};
  if(linked){
   const next=army?{...army}:armyFields();
   next.ids=[...new Set([...next.ids,...ids])];
   if(expanding){
    changed=relocate(changed,next.ids,distributeLine(points,next.ids.length,record,owner));
   }else if(!one){next.line=points;next.kind=action;next.execute=false;next.attack=[];}
   const revised=attachArmy(front,side,next);
   patch={...editFront(draft,index,revised),units:changed};
   pick(next.id);setName("");setLeader("");
  }
  commit(patch);select(ids);
 };
 const apply=(patch)=>{if(single)change({units:units.map(u=>u===single?{...u,...patch}:u)});};
 const moveTo=a=>run(()=>{
  const next={...(a||armyFields()),ids:[...new Set([...(a?.ids??[]),...picked.map(u=>u.id)])]};
  update(attachArmy(front,side,next));chooseArmy(next);setName("");setLeader("");
 });
 const remove=deleting=>{
  const ids=picked.map(u=>u.id);
  if(!ids.length)return;
  if(deleting&&!window.confirm(uiString("Delete the selected formations from this scenario?")))return;
  const patch=front?editFront(draft,index,detachUnits(front,side,ids)):{};
  if(deleting)patch.units=units.filter(u=>!ids.includes(u.id));
  commit(patch);clear();
 };
 const changeMode=next=>{reset();setBranch(next);if(next!=="land"){setWho(owner);configure(false);}};
 const newArmy=()=>{clear();configure(false);setName("");setLeader("");};
 const addType=t=>{
  const target=t.base==="air"?"air":t.base==="naval"?"naval":"land";
  commit({unitTypes:[...types,t]});changeMode(target);setWho(owner);chooseType("own:"+t.id);
 };
 const issue=state.message||opening.error;
 const filtered=available.filter(u=>!query||u.name?.toLowerCase().includes(query.toLowerCase()));
 const help=service?.hint||names[tool];
 const reviewing=preview&&row;
 const display=front?countryWord(countries,sideTitle(front,side)):"";
 const hint=front&&!linked?"Choose countries for each side.":army?"Select a formation to edit it, or adjust the army line.":"Draw a front or select a border to place the whole army.";
 return <div className="ef-eb" data-focus={focus||undefined} onKeyDown={e=>{
  if(e.key==="Escape"&&(mode!=="inspect"||focus||preview)){
   e.preventDefault();e.stopPropagation();
   if(mode!=="inspect")cancel();else if(preview)setPreview(false);else setFocus(false);
  }
 }}>
  <header className="ef-eb-toolbar">
   <h2>War Room</h2>
   <select aria-label="Starting front" value={front?String(index):"-1"} onChange={e=>goTo(Number(e.target.value))} disabled={state.busy}>
    <option value="-1">National forces</option>
    {fronts.map((f,i)=><option key={i} value={i} data-no-translate>{f.name||f.sides.map((_,n)=>sideTitle(f,n)).join(" / ")}</option>)}
   </select>
   <button type="button" onClick={createFront} disabled={blocked||usage>=limit} title={usage>=limit?uiString("Increase the front limit in Warfare rules."):undefined}>+ Front</button>
   {front&&<button type="button" onClick={()=>{cancel();configure(!settings);setPreview(false);setBranch("land");}} aria-pressed={settings&&!preview}>Front settings</button>}
   <span className="ef-eb-space"/>
   <button type="button" disabled={!preview&&(!front?.sides.every(s=>s.length)||blocked)} aria-pressed={preview} onClick={()=>{cancel();setPreview(!preview);}}>{preview?"Back to editing":"Preview day one"}</button>
   <button type="button" aria-label={uiString(focus?"Exit full screen":"Full screen")} title={uiString(focus?"Exit full screen":"Full screen")} onClick={()=>setFocus(!focus)}>
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" width="17" height="17"><path d={focus?"M2 7h5V2m6 0v5h5m0 6h-5v5m-6 0v-5H2":"M2 7V2h5m6 0h5v5m0 6v5h-5m-6 0H2v-5"}/></svg>
   </button>
  </header>
  <div className="ef-eb-body">
   <div className="ef-eb-stage">
    <EditorBattleMap {...{details,countries,types,record,preview,mode}} cities={opening.cities} activeOwner={preview?record?.sides[0][0]:owner}
     activeSide={preview?0:record&&drawingSide>=0?drawingSide:side}
     sides={record?.sides??sides} armies={branch==="land"||preview?visibleArmies:empty} activeArmyId={army?.id}
     units={markers} selectedIds={preview?none:selected} onLoaded={loadedMap}
     onError={notify} onSelect={selectUnit} onLine={(points,action)=>run(()=>deploy(points,action))}
     onPoint={p=>run(()=>{if(service){cancel();service.fn(p);}else deploy([p],tool);})}/>
    {!preview&&<nav aria-label="Force type" className="ef-eb-tabs">
     {[["land","Land"],["air","Air"],["naval","Naval"],["types","Unit design"]].map(([key,title])=>
      <button key={key} type="button" aria-pressed={branch===key} onClick={()=>changeMode(key)}>{uiString(title)}</button>)}
    </nav>}
    {help&&!preview&&<div className="ef-eb-tip" role="status"><span>{uiString(help)}</span><button type="button" onClick={cancel}>Cancel</button></div>}
    {!help&&opening.loading&&<div role="status" className="ef-eb-tip">Preparing battlefield...</div>}
   </div>
   <aside className="ef-eb-rail">
     {showContact&&<label className="ef-eb-contact">Border
      <select value={record?.name??""} onChange={e=>{cancel();chooseBorder(e.target.value);}}>
       {contacts.map(b=><option key={b.name} value={b.name} data-no-translate>{b.sides.map(names=>names[0]).join(" / ")} · {b.name}</option>)}
      </select>
     </label>}
     {preview?<DayOne {...opening} row={row}/>:<>
     {front&&<div className="ef-eb-sides">
      {sides.map((_,i)=><button type="button" key={i} onClick={()=>switchSide(i)} aria-pressed={i===side}>
       {flagLabel(flags,countries,sideTitle(front,i))}<small>{front.troops[i]||uiString("Auto")}</small>
      </button>)}
     </div>}
     {state.conflict&&<p role="alert">Save or discard changes to the date, warfare rules or unit types in the main editor first.</p>}
     <fieldset disabled={blocked} className="ef-eb-fields">
     {branch==="land"&&settings&&front&&<section className="ef-eb-section">
      <label>Front name<input aria-label="Front name" maxLength={80} value={front.name} onChange={e=>update({...front,name:e.target.value})}/></label>
      <div className="ef-eb-sides">{[["war","At war"],["frozen","Armistice"],["peace","Fortified border"]].map(([key,label])=><button key={key} type="button" aria-pressed={key===(front.armistice?"frozen":front.war?"war":"peace")} disabled={key==="peace"&&(sides.length>2||sides.some(s=>s.length>1))} onClick={()=>{
       if(key==="war"){update({...front,war:true,armistice:false});return;}
       const frozen=key==="frozen",plan=peaceTransition(front,false,frozen);
       if(plan.error){notify(plan.error);return;}
       if(plan.confirmation&&!window.confirm(uiString("Switch Attack orders to Hold and pause opening offensives?")))return;
       update(plan.front??peaceTransition(front,true,frozen).front);
      }}>{label}</button>)}</div>
      {sides.map((_,i)=><div key={i}><div className="ef-eb-head"><strong>{uiString(frontSideLabel(i))}</strong>
       {sides.length>2&&<button type="button" disabled={!!front.deployment?.[i]?.ids.length} onClick={()=>{
        if(sides[i].length&&!window.confirm(uiString("Remove this side and its opening orders?")))return;
        switchSide(0);update(removeFrontSide(front,i));
       }}>Remove side</button>}</div>
       {sides[i].map(c=><div className="ef-eb-head" key={c}>{flagLabel(flags,countries,c)}
        <button type="button" aria-label={uiString("Remove")+" "+c} disabled={front.deployment?.[i]?.ids.some(id=>unitOwner(byId.get(id))===c)} onClick={()=>update({...front,sides:sides.map((s,k)=>k===i?s.filter(v=>v!==c):s)})}>×</button></div>)}
       {(front.war||!sides[i].length)&&<CountryPicker label={sides[i].length?"Add allied polity":"Choose a polity"} value="" countries={land} flags={flags} allowCustom={false} exclude={sides.flat()} onChange={c=>update({...front,sides:sides.map((s,k)=>k===i?[...s,c]:s)})}/>}
      </div>)}
      {front.war&&sides.length<MAX_SCENARIO_SIDES&&<button type="button" disabled={usage+sides.length>limit}
       onClick={()=>{update(addFrontSide(front));switchSide(sides.length);}}>+ Add opposing side</button>}
      {front.war&&<p>{usage+sides.length>limit&&sides.length<MAX_SCENARIO_SIDES
        ?"Increase the front limit in Warfare rules."
        :"Each side fights every other side. Countries on the same side are allies."}</p>}
      <button type="button" disabled={!linked} className="ef-eb-primary" onClick={()=>configure(false)}>Set up forces</button>
      <button type="button" onClick={()=>{if(window.confirm(uiString("Remove this starting front? Its map units will remain."))){change({scenarioFronts:fronts.filter((_,i)=>i!==index)});goTo(-1);}}}>Remove front</button>
     </section>}
     {(!front||branch!=="land"||sides[side]?.length>1)&&<div className="ef-eb-owner"><CountryPicker label="Country" value={owner} countries={branch==="land"&&front?countries.filter(c=>sides[side].includes(c.code)):countries} flags={flags} allowCustom={false} onChange={c=>{clear();setWho(c);}}/></div>}
     {branch==="types"?<TemplateMaker {...{types,owner,blocked,onTab}} allowed={choices} onCreate={addType}/>:
      branch!=="land"?<EditorServices {...{owner,world,countries,flags,details,blocked,date,chart,onTab}} tab={branch} selectedIds={selected} onSelect={selectUnit} onChange={commit} requestPoint={(fn,tip)=>{setTool("inspect");setService({fn,hint:tip||"Choose a location on the map."});}}/>:
      !settings||!front?<>{front&&<div className="ef-eb-section">
       <div className="ef-eb-head"><h3>Armies</h3><button type="button" onClick={newArmy}>+ New army</button></div>
       {armies.map((a,i)=><button type="button" key={a.id} className="ef-eb-command" aria-pressed={army===a} onClick={()=>chooseArmy(a)}>
        <span>{i+1}</span><div data-no-translate><b>{a.name||uiString("Army {{n}}",{n:i+1})}</b><small>{a.general||uiString("Automatic command")}</small></div><b>{a.ids.length}</b>
       </button>)}
       {!armies.length&&<p>{uiString("{{n}} assigned to the front",{n:front.deployment?.[side]?.ids.length??0})} · {display}</p>}
      </div>}
      {army?<ArmyOrders {...{front,side,army,mode}} onUpdate={update} onMode={chooseMode}
       onSpread={()=>run(()=>commit({units:relocate(units,army.ids,distributeLine(army.line,army.ids.length,record,owner))}))}
       onDissolve={()=>{update(withArmies(front,side,armies.filter(a=>a!==army)));clear();}}/>:
       <section className="ef-eb-section">
        <h3>{front?"Deploy an army":"Place a formation"}</h3>
        {front&&<>
         <label>Army name<input aria-label="Army name" maxLength={GENERAL_NAME_MAX} value={name} onChange={e=>setName(e.target.value)} placeholder={uiString("Army {{n}}",{n:armies.length+1})}/></label>
         <label>Commander<input aria-label="Commander" maxLength={GENERAL_NAME_MAX} value={leader} onChange={e=>setLeader(e.target.value)} placeholder={front.generals[side]?.[armies.length]||uiString("Automatic name")}/></label>
        </>}
        {!picked.length?<><label>Unit type<select aria-label="Unit type" value={kind||""} onChange={e=>chooseType(e.target.value)}>
         {landKinds.map(t=><option key={t} value={t}>{uiString(BASE_LABELS[t])}</option>)}
         {custom.map(t=><option key={t.id} value={"own:"+t.id} data-no-translate>{t.icon} {t.name}</option>)}
        </select></label>
        <div className="ef-eb-pair">{linked&&<BattleNumber label="Divisions" value={total} onChange={quantity}/>}<BattleNumber label="Strength (%)" max={100} value={strength} onChange={setStrength}/></div>
        <Personnel value={personnel} onChange={setPersonnel}/>
        <label>Formation name<input aria-label="Formation name" maxLength={72} placeholder={uiString("Number automatically")} value={label} onChange={e=>setLabel(e.target.value)}/></label>
        </>:<p>{uiString("{{n}} selected formations will be repositioned.",{n:picked.length})}</p>}
        {linked&&<div className="ef-eb-pair">
         <button type="button" className="ef-eb-primary" aria-pressed={mode==="front"} onClick={()=>chooseMode("front")}>Draw front</button>
         <button type="button" aria-pressed={mode==="border"} onClick={()=>chooseMode("border")}>Select border</button>
        </div>}
        {linked&&picked.length>0&&<button type="button" onClick={()=>moveTo(null)}>Group selected as army</button>}
        {!picked.length&&<button type="button" aria-pressed={tool==="place"} onClick={()=>chooseMode("place")}>Place one unit</button>}
        {front&&<p>{uiString(hint)}</p>}
       </section>}
      {army&&<details className="ef-eb-section">
       <summary>Add formations</summary>
       <label>Unit type<select aria-label="Add unit type" value={kind||""} onChange={e=>chooseType(e.target.value)}>
         {landKinds.map(t=><option key={t} value={t}>{uiString(BASE_LABELS[t])}</option>)}
         {custom.map(t=><option key={t.id} value={"own:"+t.id} data-no-translate>{t.icon} {t.name}</option>)}
       </select></label>
       <BattleNumber label="Divisions" value={total} onChange={quantity}/>
       <Personnel value={personnel} onChange={setPersonnel}/>
       <BattleNumber label="Strength (%)" max={100} value={strength} onChange={setStrength}/>
       <button type="button" aria-pressed={tool==="place"} onClick={()=>chooseMode("place")}>Place one unit</button>
       {army.line?.length>0&&<button type="button" onClick={()=>run(()=>deploy(army.line,"expand"))}>Add to line</button>}
      </details>}
      {picked.length>0&&<section className="ef-eb-section">
       <div className="ef-eb-head"><strong>{uiString("{{n}} selected",{n:picked.length})}</strong><button type="button" onClick={clear}>Clear selection</button></div>
       {single&&<><label>Formation name<input aria-label="Edit formation name" maxLength={76} value={single.name||""} onChange={e=>apply({name:e.target.value})}/></label>
       <BattleNumber label="Strength (%)" value={single.strength} max={100} onChange={n=>apply({strength:n})}/>
       <Personnel key={single.id} value={personnelOfFormation(single)} onChange={n=>apply({personnel:n})}/>
       <button type="button" aria-pressed={tool==="move"} onClick={()=>chooseMode("move")}>Reposition</button></>}
       {linked&&armies.some(a=>unitOwner(byId.get(a.ids[0]))===owner)&&<label>Transfer to<select aria-label="Transfer to" value="" onChange={e=>{const a=armies.find(item=>item.id===e.target.value);if(a)moveTo(a);}}>
        <option value="">Choose army</option>
        {armies.filter(a=>unitOwner(byId.get(a.ids[0]))===owner).map(a=><option key={a.id} value={a.id} data-no-translate>{a.name}</option>)}
       </select></label>}
       {linked&&front.deployment?.[side]?.ids.some(id=>selected.includes(id))&&<button type="button" onClick={()=>remove(false)}>Return to reserve</button>}
       <button type="button" className="ef-eb-delete" onClick={()=>remove(true)}>Delete selected</button>
      </section>}
      <details className="ef-eb-section" open={roster} onToggle={e=>expand(e.target.open)}>
       <summary>{uiString("Formations ({{n}})",{n:available.length})}</summary>
       <input aria-label="Search formations" type="search" value={query} placeholder={uiString("Search formations")} onChange={e=>search(e.target.value)}/>
       <button type="button" disabled={!filtered.length} onClick={()=>{select(filtered.map(u=>u.id));pick("");}}>Select all shown</button>
       <div className="ef-eb-list">{filtered.map(u=><label key={u.id} className="ef-eb-check">
        <input type="checkbox" checked={selected.includes(u.id)} onChange={()=>selectUnit(u.id,true)}/>
        <span data-no-translate>{u.name}</span><small>{u.strength}%</small>
       </label>)}</div>
      </details>
      {front&&<OpeningRules {...{front,side}} onUpdate={update}/>}
     </>:null}
     </fieldset>
    </>}
   </aside>
  </div>
  <footer>
   <button type="button" disabled={blocked||!state.undo||preview} onClick={()=>{clear();state.history("undo");}}>Undo</button>
   <button type="button" disabled={blocked||!state.redo||preview} onClick={()=>{clear();state.history("redo");}}>Redo</button>
   <span role="status">{issue?uiString(issue):reviewing?uiString("{{n}} formations on day one",{n:row.units.length}):state.dirty?"Unsaved deployment":"Changes apply to new campaigns."}</span>
   <button type="button" disabled={blocked||!state.dirty} onClick={()=>{reset();state.discard();}}>Discard</button>
   <button type="button" className="ef-eb-primary" disabled={blocked||!state.dirty} onClick={()=>{cancel();state.save();}}>{state.busy?"Saving...":"Save deployment"}</button>
  </footer>
  <DesignerDraftNavigationDialog navigation={state.navigation} blocked={state.blocked} name={uiString("War Room")} message={state.message} description="Save this deployment before leaving the War Room?"/>
 </div>;
}
