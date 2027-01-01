/*! erafield | Force Manager. AGPL-3.0-or-later. */
import React,{useEffect,useMemo,useRef,useState} from "react";
import {getNationFlags,JSON_URLS,readJson} from "../../runtime/assets.js";
import {readWorldState,UNIT_STATUSES,UNIT_POSTURES,UNIT_TYPES} from "../../runtime/gameState.js";
import {resolvePolityFlag} from "../../runtime/polityFlags.js";
import {activeWars} from "../../runtime/gameFeatures.js";
import {adminFormationMap} from "../../runtime/adminFormation.js";
import {loadAdminFormationContext,reviewFormationChange,applyFormationChange} from "../../runtime/adminFormationService.js";
import {captureUnitAdminTarget,unitAdminTargetCurrent,unitAdminContextKey,getUnitTypes,getUnitOwnerCode,
    getUnitOrder,unitReadyOn,warRoomManaged,setInteractionMode,getInteractionMode,reloadUnitAdminView} from "../Map/unitsController.js";
import {isSimulationBusy} from "../AI/simulationStatus.js";
import {projectForceRegistry,formationDraft,formationDraftDirty,formationTypeChoices,prepareFormationRepair,OWN_TYPE} from "./forceRegistry.js";
import {ToolFlag} from "./TerritoryTools.jsx";
import {uiString} from "../../runtime/translator.js";
import "./worldToolsCommand.css";
import {formationDetails,canSetGroundCondition} from "../../runtime/adminFormationDetails.js";
import {personnelOfFormation} from "../../runtime/fronts/formationPersonnel.js";
import "./worldMilitaryForces.css";

const symbols={infantry:"M3 5L21 19M21 5L3 19",armor:"M5 12A7 4 0 1 0 19 12A7 4 0 1 0 5 12",
    artillery:"M10 12A2 2 0 1 0 14 12A2 2 0 1 0 10 12",air:"M4 16L12 7L20 16M12 7V17",
    naval:"M12 6V17M8 9H16M5 12Q12 23 19 12",garrison:"M5 16V9H9V12H15V9H19V16Z"};
function SymbolMark({type}){
    return <svg aria-hidden="true" width="25" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
        <rect x="2" y="5" width="20" height="14"/><path d={symbols[type]}/>
    </svg>;
}
const coords=p=>p.lng.toFixed(3)+", "+p.lat.toFixed(3);
const short=s=>String(s??"").replaceAll("-"," ");
const diff=(a,b)=>a===b?String(a??""):String(a||a===0?a:"—")+" → "+String(b||b===0?b:"—");
const properties=["name","type","unitType","strength","status","posture","composition","note","ownerCode","regionId","airRole"];
const propLabels={name:"Name",type:"Type",unitType:"Scenario type",strength:"Strength",status:"Status",posture:"Posture",composition:"Composition",note:"Note",ownerCode:"Owner",regionId:"Region",airRole:"Air role"};
const fields={personnel:"Personnel",training:"Training",readiness:"Readiness",fatigue:"Fatigue",entrenchment:"Entrenchment",supply:"Supply"};
const detailsHelp={
    personnel:"Personnel at full strength",
    training:"Training quality in combat. Recruitment dates stay the same.",
    readiness:"Combat and movement readiness",
    fatigue:"Starting fatigue when joining a front with fatigue enabled",
    entrenchment:"Starting entrenchment when joining a front",
    supply:"Maximum supply available to this formation on the front"
};
const additions=(draft,unit)=>({...formationDetails(unit),...draft.details});
const perPage=5;
const capture=unit=>unit?{unit,target:captureUnitAdminTarget(unit)}:null;

function Icon({name}){
    const paths={
        search:"M16 10A6 6 0 1 1 4 10A6 6 0 1 1 16 10M14.4 14.4L21 21",
        filters:"M6 4V20M12 4V20M18 4V20M3 9H9M9 15H15M15 7H21",
        plus:"M12 4V20M4 12H20",close:"M5 5L19 19M5 19L19 5",
        map:"M3 6L9 3L15 6L21 3V18L15 21L9 18L3 21ZM9 3V18M15 6V21",
        locate:"M20 12A8 8 0 1 0 4 12A8 8 0 1 0 20 12M12 1V7M12 17V23M1 12H7M17 12H23",
        back:"M15 5L8 12L15 19",next:"M9 5L16 12L9 19",more:"M5 9L12 16L19 9",
        info:"M21 12A9 9 0 1 0 3 12A9 9 0 1 0 21 12M12 11V17M12 7V8"
    };
    return <svg width="17" height="17" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24"><path d={paths[name]}/></svg>;
}

