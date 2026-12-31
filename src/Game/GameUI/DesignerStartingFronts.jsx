/*! Scenario starting conflict authoring. The battlefield geometry is native. */
import React,{useState,lazy,Suspense} from "react";
import {uiString} from "../../runtime/translator.js";
import {blankScenarioFront,MAX_SCENARIO_SIDES,scenarioFrontLimit,scenarioFrontCost} from "../../runtime/fronts/scenarioFronts.js";
import {MAX_SIDE_MEMBERS,MAX_TROOPS_PER_SIDE,MAX_COMMANDS,BATTLEFIELD_NAME_MAX,GENERAL_NAME_MAX} from "../../runtime/fronts/constants.js";
import {PoliticsFlag,useDesignerScenarioFlags} from "./DesignerPoliticsPrimitives.jsx";
import {CountryPicker,AcceptedNumber} from "./DesignerMilitaryControls.jsx";
import {DesignerDraftNavigationDialog} from "./useDesignerDraftNavigation.jsx";
import {useDesignerStartingMilitary} from "./useDesignerStartingMilitary.js";
import {findUnitType,normalizeUnitTypes} from "../../runtime/unitTypes.js";
import {BASE_GLYPHS,BASE_LABELS} from "./ScenarioUnitTypes.jsx";
import {eligibleStartingUnit,startingMilitaryCountries,startingFrontsDraft,planStartingFrontSave,peaceTransition,addFrontSide,removeFrontSide,frontSideLabel,allocationShortage,startingFrontUsage} from "./designerStartingMilitary.js";
import "./designerStartingMilitary.css";

