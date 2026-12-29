/*! erafield | Force Manager. AGPL-3.0-or-later. */
import React,{useEffect,useRef,useState} from "react";
import {getNationFlags,JSON_URLS,readJson} from "../../runtime/assets.js";
import {readWorldState,UNIT_STATUSES,UNIT_POSTURES,UNIT_TYPES} from "../../runtime/gameState.js";
import {resolvePolityFlag} from "../../runtime/polityFlags.js";
import {activeWars} from "../../runtime/gameFeatures.js";
import {adminFormationMap} from "../../runtime/adminFormation.js";
import {loadAdminFormationContext,reviewFormationChange,applyFormationChange} from "../../runtime/adminFormationService.js";
import {captureUnitAdminTarget,unitAdminTargetCurrent,unitAdminContextKey,getUnitTypes,getUnitOwnerCode,
    getUnitOrder,unitReadyOn,warRoomManaged,setInteractionMode,getInteractionMode,reloadUnitAdminView} from "../Map/unitsController.js";
import {isSimulationBusy} from "../AI/simulationStatus.js";
import {formationDraft,formationDraftDirty,formationTypeChoices,prepareFormationRepair,OWN_TYPE} from "./forceRegistry.js";
import {ToolFlag} from "./TerritoryTools.jsx";
import {uiString} from "../../runtime/translator.js";
import "./worldToolsCommand.css";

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