// Project only the authored regions in the current viewport. No external tile source.
const PositionMap=React.memo(function PositionMap({unit,to,rows,focus}){
    const dx=((to?.lng??unit.lng)-unit.lng+540)%360-180;
    const dy=(to?.lat??unit.lat)-unit.lat;
    const k=Math.max(.15,Math.cos((unit.lat+dy/2)*Math.PI/180));
    const scale=Math.min(175,290/Math.max(.01,Math.abs(dx)*k),96/Math.max(.01,Math.abs(dy)));
    const x=lng=>170+(((lng-unit.lng+540)%360-180)-dx/2)*scale*k;
    const y=lat=>68-(lat-unit.lat-dy/2)*scale;
    const paths=[];
    for(const row of rows??[]){
        const [w,s,e,n]=row.bbox;
        if(y(n)>136||y(s)<0||Math.min(x(w),x(e))>340||Math.max(x(w),x(e))<0)continue;
        if(row.water)continue;
        const rings=row.geometry.type==="Polygon"?row.geometry.coordinates:row.geometry.coordinates.flat();
        const d=rings.map(ring=>{
            let previous="";
            return ring.map(([lng,lat])=>{
                const point=Math.round(x(lng))+","+Math.round(y(lat));
                if(previous===point)return "";
                const command=previous?"L":"M";previous=point;return command+point;
            }).join("")+"Z";
        }).join("");
        paths.push(<path key={row.id} d={d} fillRule="evenodd" fill={row.id===unit.regionId?"#46675e":"#384f4e"} stroke="#819591" strokeWidth=".7"/>);
    }
    return <figure className="ef-c-map">
        <svg viewBox="0 0 340 136" role="img" aria-label="Formation position">
            {paths}
            {to&&<line x1={x(unit.lng)} y1={y(unit.lat)} x2={x(to.lng)} y2={y(to.lat)} stroke="#f8d087" strokeWidth="2" strokeDasharray="5 3"/>}
            {[unit,to].filter(Boolean).map((p,i)=><circle key={i} cx={x(p.lng)} cy={y(p.lat)} r="5" stroke="#111923" strokeWidth="2" fill={i?"#f8d087":"#a4e8d2"}/>)}
        </svg>
        <figcaption className="ef-c-line"><span>Current position <b>{coords(unit)}</b></span>
            <button type="button" onClick={()=>focus(unit)}>View on map</button></figcaption>
        {to&&<div>Proposed position <b>{coords(to)}</b></div>}
        {!rows&&<small>Loading regional outlines…</small>}
        {rows&&!rows.length&&<small>Regional outlines unavailable.</small>}
    </figure>;
});

function ChangeReview({review,back,apply,rows,focus}){
    const {changes,draft}=review;
    return <article className="ef-c-box">
        <h3>{draft.op==="disband"?"Review disbandment":draft.op==="transfer"?"Review ownership transfer":draft.op==="move"?"Review relocation":"Review formation changes"}</h3>
        <small>Nothing has been saved. The selected formations and orders will be checked again.</small>
        {changes.map(({before,after,order,afterOrder,position})=><section className="ef-c-change" key={before.id}>
            <strong data-no-translate="">{before.name} · {before.ownerCode}</strong>
            {draft.op==="move"&&<PositionMap unit={before} to={after} rows={rows} focus={focus}/>}
            {position&&<small>{position.regionName||uiString("Open water")} · {position.controller||uiString("No controller")} · {uiString("Terrain checked")}</small>}
            {!after?<strong>This formation will be removed permanently.</strong>:properties.filter(k=>before[k]!==after[k]||
                (k==="strength"&&changes.length>1)).map(k=><div key={k} className="ef-c-line"><span>{uiString(propLabels[k])}</span>
                <strong data-no-translate="">{diff(before[k],after[k])}{k==="strength"?"%":""}</strong></div>)}
            {after&&draft.op==="edit"&&Object.keys(draft.patch?.details??{}).map(key=>
                <div key={key} className="ef-c-line"><span>{uiString(fields[key])}</span>
                    <strong>{diff(formationDetails(before)[key],formationDetails(after)[key])}{key!=="personnel"?"%":""}</strong>
                </div>)}
            {order&&<div>{uiString("Standing order")} · {order.kind} · {!afterOrder?uiString("Cancel order"):
                order.toLng!==afterOrder.toLng||order.toLat!==afterOrder.toLat?uiString("Move patrol station"):uiString("Keep order")}</div>}
        </section>)}
        {["strength","reinforce"].includes(draft.op)&&<small>Positions, postures and standing orders stay unchanged.</small>}
        <div className="ef-c-line"><button type="button" onClick={back}>Back to draft</button>
            <button type="button" className={draft.op==="disband"?"ef-c-danger":"ef-c-primary"} onClick={apply}>
                {draft.op==="disband"?"Disband formation":draft.op==="transfer"?"Transfer ownership":draft.op==="move"?"Confirm relocation":"Apply changes"}
            </button></div>
    </article>;
}