const DeploymentPointPicker=lazy(()=>import("./DeploymentPointPicker.jsx"));
const emptyWorld={},emptyFront=blankScenarioFront();
const titleOf=front=>front.name||uiString("Unnamed front");
const countOf=n=>n===0?uiString("Automatic"):String(n);
const stanceLabel=s=>s==="advance"?"Attack":s==="dig in"?"Dig in":"Hold";
function Card({title,children}){
 return <section className="oh-military-card"><header><h2>{title}</h2></header>{children}</section>;
}
export function StartingMilitarySave({state,label,description}){
 return <footer className="oh-war-command oh-starting-save"><div><strong className={state.dirty?"oh-war-dirty":""}>{state.dirty?"Unsaved changes":"No unsaved changes"}</strong><small>{description}</small>{(state.message||state.dirty&&state.error)&&<small role="alert" className="oh-starting-error">{uiString(state.message||state.error)}</small>}</div><div className="oh-starting-save-actions"><button type="button" disabled={state.blocked||!state.dirty} onClick={state.discard}>Discard</button><button type="button" className="oh-ad-primary" disabled={state.blocked||!state.dirty||Boolean(state.error)} onClick={state.save}>{state.busy?"Saving...":label}</button></div></footer>;
}
function Choices({choices,value,change,disabled,label}){
 return <div className="oh-starting-choices" role="group" aria-label={uiString(label)}>{choices.map(([key,name])=><button type="button" key={key} aria-pressed={key===value} disabled={disabled} onClick={()=>change(key)}>{name}</button>)}</div>;
}
function StartingRoster({front,index,update,blocked,world,draft,onTab,details}){
 const [located,locate]=useState(null);
 const plans=front.deployment??front.sides.map(()=>null),plan=plans[index],ids=plan?.ids??[];
 const units=Array.isArray(world.units)?world.units:[],types=normalizeUnitTypes(world.unitTypes);
 const claimed=new Set(draft.flatMap(row=>(row.deployment??[]).flatMap(other=>other&&other!==plan?other.ids:[])));
 const eligible=units.filter(u=>eligibleStartingUnit(u,front.sides[index]));
 const invalid=units.filter(u=>["infantry","armor","artillery","garrison"].includes(u?.type)&&front.sides[index].includes(u.ownerCode??u.owner)&&!eligible.includes(u));
 const reserve=eligible.filter(u=>!ids.includes(u.id)&&!claimed.has(u.id));
 const setPlan=(mode,nextIds=ids)=>{
  if(!mode&&(!plan||front.armies?.[index]?.length))return;
  const deployment=plans.map((item,side)=>side===index?(mode?{mode,ids:nextIds}:null):item);
  const troops=front.troops.map((n,side)=>side!==index?n:mode==="placed"?nextIds.length:mode==="fill"?Math.max(front.sides.length-1,n,nextIds.length):n<front.sides.length-1?0:n);
  update({deployment:deployment.some(Boolean)?deployment:undefined,troops});
 };
 const attached=new Set((front.armies?.[index]??[]).flatMap(army=>army.ids));
 const automatic=attached.size?[]:[["","Automatic"]];
 const deselect=id=>setPlan(plan.mode,ids.filter(key=>key!==id));
 return <div className="oh-front-side-section">
  <strong>Map formations</strong>
  <Choices label="Map formations" choices={[...automatic,["placed","Placed only"],["fill","Fill to total"]]} value={plan?.mode??""} disabled={blocked} change={mode=>setPlan(mode)}/>
  {plan?<><small>{plan.mode==="placed"?"Only selected formations enter this front.":"Selected formations count toward the total. The game raises the remainder."}</small>
   <small>Place these units near the front. Units outside the battlefield stay in reserve.</small>
   {attached.size>0&&<small>Return army formations to reserve in the War Room before changing their assignment.</small>}
   <small>{uiString("{{selected}} selected, {{reserve}} in reserve, {{raised}} to raise",{selected:ids.length,reserve:reserve.length,raised:plan.mode==="fill"?Math.max(0,front.troops[index]-ids.length):0})}</small>
   <div className="oh-front-members">
    {eligible.map(unit=>{
     const custom=findUnitType(types,unit.unitType),selected=ids.includes(unit.id),taken=claimed.has(unit.id);
     return <div className="oh-front-member" key={unit.id}>
      <span data-no-translate>{custom?.icon||BASE_GLYPHS[unit.type]}</span>
      <strong data-no-translate>{unit.name||unit.id}<br/><small>{unit.ownerCode??unit.owner} / {custom?.name||uiString(BASE_LABELS[unit.type])} / {unit.strength??100}%</small></strong>
      <button type="button" disabled={blocked} onClick={()=>locate(unit)}>Locate</button>
      <button type="button" aria-pressed={selected} disabled={blocked||taken||attached.has(unit.id)} onClick={()=>selected?deselect(unit.id):setPlan(plan.mode,[...ids,unit.id])}>{taken?"Assigned elsewhere":attached.has(unit.id)?"In army":selected?"Selected":"Reserve"}</button>
     </div>;
    })}
    {invalid.map((unit,i)=><small key={"invalid"+i}><span data-no-translate>{unit.name||unit.id}</span> {unit.committedTo?"Already committed":"Check map position and identity"}</small>)}
    {ids.filter(id=>!eligible.some(u=>u.id===id)).map(id=><button type="button" disabled={blocked} key={id} onClick={()=>deselect(id)}>Remove unavailable formation <span data-no-translate>{id}</span></button>)}
   </div>
   {!eligible.length&&<small>No land formations placed for this side.</small>}
   <button type="button" disabled={blocked} onClick={()=>onTab("deployment")}>Open deployment</button>
   {located&&<Suspense fallback={<small>Loading the map.</small>}><DeploymentPointPicker mode="locate" unit={located} details={details} types={types} onClose={()=>locate(null)}/></Suspense>}
  </>:<small>Nearby units join the generated formations automatically.</small>}
 </div>;
}
function Side({front,index,update,countries,flags,blocked,world,draft,onTab,details,removeSide}){
 const members=front.sides[index],generals=front.generals[index],forms=front.forms??front.sides.map(()=>"");
 const sideLabel=frontSideLabel(index),limit=front.war?MAX_SIDE_MEMBERS:1;
 const setAt=(key,value)=>update({[key]:front[key].map((v,i)=>i===index?value:v)});
 const changeGeneral=(i,value)=>setAt("generals",generals.map((name,j)=>j===i?value:name));
 const moveGeneral=(i,delta)=>{
  const next=generals.slice();[next[i],next[i+delta]]=[next[i+delta],next[i]];setAt("generals",next);
 };
 return <section className="oh-military-card oh-front-side" style={sideColour(index)}>
  <header><h2>{sideLabel}</h2><small data-no-translate>{members.length} / {limit}</small>
   {front.sides.length>2&&<button className="oh-side-remove" type="button" disabled={blocked} onClick={()=>removeSide(index)}>Remove side</button>}
  </header>
  <div className="oh-side-fields">
  <div className="oh-side-group">
  <div className="oh-front-members">{members.map(name=><div className="oh-front-member" key={name}><PoliticsFlag url={flags(name)}/><strong data-no-translate>{countries.find(c=>c.code===name)?.name||name}</strong><button type="button" aria-label={uiString("Remove")+" "+name} disabled={blocked} onClick={()=>setAt("sides",members.filter(p=>p!==name))}>×</button></div>)}</div>
  {members.length<limit&&<CountryPicker label={members.length?"Add allied polity":"Choose a polity"} value="" onChange={name=>setAt("sides",[...members,name])} countries={countries} flags={flags} exclude={front.sides.flat()} allowCustom={false} disabled={blocked}/>}
  <StartingRoster {...{front,index,update,blocked,world,draft,onTab,details}}/>
  {front.deployment?.[index]?.mode!=="placed"&&<div className="oh-front-side-section"><strong>Initial formations</strong><div className="oh-front-count-edit"><AcceptedNumber aria-label={uiString(sideLabel)+" "+uiString("Initial formations")} min={front.sides.length-1} max={MAX_TROOPS_PER_SIDE} step={1} value={front.troops[index]||""} placeholder={uiString("Automatic")} disabled={blocked} onAccept={raw=>{
   if(raw.trim()==="")return false;const n=Number(raw);if(!Number.isInteger(n)||n<front.sides.length-1||n>MAX_TROOPS_PER_SIDE)return false;setAt("troops",n);return true;
  }}/><button type="button" aria-pressed={front.troops[index]===0} disabled={blocked||Boolean(front.deployment?.[index])} onClick={()=>setAt("troops",0)}>Automatic allocation</button></div><small>{front.troops[index]===0?"Based on force size and border length.":front.sides.length>2?uiString("{{count}} formations across {{opponents}} opposing sides.",{count:front.troops[index],opponents:front.sides.length-1}):"Total formations at the start of the campaign."}</small></div>}
  </div>
  <div className="oh-side-group">
  <div className="oh-front-side-section"><strong>Initial stance</strong><Choices label="Initial stance" choices={front.war&&!front.armistice?[["hold","Hold"],["dig in","Dig in"],["advance","Attack"]]:[["hold","Hold"],["dig in","Dig in"]]} value={front.stance[index]} change={value=>setAt("stance",value)} disabled={blocked}/></div>
  <div className="oh-front-side-section"><strong>Deployment form</strong><Choices label="Deployment form" choices={[["","Inherited"],["front","Fronts"],["swarm","Swarms"]]} value={forms[index]} change={value=>update({forms:forms.map((v,i)=>i===index?value:v)})} disabled={blocked}/></div>
  <div className="oh-front-side-section"><div className="oh-front-roster-head"><strong>Command roster</strong><small data-no-translate>{generals.length} / {MAX_COMMANDS}</small></div><small>Names follow command order. Unnamed commands use native names.</small>
   <div className="oh-front-generals">{generals.map((name,i)=><div key={i} className="oh-front-general"><small data-no-translate>{i+1}.</small><input aria-label={uiString(sideLabel)+" "+uiString("Commander")+" "+(i+1)} value={name} placeholder={uiString("Automatic name")} maxLength={GENERAL_NAME_MAX} disabled={blocked} onChange={e=>changeGeneral(i,e.target.value)}/><button type="button" disabled={blocked||i===0} aria-label={uiString("Move up")+" "+(i+1)} onClick={()=>moveGeneral(i,-1)}>↑</button><button type="button" disabled={blocked||i===generals.length-1} aria-label={uiString("Move down")+" "+(i+1)} onClick={()=>moveGeneral(i,1)}>↓</button><button type="button" disabled={blocked} aria-label={uiString("Remove")+" "+(i+1)} onClick={()=>setAt("generals",generals.filter((_,j)=>j!==i))}>×</button></div>)}</div>
   <button type="button" disabled={blocked||generals.length>=MAX_COMMANDS} onClick={()=>setAt("generals",[...generals,""])}>+ Add commander</button>
  </div>
  {front.armies?.[index]?.length>0&&<div className="oh-front-side-section">
   <strong>Starting armies</strong>
   {front.armies[index].map(army=><div className="oh-front-roster-head" key={army.id}>
    <span data-no-translate>{army.name||army.general||uiString("Unnamed army")}</span>
    <small>{uiString("{{count}} assigned",{count:army.ids.length})}</small>
   </div>)}
   <button type="button" disabled={blocked} onClick={()=>onTab("room")}>Manage armies in War Room</button>
  </div>}
  </div></div>
 </section>;
}
const sideColour=index=>({ "--oh-side-colour": "var(--oh-front-"+String.fromCharCode(97+index)+")" });
function Allocation({front,active,select,countries,flags,add,blocked,budget}){
 const total=front.troops.reduce((sum,n)=>sum+n,0),explicit=front.troops.every(n=>n>0);
 const count=front.sides.length,multi=count>2;
 const extra=count+1>MAX_SCENARIO_SIDES?0:count;
 const available=extra>0&&extra<=budget;
 return <section className="oh-military-card oh-front-overview">
  <header><h2>Opening force allocation</h2>
   {front.war&&extra>0&&<button type="button" disabled={blocked||!available} onClick={add}>+ Add opposing side</button>}
  </header>
  {front.war&&!front.armistice&&<p>Allies fight together. Each separate side fights every other side.</p>}
  {front.war&&extra>budget&&extra>0&&<small className="oh-war-dirty">{uiString("Another side needs {{count}} free fronts. Increase the front limit in Warfare rules.",{count:extra})}</small>}
  {multi?<div className="oh-front-select" role="group" aria-label="Select a side to edit">
   {front.sides.map((members,i)=>{
    const country=members[0],name=countries.find(c=>c.code===country)?.name||country;
    return <button type="button" key={i} style={sideColour(i)} aria-pressed={i===active} onClick={()=>select(i)}>
     <span><strong>{frontSideLabel(i)}</strong><small>{allocationShortage(front,i)?uiString("Needs at least {{count}}",{count:count-1}):countOf(front.troops[i])}</small></span>
     <span>{name?<><PoliticsFlag url={flags(country)}/><b data-no-translate>{name}</b>
      {members.length>1&&<small data-no-translate>+{members.length-1}</small>}</>:<b>Choose a polity</b>}</span>
    </button>;
   })}
  </div>:<div className="oh-front-allocation"><div><strong data-side="a" data-no-translate>{countOf(front.troops[0])}</strong><small>Side A</small></div><small>Formations per side</small><div><strong data-side="b" data-no-translate>{countOf(front.troops[1])}</strong><small>Side B</small></div></div>}
  {explicit&&<div className="oh-front-allocation-bar" aria-label="Formation comparison">
   {front.troops.map((n,i)=><i key={i} style={{...sideColour(i),flex:n}}/>)}
  </div>}
  <p>{explicit?uiString("{{count}} formations in total.",{count:total}):"Automatic formation counts are set at campaign start."}
   {multi&&<> {uiString("{{sides}} sides use {{fronts}} starting fronts.",{sides:count,fronts:scenarioFrontCost(front)})}</>}</p>
 </section>;
}
function Geometry(){
 return <svg viewBox="0 0 220 50" role="img" aria-label="Schematic territory boundary"><path d="M1 1H108L99 13 113 24 96 37 103 49H1Z" fill="var(--oh-front-a)" opacity=".22"/><path d="M108 1H219V49H103L96 37 113 24 99 13Z" fill="var(--oh-front-b)" opacity=".22"/><path d="M108 1L99 13 113 24 96 37 103 49" stroke="currentColor" strokeDasharray="4 3" strokeWidth="1.5" fill="none"/><text x="50" y="29" fill="var(--oh-front-a)" textAnchor="middle" fontSize="12">A</text><text x="166" y="29" fill="var(--oh-front-b)" textAnchor="middle" fontSize="12">B</text></svg>;
}
export default function DesignerStartingFronts({details,onDetailsChange,parentBusy,onDomainState,navigationRef,onTab,onMap,onDiplomacy}){
 const world=details?.data?.world??emptyWorld;
 const state=useDesignerStartingMilitary({details,field:"scenarioFronts",read:startingFrontsDraft,plan:planStartingFrontSave,onDetailsChange,parentBusy,onDomainState,navigationRef});
 const {draft,change,blocked}=state;
 const flags=useDesignerScenarioFlags(details,true),countries=startingMilitaryCountries(world,true);
 const [selected,setSelected]=useState(0),[filter,setFilter]=useState("all"),[query,setQuery]=useState(""),[editName,setEditName]=useState(false);
 const index=Math.max(0,Math.min(selected,draft.length-1)),hasFront=Boolean(draft[index]),front=draft[index]??emptyFront;
 const [side,setSide]=useState(0);
 const multi=front.sides.length>2,active=Math.min(side,front.sides.length-1);
 const limit=scenarioFrontLimit(world),usage=startingFrontUsage(draft),budget=limit-usage;
 const changeSides=(value,focus)=>{
  if(blocked||!hasFront||value===front)return;
  change(draft.map((row,i)=>i===index?value:row));
  setSide(focus);
 };
 const add=()=>{
  if(front.sides.length>budget)return;
  changeSides(addFrontSide(front),front.sides.length);
 };
 const removeSide=i=>{
  if(blocked||!multi)return;
  if(!window.confirm(uiString("Remove {{side}} and its orders? Its map formations will stay in the scenario.",{side:uiString(frontSideLabel(i))})))return;
  changeSides(removeFrontSide(front,i),Math.max(0,i-1));
 };
 const update=patch=>{if(hasFront&&!blocked)change(draft.map((row,i)=>i===index?{...row,...patch}:row));};
 const status=f=>f.armistice?"frozen":f.war?"war":"peace";
 const chooseWar=key=>{
  if(!hasFront||key===status(front))return;
  if(key==="war"){update({war:true,armistice:false});return;}
  const frozen=key==="frozen",plan=peaceTransition(front,false,frozen);
  if(plan.error){state.setMessage(plan.error);return;}
  if(plan.confirmation&&!window.confirm(uiString("Switch Attack orders to Hold and pause opening offensives?")))return;
  update(plan.front??peaceTransition(front,true,frozen).front);
 };
 const create=()=>{if(blocked||budget<1)return;change([...draft,blankScenarioFront()]);setSelected(draft.length);setSide(0);setFilter("all");setQuery("");setEditName(true);};
 const remove=()=>{if(!hasFront||blocked||!window.confirm(uiString("Delete this starting front?")))return;change(draft.filter((_,i)=>i!==index));setSelected(Math.max(0,index-1));setSide(0);setEditName(false);};
 const categories=[["all","All"],["war","At war"],["frozen","Armistice"],["peace","Border"]];
 const rows=draft.map((f,i)=>({f,i})).filter(({f})=>(filter==="all"||status(f)===filter)&&[f.name,...f.sides.flat()].some(s=>s.toLowerCase().includes(query.trim().toLowerCase())));
 return <div className="oh-military-config oh-starting-fronts">
  <div className="oh-politics-workbench oh-front-workbench">
   <aside className="oh-politics-roster"><header className="oh-politics-pane-header"><strong>Starting fronts</strong><small data-no-translate>{usage} / {limit}</small></header>
    <button className="oh-ad-primary" type="button" disabled={blocked||budget<1} onClick={create}>+ Create front</button>
    <button type="button" disabled={blocked} onClick={()=>onTab("room")}>Open War Room</button>
    {budget<1&&<small className="oh-war-muted">Front limit reached. Adjust it in Warfare rules.</small>}
    <input type="search" aria-label="Search fronts" placeholder={uiString("Search...")} value={query} onChange={e=>setQuery(e.target.value)}/>
    <div className="oh-starting-filters">{categories.map(([key,label])=><button type="button" key={key} aria-pressed={filter===key} onClick={()=>setFilter(key)}>{label} <span data-no-translate>{key==="all"?draft.length:draft.filter(f=>status(f)===key).length}</span></button>)}</div>
    <div className="oh-politics-roster-scroll">{rows.map(({f,i})=><button key={i} className="oh-politics-roster-row oh-front-directory-row" type="button" aria-pressed={i===index} disabled={blocked} onClick={()=>{setSide(0);setSelected(i);setEditName(false);}}><span><strong data-no-translate>{titleOf(f)}</strong><small data-no-translate>{f.sides.length>2?uiString("{{sides}} sides · {{fronts}} fronts",{sides:f.sides.length,fronts:scenarioFrontCost(f)}):f.troops.map(countOf).join(" · ")}</small></span><i data-peace={!f.war||undefined}>{f.armistice?"Armistice":f.war?"At war":"Border"}</i></button>)}{!rows.length&&<p>{draft.length?"No results.":"No starting fronts yet."}</p>}</div>
    <small className="oh-war-muted">Applied when a new campaign opens.</small>
   </aside>
   <div className="oh-politics-main oh-front-main">
    {hasFront?<><section className="oh-military-profile-head"><div><small>Starting conflict</small>{editName?<input aria-label="Front name" maxLength={BATTLEFIELD_NAME_MAX} value={front.name} onChange={e=>update({name:e.target.value})} disabled={blocked}/>:<h1 data-no-translate>{titleOf(front)}</h1>}<p>Initial battlefield configuration</p></div><button type="button" disabled={blocked} onClick={()=>setEditName(v=>!v)}>{editName?"Done":"Edit"}</button></section>
    <Card title="Conflict status"><div className="oh-front-status-options">{[["war","At war","Active hostilities from day one"],["frozen","Armistice","Troops hold the line until peace or renewed fighting"],["peace","Fortified border","Opposing forces positioned at peace"]].map(([war,label,description])=><button type="button" key={String(war)} aria-pressed={war===status(front)} disabled={blocked} onClick={()=>chooseWar(war)}><strong>{label}</strong><small>{description}</small></button>)}</div></Card>
    <Allocation {...{front,active,countries,flags,add,blocked,budget}} select={setSide}/>
    <div className="oh-front-sides" data-multi={multi||undefined}>{(multi?[active]:[0,1]).map(i=><Side key={index+":"+i} front={front} index={i} {...{update,countries,flags,blocked,world,draft,onTab,details,removeSide}}/>)}</div></>:<Card title="No starting fronts yet"><p>Author a front to assemble opposing armies when a new campaign opens. Wars may still open battlefields automatically when their territories touch.</p><button className="oh-ad-primary" type="button" disabled={blocked} onClick={create}>+ Create front</button></Card>}
   </div>
   <aside className="oh-politics-inspector"><header className="oh-politics-pane-header"><strong>Front inspector</strong></header><div className="oh-politics-inspector-scroll">
    {multi?<Card title="Opposing sides"><p>Each pair uses one starting front. Armies deploy along shared borders.</p>
     <dl className="oh-unit-facts">{front.sides.map((members,i)=><div key={i}>
      <dt style={sideColour(i)} className="oh-side-name">{frontSideLabel(i)}</dt>
      <dd>{uiString(stanceLabel(front.stance[i]))}</dd>
     </div>)}</dl>
    </Card>:<><Card title="Front geometry"><Geometry/><p>The front follows the border between the two sides. The diagram shows how they meet.</p></Card>
     {hasFront&&<Card title="Scenario start"><dl className="oh-unit-facts">{[["Conflict",front.armistice?"Armistice":front.war?"At war":"Fortified border"],["Side A stance",stanceLabel(front.stance[0])],["Side B stance",stanceLabel(front.stance[1])]].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{uiString(value)}</dd></div>)}</dl></Card>}</>}
    <Card title="What happens on day one?"><p>Forces take up their positions and follow the opening orders. Each side shares its formations across its fronts.</p></Card>
    <button type="button" disabled={blocked} onClick={onMap}>Inspect territory in Map Editor →</button><button type="button" disabled={blocked} onClick={()=>onTab("rules")}>Warfare rules →</button><button type="button" disabled={blocked} onClick={onDiplomacy}>Diplomacy →</button>
   </div>{hasFront&&<div className="oh-politics-save"><button className="oh-unit-delete" type="button" disabled={blocked} onClick={remove}>Delete front</button></div>}</aside>
  </div>
  <StartingMilitarySave state={state} label="Save fronts" description="Starting fronts affect new campaigns only."/>
  <DesignerDraftNavigationDialog navigation={state.navigation} blocked={blocked} name={uiString("Starting fronts")} message={state.message||state.error} description="Save your changes before leaving Starting fronts?"/>
 </div>;
}