export default function WorldForceManager({context,registry,owners,labels,filters,setFilter,allowedTypes,disabled,
    deploy,create,focus,typeNames,postures,statusNames}){
    const [page,show]=useState("roster"),[selected,select]=useState(null),[draft,setDraft]=useState(null);
    const [batch,setBatch]=useState(null),[amount,setAmount]=useState("100"),[decide,setDecision]=useState("");
    const [template,copy]=useState(null),[review,preview]=useState(null),[message,notify]=useState(""),[error,fail]=useState("");
    const [working,setWorking]=useState(false),[choices,loadOwners]=useState(null),[owner,setOwner]=useState("");
    const [flags,display]=useState({}),[rows,loadRows]=useState(null),[point,mark]=useState(null);
    const latch=useRef(false),top=useRef(null);
    const unit=selected?.unit,dirty=unit&&draft&&formationDraftDirty(unit,draft);
    const stale=selected&&!unitAdminTargetCurrent(selected.target);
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
        preview(null);fail("");notify("");show("roster");
    };
    const scroll=()=>{top.current?.closest(".oh-cheats-forces-host")?.scrollTo(0,0);};
    const run=async work=>{
        if(latch.current||disabled||isSimulationBusy()||context!==unitAdminContextKey())return;
        latch.current=true;setWorking(true);fail("");notify("");
        try{await work();}catch(e){fail(e.message);}finally{latch.current=false;setWorking(false);scroll();}
    };
    const ask=()=>!dirty||window.confirm(uiString("Discard unsaved formation edits?"));
    const open=u=>{
        if(!ask())return;
        reset();select({unit:u,target:captureUnitAdminTarget(u)});setDraft(formationDraft(u));scroll();
    };
    const change=(key,value)=>{setDraft(old=>({...old,[key]:value}));fail("");notify("");};
    const prepare=(op,params={})=>run(async()=>{
        const entries=batch??[selected];
        if(!entries.length||entries.some(e=>!e?.target||!unitAdminTargetCurrent(e.target)))throw Error("A selected formation changed. Reload the roster.");
        if(op==="edit")params.patch=prepareFormationRepair(unit,draft,getUnitTypes(),allowedTypes,UNIT_STATUSES,getUnitOwnerCode(unit));
        const input={op,selected:entries.map(e=>e.unit),keepOrder:decide==="keep",cancelOrder:decide==="cancel",...params};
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
            if(context!==unitAdminContextKey()||!unitAdminTargetCurrent(selected.target))return;
            mark(p);show("move");fail("");scroll();
        }});
    };
    const transfer=()=>run(async()=>{
        const loaded=await loadAdminFormationContext();
        if(context!==loaded.context.view||!unitAdminTargetCurrent(selected.target))throw Error("The formation changed. Reload it.");
        const permitted=loaded.owners.filter(o=>o.owner!==getUnitOwnerCode(unit)&&(unit.unitType?o.custom.some(t=>t.id===unit.unitType):o.base.includes(unit.type)));
        if(!permitted.length)throw Error("No other country can field this formation.");
        loadOwners(permitted);setOwner("");show("transfer");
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
    const groups=new Map();
    for(const u of [...registry.myRows,...registry.otherRows]){
        const key=labels.ownerKey(u);
        if(!groups.has(key))groups.set(key,[]);
        groups.get(key).push(u);
    }
    const types=unit?formationTypeChoices(unit,getUnitTypes(),allowedTypes,getUnitOwnerCode(unit),activeWars().battlefields):null;
    const standing=unit&&getUnitOrder(unit.id);
    const locked=disabled||working;
    const unavailable=unit&&(!selected.target||unit.committedTo||unit.status==="pending");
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
                {page==="deploy"?deploy:create(template)}
            </>:<>
                <div className="ef-c-line ef-c-actions">
                    <button type="button" disabled={locked} onClick={()=>start("deploy")}>Request deployment</button>
                    <button type="button" disabled={locked} className="ef-c-primary" onClick={()=>start("create")}>Create formation</button>
                </div>
                <div className="ef-c-columns" data-detail={!!unit}>
                    <section className="ef-c-index">
                        <div className="ef-c-line">
                            <input type="search" aria-label="Search formations" placeholder="Search formations or owners" value={filters.query} onChange={e=>setFilter("query",e.target.value)}/>
                            {batch?<button type="button" onClick={reset}>Cancel selection</button>:
                                <button type="button" disabled={locked} onClick={()=>{if(ask()){reset();setBatch([]);setAmount("100");}}}>Select multiple</button>}
                        </div>
                        <div className="ef-c-tabs">{[["all","All forces"],["own","My forces"],["other","Other forces"]].map(([value,label])=>
                            <button type="button" key={value} aria-pressed={filters.ownership===value} onClick={()=>setFilter("ownership",value)}>{uiString(label)}</button>)}</div>
                        <details><summary>Filters</summary><div className="ef-c-fields">
                            <select aria-label="Formation owner" value={filters.owner} onChange={e=>setFilter("owner",e.target.value)}>
                                <option value="">All owners</option>{owners.map(o=><option key={o.key} value={o.key}>{o.label}</option>)}
                            </select>
                            <select aria-label="Formation type filter" value={filters.type} onChange={e=>setFilter("type",e.target.value)}>
                                <option value="">All unit types</option>{UNIT_TYPES.map(t=><option key={t} value={t}>{uiString(typeNames[t])}</option>)}
                                {getUnitTypes().map(t=><option key={t.id} value={OWN_TYPE+t.id}>{t.name}</option>)}
                            </select>
                            <select aria-label="Formation status filter" value={filters.status} onChange={e=>setFilter("status",e.target.value)}>
                                <option value="">All statuses</option>{UNIT_STATUSES.map(t=><option key={t} value={t}>{uiString(statusNames[t])}</option>)}
                            </select>
                        </div></details>
                        <small>{registry.myRows.length+registry.otherRows.length} / {registry.myCount+registry.otherCount} {uiString("matching formations")}</small>
                        {batch&&<div className="ef-c-box">
                            <strong>{batch.length} {uiString("selected")}</strong>
                            <Strength value={amount} set={setAmount}/>
                            <div className="ef-c-line">
                                <button type="button" disabled={locked||!batch.length||!amount.trim()} onClick={()=>prepare("strength",{strength:Number(amount)})}>Review strength</button>
                                <button type="button" disabled={locked||!batch.length} onClick={()=>prepare("reinforce")}>Reinforce to 100%</button>
                            </div>
                        </div>}
                        <div className="ef-c-roster">
                            {[...groups].map(([key,list])=><section key={key}>
                                <strong className="ef-c-flag">{flag(list[0])}{labels.owner(list[0])}</strong>
                                {list.map((u,i)=><button type="button" key={u.id+":"+i} className="ef-c-unit"
                                    aria-pressed={batch?batch.some(b=>b.unit.id===u.id):unit?.id===u.id}
                                    disabled={!!batch&&(locked||!captureUnitAdminTarget(u)||!!u.committedTo||u.status==="pending")}
                                    onClick={()=>batch?toggle(u):open(u)}>
                                    <SymbolMark type={u.type}/><span><strong data-no-translate="">{u.name}</strong>
                                    <small>{labels.kind(u)} · {labels.activity(u)}{u.status==="pending"?" · "+uiString("Pending"):""}</small></span>
                                    <span>{u.strength}%<progress max="100" value={u.strength}/></span>
                                </button>)}
                            </section>)}
                            {!groups.size&&<small>No formations match this view.</small>}
                        </div>
                    </section>
                    {!unit?<article className="ef-c-empty">{batch?"Select formations to adjust their strength together. Review each change before applying.":"Choose a formation to inspect its location, orders and strength."}</article>:
                    <article className="ef-c-editor">
                        <div className="ef-c-line"><button type="button" onClick={()=>start("roster")}>Back to roster</button>
                            <button type="button" disabled={locked||!!unavailable||stale} onClick={()=>start("create",{...unit,ownerCode:getUnitOwnerCode(unit)})}>Use as template</button></div>
                        <div className="ef-c-flag">{flag(unit)}<div><h3 data-no-translate="">{unit.name}</h3><small>{labels.owner(unit)} · {labels.kind(unit)}</small></div></div>
                        {!!unit.frontService?.personnel&&<small>Personnel at full strength · {unit.frontService.personnel.toLocaleString()}</small>}
                        {unitReadyOn(unit)&&<small>Ready on {unitReadyOn(unit)}</small>}
                        {unavailable||stale?<><p role="alert">{warRoomManaged(unit)?"This formation is managed in the War Room.":unit.committedTo?"This formation is controlled by a battlefield.":unit.status==="pending"?"Resolve the pending deployment in your orders first.":"This formation changed or is read-only. Reopen it from the roster."}</p>
                            <p>{unit.composition} · {unit.note}</p><small>{coords(unit)} · {standing?.kind}</small>
                            <button type="button" onClick={()=>focus(unit)}>View on map</button>
                            <button type="button" disabled={locked} onClick={()=>run(async()=>{if(await reloadUnitAdminView())reset();else throw Error("Could not reload the roster.");})}>Reload roster</button></>:
                        <fieldset className="ef-c-body" disabled={locked}>
                            {page==="move"?<>
                                <PositionMap unit={unit} to={point} rows={rows} focus={focus}/>
                                <Order order={standing} value={decide} choose={setDecision}/>
                                <div className="ef-c-line"><button type="button" onClick={()=>show("roster")}>Cancel move</button>
                                    <button type="button" onClick={choosePoint}>Pick again</button>
                                    <button type="button" className="ef-c-primary" onClick={()=>prepare("move",point)}>Review relocation</button></div>
                            </>:page==="transfer"?<>
                                <label>New owner<select aria-label="New formation owner" value={owner} onChange={e=>setOwner(e.target.value)}>
                                    <option value="">Select a country</option>{choices.map(o=><option key={o.owner}>{o.owner}</option>)}</select></label>
                                <small>Transfer keeps the formation at its current position and ends its standing orders.</small>
                                <div className="ef-c-line"><button type="button" onClick={()=>show("roster")}>Cancel transfer</button>
                                    <button type="button" disabled={!owner} onClick={()=>prepare("transfer",{owner})}>Review transfer</button></div>
                            </>:<>
                                <Strength value={draft.strength} set={v=>change("strength",v)}/>
                                <div className="ef-c-fields">
                                    <label>Name<input aria-label="Formation name" maxLength={80} value={draft.name} onChange={e=>change("name",e.target.value)}/></label>
                                    <label>Unit type<select aria-label="Unit type" value={draft.type} onChange={e=>change("type",e.target.value)}>
                                        {types.base.map(t=><option key={t} value={t}>{uiString(typeNames[t])}</option>)}
                                        {types.custom.map(t=><option key={t.id} value={OWN_TYPE+t.id}>{t.name}</option>)}</select></label>
                                    <label>Status<select aria-label="Status" value={draft.status} onChange={e=>change("status",e.target.value)}>
                                        {UNIT_STATUSES.filter(t=>t!=="pending").map(t=><option key={t} value={t}>{uiString(statusNames[t])}</option>)}</select></label>
                                    <label>Posture<select aria-label="Posture" value={draft.posture} onChange={e=>change("posture",e.target.value)}>
                                        <option value="">Unspecified</option>{UNIT_POSTURES.map(t=><option key={t} value={t}>{uiString(postures[t]||short(t))}</option>)}</select></label>
                                </div>
                                <label>Composition<input aria-label="Composition" maxLength={200} value={draft.composition} onChange={e=>change("composition",e.target.value)}/></label>
                                <label>Note<textarea aria-label="Formation note" rows={2} maxLength={200} value={draft.note} onChange={e=>change("note",e.target.value)}/></label>
                                <Order order={standing} value={decide} choose={setDecision}/>
                                <div className="ef-c-line"><button type="button" disabled={!dirty} className="ef-c-primary" onClick={()=>prepare("edit")}>Review changes</button>
                                    <button type="button" disabled={dirty} onClick={choosePoint}>Relocate</button></div>
                                <details><summary>More actions</summary>
                                    <div className="ef-c-line">
                                        <button type="button" disabled={dirty||unit.strength===100} onClick={()=>prepare("reinforce")}>Reinforce to 100%</button>
                                        <button type="button" disabled={dirty} onClick={transfer}>Transfer ownership</button>
                                        <button type="button" disabled={dirty} className="ef-c-danger" onClick={()=>prepare("disband")}>Disband formation</button>
                                    </div>
                                </details>
                                <PositionMap unit={unit} rows={rows} focus={focus}/>
                                <small data-no-translate="">{unit.regionId} · {unit.id}</small>
                            </>}
                        </fieldset>}
                    </article>}
                </div>
            </>}
        </fieldset>
    </section>;
}