function Strength({value,set}){
    return <label>Strength (%)<span className="ef-c-line">
        <input aria-label="Strength slider" type="range" min="0" max="100" value={value||0} onChange={e=>set(e.target.value)}/>
        <input aria-label="Formation strength" type="number" min="0" max="100" step="1" value={value} onChange={e=>set(e.target.value)}/>
    </span></label>;
}
function Order({order,value,choose}){
    if(!order)return <small>No standing order</small>;
    return <div className="ef-c-box"><strong>Standing order · {order.kind}</strong>
        <small>{order.targetLabel} {order.toLng}, {order.toLat} {order.note}</small>
        <label>Order after this edit<select aria-label="Order after this edit" value={value} onChange={e=>choose(e.target.value)}>
            <option value="">Keep if compatible</option><option value="keep">Keep order</option><option value="cancel">Cancel order</option>
        </select></label>
        <small>Keeping an order can override your edits on the next turn. A retained patrol follows a relocation.</small>
    </div>;
}

function DetailsDialog({unit,draft,flag,owner,close,keep,rows,focus,copy,reinforce,dirty,disabled}){
    const dialog=useRef(null);
    const [values,set]=useState(()=>({...additions(draft,unit),note:draft.note,name:draft.name}));
    const base=formationDetails(unit);
    const ground=activeWars().battlefields&&canSetGroundCondition(unit);
    useEffect(()=>{
        const node=dialog.current;
        node.showModal();
        return ()=>node.close();
    },[]);
    const edit=key=>e=>set({...values,[key]:e.target.value});
    const save=e=>{
        e.preventDefault();
        if(disabled)return;
        const {details:old,...next}=draft;
        next.name=values.name;
        next.note=values.note;
        const patch={};
        if(ground)for(const key of Object.keys(fields)){
            if(String(values[key])!==String(base[key]))patch[key]=Number(values[key]);
        }
        if(Object.keys(patch).length)next.details=patch;
        keep(next);
    };
    const changed=dirty||Object.entries({...additions(draft,unit),note:draft.note,name:draft.name}).some(([k,v])=>String(values[k])!==String(v));
    return <dialog ref={dialog} className="ef-fm-modal" aria-labelledby="ef-fm-dialog-title"
        onCancel={e=>{e.preventDefault();close();}} onKeyDown={event=>event.stopPropagation()}>
        <form onSubmit={save}>
            <header><h3 id="ef-fm-dialog-title">Formation details</h3>
                <button type="button" aria-label="Close formation details" onClick={close}><Icon name="close"/></button>
            </header>
            <div className="ef-fm-dialog-body">
                <div className="ef-fm-identity">
                    <SymbolMark type={unit.type}/>
                    <input aria-label="Formation name" value={values.name} onChange={edit("name")} maxLength={80} required pattern=".*\S.*"/>
                    <strong className="ef-c-flag" data-no-translate="">{flag}{owner}</strong>
                </div>
                {ground?<div className="ef-fm-condition">
                    {Object.entries(fields).map(([key,title])=>{
                        const people=key==="personnel";
                        return <label key={key} title={uiString(detailsHelp[key])}>{uiString(title)}
                            <span className="ef-fm-number">
                                <input aria-label={uiString(title)} type="number" step="1" min={people?1:0} max={people?1000000:100}
                                    placeholder={people?uiString("Automatic"):undefined} value={values[key]}
                                    required={!people||base[key]!==""} onChange={edit(key)}/>
                                {!people&&<span>%</span>}
                            </span>
                        </label>;
                    })}
                </div>:<small>Personnel and combat conditions are available for unposted ground formations with War Fronts enabled.</small>}
                {ground&&<small>Supply limits what this formation can draw. Poor local supply can reduce it further. Fatigue and entrenchment apply when joining a front.</small>}
                <label>Notes<input aria-label="Formation note" maxLength={200} value={values.note} onChange={edit("note")}/></label>
                <details>
                    <summary>Position and more actions</summary>
                    <small data-no-translate="">{unit.regionId} · {unit.id}</small>
                    <PositionMap unit={unit} rows={rows} focus={focus}/>
                    <div className="ef-c-line">
                        <button type="button" disabled={disabled||changed} onClick={copy}>Use as template</button>
                        <button type="button" disabled={disabled||changed||unit.strength===100} onClick={reinforce}>Reinforce to 100%</button>
                    </div>
                </details>
                <footer><button type="button" onClick={close}>Cancel</button>
                    <button className="ef-c-primary" type="submit" disabled={disabled}>Keep changes</button>
                </footer>
            </div>
        </form>
    </dialog>;
}

export default function WorldForceManager({context,host,ownership,owners,labels,allowedTypes,disabled,
    deploy,create,focus,typeNames,postures,statusNames}){
    const target=host.dataset.militaryOwner||"";
    const [filters,setFilters]=useState(()=>({query:"",ownership:"all",type:"",status:"",owner:target?labels.ownerKey({ownerCode:target}):""}));
    const [filtering,setFiltering]=useState(false),[index,setIndex]=useState(0);
    const [more,setMore]=useState(false),[creating,setCreating]=useState(false);
    const registry=projectForceRegistry(ownership,filters,labels,Infinity);
    const matches=[...registry.myRows,...registry.otherRows];
    const startAt=Math.min(index,Math.max(0,Math.floor((matches.length-1)/perPage)*perPage));
    const visible=matches.slice(startAt,startAt+perPage);
    const [page,show]=useState("roster"),[selected,select]=useState(null),[edit,setDraft]=useState(null);
    const [batch,setBatch]=useState(null),[amount,setAmount]=useState("100"),[decide,setDecision]=useState("");
    const [template,copy]=useState(null),[review,preview]=useState(null),[message,notify]=useState(""),[error,fail]=useState("");
    const [working,setWorking]=useState(false),[choices,loadOwners]=useState(null),[owner,setOwner]=useState("");
    const [flags,display]=useState({}),[rows,loadRows]=useState(null),[point,mark]=useState(null);
    const latch=useRef(false),top=useRef(null);
    const active=selected??(batch?null:capture(visible[0]));
    const unit=active?.unit,draft=edit??(unit&&formationDraft(unit));
    const dirty=!!(unit&&draft&&(formationDraftDirty(unit,draft)||decide==="cancel"));
    const pending=!!(dirty||review||working||creating||more||point||owner||batch?.length);
    useEffect(()=>{
        host.dispatchEvent(new CustomEvent("ef-military-dirty",{detail:pending}));
    },[host,pending]);
    useEffect(()=>()=>{host.dispatchEvent(new CustomEvent("ef-military-dirty",{detail:false}));},[host]);
    const stale=active&&!unitAdminTargetCurrent(active.target);
    const needMap=!!unit&&!rows;
    useEffect(()=>{
        let active=true;
        getNationFlags({force:true}).then(f=>{if(active)display(f??{});}).catch(()=>{});
        return()=>{active=false;};
    },[]);
    useEffect(()=>{
        if(!needMap)return;
        let active=true;
        const timer=setTimeout(async()=>{
            try{
                const [world,geo]=await Promise.all([readWorldState({force:true,strict:true}),readJson(JSON_URLS.regionsGeojson,{force:true,cache:false})]);
                if(active&&context===unitAdminContextKey())loadRows(adminFormationMap(geo,world));
            }catch{if(active)loadRows([]);}
        },180);
        return()=>{active=false;clearTimeout(timer);};
    },[context,needMap]);
    const flag=u=>{
        const code=getUnitOwnerCode(u)||u.ownerCode,name=labels.owner(u);
        return <ToolFlag name={name} image={resolvePolityFlag({polity:{polityKey:code,name},flags}).imageUrl}/>;
    };
    const reset=()=>{
        select(null);setDraft(null);setBatch(null);setDecision("");mark(null);setOwner("");loadOwners(null);copy(null);
        setCreating(false);setMore(false);
        preview(null);fail("");notify("");show("roster");
    };
    const scroll=()=>{top.current?.closest(".oh-cheats-forces-host")?.scrollTo(0,0);};
    const run=async work=>{
        if(latch.current||disabled||isSimulationBusy()||context!==unitAdminContextKey())return;
        latch.current=true;setWorking(true);fail("");notify("");
        try{await work();}catch(e){fail(e.message);}finally{latch.current=false;setWorking(false);scroll();}
    };
    const ask=()=>!(dirty||creating||point||owner||batch?.length)||window.confirm(uiString("Discard unsaved formation edits?"));
    const browse=(offset,filter={})=>{
        if(!batch&&!ask())return;
        if(!batch)reset();
        setIndex(offset);setFilters({...filters,...filter});
    };
    const setFilter=(key,value)=>browse(0,{[key]:value});
    const open=u=>{
        if(u===unit||!ask())return;
        reset();select(capture(u));setDraft(formationDraft(u));
    };
    const change=(key,value)=>{select(active);setDraft({...draft,[key]:value});fail("");notify("");};
    const chooseOrder=value=>{select(active);setDecision(value);fail("");};
    const prepare=(op,params={})=>run(async()=>{
        const entries=batch??[active];
        if(!entries.length||entries.some(e=>!e?.target||!unitAdminTargetCurrent(e.target)))throw Error("A selected formation changed. Reload the roster.");
        if(op==="edit")params.patch=prepareFormationRepair(unit,draft,getUnitTypes(),allowedTypes,UNIT_STATUSES,getUnitOwnerCode(unit),{cancelOrder:decide==="cancel"});
        const input={op,selected:entries.map(e=>e.unit),keepOrder:decide==="keep",cancelOrder:decide==="cancel",...params};
        if(!batch)select(active);
        const plan=await reviewFormationChange(context,input);
        if(context===unitAdminContextKey())preview(plan);
    });
    const commit=()=>run(async()=>{
        const approved=review;preview(null);
        const receipt=await applyFormationChange(approved);
        const refreshed=await reloadUnitAdminView();
        reset();notify(receipt.summary);
        if(!refreshed)fail("Saved. Reopen Force Manager to refresh the roster.");
    });
    const choosePoint=()=>{
        if(stale||disabled||dirty||isSimulationBusy()||getInteractionMode().kind!=="idle")return;
        setInteractionMode({kind:"admin-create",onPoint:p=>{
            if(context!==unitAdminContextKey()||!unitAdminTargetCurrent(active.target))return;
            select(active);mark(p);show("move");fail("");scroll();
        }});
    };
    const transfer=()=>run(async()=>{
        const loaded=await loadAdminFormationContext();
        if(context!==loaded.context.view||!unitAdminTargetCurrent(active.target))throw Error("The formation changed. Reload it.");
        const permitted=loaded.owners.filter(o=>o.owner!==getUnitOwnerCode(unit)&&(unit.unitType?o.custom.some(t=>t.id===unit.unitType):o.base.includes(unit.type)));
        if(!permitted.length)throw Error("No other country can field this formation.");
        select(active);loadOwners(permitted);setOwner("");show("transfer");
    });
    const start=(next,source=null)=>{
        if(!ask())return;
        reset();show(next);copy(source);scroll();
    };
    const toggle=u=>{
        const present=batch.some(b=>b.unit.id===u.id);
        const target=captureUnitAdminTarget(u);
        if(present)setBatch(batch.filter(b=>b.unit.id!==u.id));
        else if(target)setBatch([...batch,{unit:u,target}]);
    };
    const regionNames=useMemo(()=>new Map((rows??[]).map(r=>[r.id,r.name])),[rows]);
    const region=u=>regionNames.get(u.regionId)||u.regionId||coords(u);
    const strengths=matches.map(u=>personnelOfFormation(u));
    const mobilised=strengths.reduce((sum,n,i)=>sum+(n?Math.round(n*matches[i].strength/100):0),0);
    const namesVisible=!filters.owner;
    const types=unit?formationTypeChoices(unit,getUnitTypes(),allowedTypes,getUnitOwnerCode(unit),activeWars().battlefields):null;
    const standing=unit&&getUnitOrder(unit.id);
    const locked=disabled||working;
    const unavailable=unit&&(!active.target||unit.committedTo||unit.status==="pending");
    const block=locked||!!unavailable||!!stale;
    return <section className="ef-command ef-force-command" data-oh-force-manager="" ref={top}>
        {message&&<strong role="status">{message}</strong>}
        {error&&<p role="alert" className="ef-c-alert">{error}</p>}
        {working&&<small role="status">Checking formation records…</small>}
        {disabled&&<small>Formation changes are unavailable while the turn runs or the map is read-only.</small>}
        <fieldset disabled={working} className="ef-c-body">
            {review?<ChangeReview review={review} back={()=>{preview(null);fail("");}} apply={commit} rows={rows} focus={focus}/>:
            page==="deploy"||page==="create"?<>
                <div className="ef-c-line"><button type="button" onClick={()=>start("roster")}>Back to roster</button>
                    <h3>{page==="deploy"?"Request deployment":template?"Use as template":"Create formation"}</h3></div>
                {page==="deploy"?<><small>Deployment requests are for the country you play.</small>{deploy}</>:
                    create(template,target?getUnitOwnerCode({ownerCode:target})||target:filters.owner&&unit?getUnitOwnerCode(unit):"",setCreating)}
            </>:<>
                <div className="ef-fm-toolbar">
                    <div className="ef-fm-search">
                        <Icon name="search"/>
                        <input type="search" aria-label="Search formations" placeholder="Search formations" value={filters.query} onChange={e=>setFilter("query",e.target.value)}/>
                    </div>
                    <button type="button" aria-expanded={filtering} aria-controls="ef-fm-filters" onClick={()=>setFiltering(!filtering)}>
                        <Icon name="filters"/>Filters{(filters.status||filters.type||(!target&&filters.owner)||filters.ownership!=="all")?" •":""}
                    </button>
                    <button type="button" disabled={locked} onClick={()=>start("deploy")}>Request deployment</button>
                    <button type="button" disabled={locked} className="ef-c-primary" onClick={()=>start("create")}>
                        <Icon name="plus"/>Create formation
                    </button>
                </div>
                {filtering&&<div id="ef-fm-filters" className="ef-fm-filters">
                    {!target&&<>
                        <select aria-label="Formation ownership" value={filters.ownership} onChange={e=>setFilter("ownership",e.target.value)}>
                            <option value="all">All forces</option><option value="own">My forces</option><option value="other">Other forces</option>
                        </select>
                    <select aria-label="Formation owner" value={filters.owner} onChange={e=>setFilter("owner",e.target.value)}>
                        <option value="">All owners</option>{owners.map(o=><option key={o.key} value={o.key}>{o.label}</option>)}
                    </select>
                    </>}
                <select aria-label="Formation type filter" value={filters.type} onChange={e=>setFilter("type",e.target.value)}>
                    <option value="">All unit types</option>{UNIT_TYPES.map(t=><option key={t} value={t}>{uiString(typeNames[t])}</option>)}
                    {getUnitTypes().map(t=><option key={t.id} value={OWN_TYPE+t.id}>{t.name}</option>)}
                </select>
                <select aria-label="Formation status filter" value={filters.status} onChange={e=>setFilter("status",e.target.value)}>
                    <option value="">All statuses</option>{UNIT_STATUSES.map(t=><option key={t} value={t}>{uiString(statusNames[t])}</option>)}
                </select>
                </div>}
                <div className="ef-fm-columns">
                    <section className="ef-fm-index">
                        <header>
                            <h3>Formations <span>{matches.length}</span></h3>
                            {batch?<button type="button" onClick={reset}>Cancel selection</button>:
                                <button type="button" disabled={locked} onClick={()=>{if(ask()){reset();setBatch([]);setAmount("100");}}}>Select multiple</button>}
                        </header>
                        {visible.map((u,i)=><button type="button" key={u.id+":"+i} className="ef-fm-unit"
                            aria-pressed={batch?batch.some(b=>b.unit.id===u.id):unit===u}
                            disabled={!!batch&&(locked||!captureUnitAdminTarget(u)||!!u.committedTo||u.status==="pending")}
                            title={labels.kind(u)+" · "+labels.activity(u)}
                            onClick={()=>batch?toggle(u):open(u)}>
                            <SymbolMark type={u.type}/>
                            <span data-no-translate="">{u.name}<small>{namesVisible&&labels.owner(u)+" · "}{region(u)}</small></span>
                            <span>{u.strength}%<span className="ef-fm-bar"><span style={{width:u.strength+"%"}}/></span></span>
                        </button>)}
                        {!visible.length?<small>No formations match this view.</small>:
                            <footer>
                                <span>Showing {startAt+1}–{startAt+visible.length} of {matches.length}</span>
                                <button type="button" aria-label="Previous formations" disabled={!startAt} onClick={()=>browse(startAt-perPage)}><Icon name="back"/></button>
                                <button type="button" aria-label="Next formations" disabled={startAt+perPage>=matches.length} onClick={()=>browse(startAt+perPage)}><Icon name="next"/></button>
                            </footer>}
                    </section>
                    {batch?<div className="ef-c-box">
                            <strong>{batch.length} {uiString("selected")}</strong>
                            <Strength value={amount} set={setAmount}/>
                            <div className="ef-c-line">
                                <button type="button" disabled={locked||!batch.length||!amount.trim()} onClick={()=>prepare("strength",{strength:Number(amount)})}>Review strength</button>
                                <button type="button" disabled={locked||!batch.length} onClick={()=>prepare("reinforce")}>Reinforce to 100%</button>
                            </div>
                        <small>Select formations to adjust their strength together. Review each change before applying.</small>
                    </div>:!unit?<article className="ef-fm-empty">Choose a formation or create one for this country.</article>:
                        <article className="ef-fm-editor">
                            <header>
                                <SymbolMark type={unit.type}/>
                                <div data-no-translate=""><h3>{draft.name}</h3>
                                    <small>{labels.owner(unit)} · {region(unit)}{unitReadyOn(unit)?" · "+uiString("Ready on")+" "+unitReadyOn(unit):""}</small>
                                </div>
                                <button type="button" onClick={()=>focus(unit)}><Icon name="map"/>View on map</button>
                            </header>
                        {unavailable||stale?<><p role="alert">{warRoomManaged(unit)?"This formation is managed in the War Room.":unit.committedTo?"This formation is controlled by a battlefield.":unit.status==="pending"?"Resolve the pending deployment in your orders first.":"This formation changed or is read-only. Reopen it from the roster."}</p>
                            <p>{unit.composition} · {unit.note}</p><small>{coords(unit)} · {standing?.kind}</small>
                            <button type="button" disabled={locked} onClick={()=>run(async()=>{if(await reloadUnitAdminView())reset();else throw Error("Could not reload the roster.");})}>Reload roster</button></>:
                        <fieldset className="ef-c-body" disabled={locked}>
                            {page==="move"?<>
                                <PositionMap unit={unit} to={point} rows={rows} focus={focus}/>
                                <Order order={standing} value={decide} choose={chooseOrder}/>
                                <div className="ef-c-line"><button type="button" onClick={()=>{show("roster");mark(null);}}>Cancel move</button>
                                    <button type="button" onClick={choosePoint}>Pick again</button>
                                    <button type="button" className="ef-c-primary" onClick={()=>prepare("move",point)}>Review relocation</button></div>
                            </>:page==="transfer"?<>
                                <label>New owner<select aria-label="New formation owner" value={owner} onChange={e=>setOwner(e.target.value)}>
                                    <option value="">Select a country</option>{choices.map(o=><option key={o.owner}>{o.owner}</option>)}</select></label>
                                <small>Transfer keeps the formation at its current position and ends its standing orders.</small>
                                <div className="ef-c-line"><button type="button" onClick={()=>{show("roster");setOwner("");}}>Cancel transfer</button>
                                    <button type="button" disabled={!owner} onClick={()=>prepare("transfer",{owner})}>Review transfer</button></div>
                            </>:<>
                                <div className="ef-fm-strength">
                                    <strong>Strength</strong>
                                    <div className="ef-fm-slider">
                                        <span className="ef-fm-bar"><span style={{width:Math.min(100,Math.max(0,Number(draft.strength)||0))+"%"}}/></span>
                                        <input aria-label="Strength slider" type="range" min="0" max="100" value={draft.strength||0} onChange={e=>change("strength",e.target.value)}/>
                                    </div>
                                    <span className="ef-fm-number">
                                        <input aria-label="Formation strength" type="number" min="0" max="100" step="1" value={draft.strength} onChange={e=>change("strength",e.target.value)}/>
                                        <span>%</span>
                                    </span>
                                </div>
                                <div className="ef-fm-fields">
                                    <label>Unit type<select aria-label="Unit type" value={draft.type} onChange={e=>change("type",e.target.value)}>
                                        {types.base.map(t=><option key={t} value={t}>{uiString(typeNames[t])}</option>)}
                                        {types.custom.map(t=><option key={t.id} value={OWN_TYPE+t.id}>{t.name}</option>)}</select></label>
                                    <label>Status<select aria-label="Status" value={draft.status} onChange={e=>change("status",e.target.value)}>
                                        {UNIT_STATUSES.filter(t=>t!=="pending").map(t=><option key={t} value={t}>{uiString(statusNames[t])}</option>)}</select></label>
                                    <label>Posture<select aria-label="Posture" value={draft.posture} onChange={e=>change("posture",e.target.value)}>
                                        <option value="">Unspecified</option>{UNIT_POSTURES.map(t=><option key={t} value={t}>{uiString(postures[t]||short(t))}</option>)}</select></label>
                                    <label>Order after edit<select aria-label="Order after this edit" value={decide} disabled={!standing} onChange={e=>chooseOrder(e.target.value)}>
                                        {standing?<><option value="">Keep if compatible</option><option value="keep">Keep current order</option><option value="cancel">Cancel order</option></>:
                                            <option value="">No standing order</option>}
                                    </select></label>
                                </div>
                                {standing&&<small>{uiString("Standing order")} · {standing.kind} · {standing.targetLabel} {standing.toLng}, {standing.toLat} {standing.note}</small>}
                                <label>Composition<input aria-label="Composition" maxLength={200} value={draft.composition} onChange={e=>change("composition",e.target.value)}/></label>
                                <div className="ef-fm-actions">
                                    <button type="button" disabled={dirty} onClick={choosePoint}><Icon name="locate"/>Relocate</button>
                                    <button type="button" disabled={dirty} onClick={transfer}>Transfer ownership</button>
                                    <button type="button" disabled={dirty} className="ef-c-danger" onClick={()=>prepare("disband")}>Disband</button>
                                    <button type="button" onClick={()=>{select(active);setMore(true);}}><Icon name="more"/>More</button>
                                </div>
                                {more&&<DetailsDialog unit={unit} draft={draft} owner={labels.owner(unit)} flag={flag(unit)}
                                    close={()=>setMore(false)} keep={next=>{select(active);setDraft(next);setMore(false);fail("");}}
                                    rows={rows} focus={u=>{setMore(false);focus(u);}} dirty={dirty} disabled={block}
                                    copy={()=>start("create",{...unit,ownerCode:getUnitOwnerCode(unit)})}
                                    reinforce={()=>{setMore(false);prepare("reinforce");}}/>}
                            </>}
                            </fieldset>}
                        </article>}
                </div>
                <footer className="ef-fm-footer">
                    <Icon name="info"/>
                    <span>{matches.length} {uiString(matches.length===1?"formation":"formations")}
                        {strengths.some(Boolean)&&<> · {mobilised.toLocaleString()} {uiString(strengths.every(Boolean)?"mobilised troops":"known mobilised troops")}</>}
                    </span>
                    {dirty&&<button type="button" onClick={()=>{if(ask()){setDraft(formationDraft(unit));setDecision("");fail("");}}}>Discard</button>}
                    {!batch&&<button type="button" className={dirty?"ef-c-primary":""} disabled={block||!dirty} onClick={()=>prepare("edit")}>Review changes</button>}
                </footer>
            </>}
        </fieldset>
    </section>;
}
