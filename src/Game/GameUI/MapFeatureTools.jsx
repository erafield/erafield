/*! erafield | Map Feature Editor and creation. AGPL-3.0-or-later. */
import React,{useEffect,useMemo,useRef,useState} from "react";
import {MARKER_STATUSES,readEventsState,readWorldState} from "../../runtime/gameState.js";
import {JSON_URLS,readJson} from "../../runtime/assets.js";
import {adminFormationMap,adminFormationPosition} from "../../runtime/adminFormation.js";
import {markerFamilyOf} from "../../runtime/markerFamily.js";
import {uiString} from "../../runtime/translator.js";
import {GM_MAP_FEATURE_KINDS as kinds,GM_MAP_FEATURE_FAMILIES as families} from "./mapFeatureKinds.js";
import {getMarkerPresentation} from "../Map/vnext/presentationPolicy.js";
import {mapAdminCoordinates,cityProminenceTier} from "./worldwrightMapAdmin.js";
import {cityName,positionOf,mapMatch,pageOf,featureFields,markerDraftOps,bulkMarkerOps,planCityChange} from "./mapFeatureDraft.js";
import {useTurnRunning} from "./useTurnRunning.js";
import "./worldToolsCommand.css";
import "./mapFeatureTools.css";

const tiers=["","Town","City","Major city","Capital"];
const labels={name:"Name",kind:"Type",family:"Map symbol",status:"Status",ownerCode:"Country",lng:"Longitude",lat:"Latitude",note:"Notes",foundedAt:"Founded",tier:"Prominence",population:"Population"};
const statusName=v=>v.charAt(0).toUpperCase()+v.slice(1).replaceAll("_"," ");
const statusOptions=MARKER_STATUSES.map(v=><option key={v} value={v}>{uiString(statusName(v))}</option>);
const tierOptions=tiers.slice(1).map((t,i)=><option key={i} value={i+1}>{uiString(t)}</option>);
const kindLabel=v=>kinds.find(k=>k.id===v)?.label||v;
const sections=[["Settlements and places","city","landmark","embassy"],["Military and transport","military hq","military base","fortress","airfield","port"],
    ["Industry and resources","mine","oil field","industrial plant","power plant","research facility"],["Other","temporary marker","other"]];
const kindOptions=sections.map(([title,...ids])=><optgroup label={uiString(title)} key={title}>{kinds.filter(k=>ids.includes(k.id)).map(k=>
    <option key={k.id} value={k.id}>{k.icon} {uiString(k.label)}</option>)}</optgroup>);
const display=(key,v)=>key==="tier"?tiers[v]:key==="status"&&v?statusName(v):key==="family"?families.find(f=>f.id===v)?.label||v:v;
const emptyFilters={q:"",owner:"",kind:"",status:"",tier:"",area:false};
function validPoint(f,city){
    try{return mapAdminCoordinates(f?.lng,f?.lat,{allowOrigin:city});}catch{return null;}
}
const MapPreview=React.memo(function MapPreview({rows,point,prior,glyph,focus}){
    if(!point)return <div className="ef-map-preview"><span>{glyph} Pick a position on the map or enter coordinates below.</span></div>;
    const {lng,lat}=point,delta=v=>((v-lng+540)%360)-180;
    const dx=prior?delta(prior.lng):0,dy=prior?prior.lat-lat:0,k=Math.max(.15,Math.cos(lat*Math.PI/180));
    const scale=Math.min(155,318/Math.max(.01,Math.abs(dx)*k),78/Math.max(.01,Math.abs(dy)));
    const x=v=>200+(delta(v)-dx/2)*scale*k,y=v=>65-(v-lat-dy/2)*scale;
    const changed=dx!==0||dy!==0;
    return <div className="ef-map-preview">
        <svg viewBox="0 0 400 130" role="img" aria-label="Placement preview">
            {rows?.map(row=>{
                const [w,s,e,n]=row.bbox;
                if(row.water||y(n)>130||y(s)<0||Math.min(x(w),x(e))>400||Math.max(x(w),x(e))<0)return null;
                const rings=row.geometry.type==="Polygon"?row.geometry.coordinates:row.geometry.coordinates.flat();
                const d=rings.map(r=>{let last="";return r.map(([a,b])=>{
                    const p=Math.round(x(a))+","+Math.round(y(b));if(p===last)return "";
                    const cmd=last?"L":"M";last=p;return cmd+p;
                }).join("")+"Z";}).join("");
                return <path key={row.id} d={d} fillRule="evenodd" fill="#43594f" stroke="#89998e" strokeWidth=".7"/>;
            })}
            {changed&&<g stroke="#ffda92"><circle cx={x(prior.lng)} cy={y(prior.lat)} r="6" fill="#293849"/>
                <path d={"M"+x(prior.lng)+" "+y(prior.lat)+"L"+x(lng)+" "+y(lat)} strokeDasharray="4 3"/></g>}
            <g transform={"translate("+x(lng)+","+y(lat)+")"}><circle r="21" fill="none" stroke="#f7cf82"/>
                <circle r="15" stroke="#f7cf82" fill="#132433"/><text y="6" textAnchor="middle" fill="#ffd88b" fontSize="18">{glyph}</text></g>
        </svg>
        <span>{lat.toFixed(4)}° / {lng.toFixed(4)}°</span><button type="button" onClick={()=>focus(point)}>View map</button>
        {!rows?.length&&<small>{rows?"Regional outlines unavailable.":"Loading outlines…"}</small>}
    </div>;
});
function Related({item,location,polities,context,assertContext}){
    const [events,set]=useState(null);
    const ids=item?.sourceEventIds??[];
    const country=item?.ownerCode||location?.controller;
    return <details onToggle={async e=>{
        if(!e.currentTarget.open||events||!ids.length)return;
        try{
            await assertContext(context);const all=await readEventsState({force:true,strict:true});await assertContext(context);
            set(all.filter(event=>ids.includes(event.id)).map(event=>[event.id,event.date,event.title]));
        }catch{set([["","",uiString("Could not read the timeline.")]]);}
    }}><summary>Related records</summary>
        <p>{uiString("Country")} · {polities.find(p=>p.code===country)?.name||country||"—"}</p>
        <p>{uiString("Region")} · {location?.regionName||"—"} {location?.regionId} {location?.controller}</p>
        {ids.length&&!events?<small>Reading linked events…</small>:events?.length?events.map(([id,date,title])=><p key={id} data-no-translate="">{date} {title}</p>):<small>No linked events.</small>}
    </details>;
}
function CityZoom({tier,name}){
    // Scenario shape and label thresholds in Cities.jsx, before collision handling.
    return <div className="ef-zoom">{[4,5,6,7,8].map(z=><span key={z}><small>{uiString("Zoom")} {z}</small>
        <b>{z>=[0,7,5.8,4.7,2.65][tier]?(Number(tier)===4?"★":"●"):"—"}</b>
        {z>=[0,8,6.5,5,3][tier]&&<small data-no-translate="">{name}</small>}</span>)}</div>;
}

export default function MapFeatureTools({add,data,polities,busy,statusLine,runBusy,setStatus,beginClickMode,endClickMode,
    saveScenarioCities,applyAdminMarkerOps,restoreCities,assertContext,dirtyRef,mapRef}){
    const date=data.context.writeOptions.expectedActor.gameDate;
    const blank=()=>({name:"",type:"landmark",customKind:"",family:"landmark",ownerCode:"",status:"active",note:"",foundedAt:date,lng:"",lat:"",tier:"2",population:""});
    const [mode,show]=useState(add?"create":"list"),[cityTab,tab]=useState(!data.markers.length&&data.customCities);
    const [original,select]=useState(null),[draft,set]=useState(blank),[baseline,base]=useState(blank);
    const [filters,filter]=useState(emptyFilters),[page,go]=useState(0);
    const [batch,multi]=useState(null),[owner,assign]=useState(null),[condition,mark]=useState("");
    const [review,preview]=useState(null),[rows,loadRows]=useState(null),[error,fail]=useState("");
    const top=useRef(null),running=useTurnRunning(),locked=busy||running;
    const creating=mode==="create",editing=creating||mode==="edit";
    const city=creating?draft.type==="city"&&data.customCities:cityTab;
    const dirty=editing&&JSON.stringify(draft)!==JSON.stringify(baseline);
    useEffect(()=>{dirtyRef.current=dirty||!!batch?.length;return ()=>{dirtyRef.current=false;};},[dirty,batch,dirtyRef]);
    const map=mapRef?.current?.getMap?.()??mapRef?.current;
    useEffect(()=>{
        if(!filters.area||!map)return;
        const update=()=>filter(current=>({...current}));
        map.on("moveend",update);return ()=>map.off("moveend",update);
    },[filters.area,map]);
    const needRows=editing&&!rows;
    useEffect(()=>{
        if(!needRows)return;
        let active=true;
        const timer=setTimeout(async()=>{
            try{
                const [world,geo]=await Promise.all([readWorldState({force:true,strict:true}),readJson(JSON_URLS.regionsGeojson,{force:true,cache:false})]);
                await assertContext(data.context);
                if(active)loadRows(adminFormationMap(geo,world));
            }catch{if(active)loadRows([]);}
        },100);
        return ()=>{active=false;clearTimeout(timer);};
    },[needRows,data.context,assertContext]);
    const point=useMemo(()=>validPoint({lng:draft.lng,lat:draft.lat},city),[draft.lng,draft.lat,city]);
    const prior=useMemo(()=>original?validPoint(baseline,city):null,[original,baseline,city]);
    const location=useMemo(()=>{try{return point&&rows?.length?adminFormationPosition(rows,point.lng,point.lat):null;}catch{return null;}},[rows,point]);
    const glyph=city?(Number(draft.tier)===4?"★":"●"):getMarkerPresentation({family:draft.family,kind:draft.type}).glyph;
    const clear=()=>{preview(null);fail("");setStatus("");top.current?.scrollTo(0,0);};
    const discard=()=>!dirty||window.confirm(uiString("Discard unsaved feature changes?"));
    const reset=(cities=cityTab)=>{
        clear();show("list");select(null);tab(cities);multi(null);assign(null);mark("");
        if(cityTab!==cities){filter(emptyFilters);go(0);}
    };
    const open=(item,cities)=>{
        if(!discard())return;
        const fields=featureFields(item,cities,data.cityWorld,date);
        reset(cities);set(fields);base(fields);select(item);show("edit");
    };
    const create=(duplicate=false)=>{
        if(!discard())return;
        const fields=duplicate?{...blank(),...baseline,name:"",lng:"",lat:"",loadedPopulation:undefined}:blank();
        reset();base(blank());set(fields);show("create");
    };
    const change=patch=>{set(d=>({...d,...patch}));fail("");};
    const pick=selecting=>{
        let done=false;
        beginClickMode(selecting?"Click a feature symbol or a city.":"Click the proposed position.",async props=>{
            if(done)return;done=true;
            try{
                if(props.error)throw props.error;
                await assertContext(data.context);
                if(selecting){const hit=mapMatch(data,props.feature);open(hit.item,hit.city);}
                else change(mapAdminCoordinates(props.lngLat?.lng,props.lngLat?.lat,{allowOrigin:city}));
            }catch(e){fail(e.message);}finally{endClickMode();}
        },true);
    };
    const focus=React.useCallback(p=>{
        if(!map?.flyTo){fail("Map unavailable.");return;}
        map.flyTo({center:[p.lng,p.lat],zoom:Math.max(8,map.getZoom())});
        beginClickMode("Inspect the position. Press Done to return.",()=>{},true);
    },[map,beginClickMode]);
    const view=useMemo(()=>{
        const q=filters.q.trim().toLocaleLowerCase();
        const canvas=filters.area&&map?.getCanvas();
        return (cityTab?data.cities:data.markers).filter(item=>{
            if(cityTab?filters.tier&&Number(filters.tier)!==cityProminenceTier(item):
                (filters.owner&&filters.owner!==item.ownerCode)||(filters.kind&&filters.kind!==item.kind)||(filters.status&&filters.status!==item.status))return false;
            if(q&&!(cityTab?[cityName(item),item.id,item.properties?.id]:[item.name,item.kind,item.ownerCode,item.id,...(item.aliases??[])]).some(v=>String(v??"").toLocaleLowerCase().includes(q)))return false;
            if(canvas){
                const p=cityTab?positionOf(item):item;
                if(!validPoint(p,true))return false;
                const lng=p.lng+360*Math.round((map.getCenter().lng-p.lng)/360);
                const {x,y}=map.project([lng,p.lat]);
                return x>=0&&y>=0&&x<=canvas.clientWidth&&y<=canvas.clientHeight;
            }
            return true;
        });
    },[data,cityTab,filters,map]);
    const slice=pageOf(view,page);
    const refine=patch=>{filter({...filters,...patch});go(0);};
    const owners=polities.map(p=><option key={p.code} value={p.code}>{p.name}</option>);
    const cityPlan=p=>planCityChange({...p,data},data.collection,data.cityWorld,{gameDate:date});
    const prepare=(action,clearCity=false)=>{
        try{
            const p={action,original,fields:draft,city};
            if(action==="clear"||action==="restore"){
                p.city=action==="restore"||clearCity;
                p.count=p.city?data.cities.length:data.markers.length;
                if(action==="clear"&&!p.city)p.ops=data.markers.map(m=>({op:"remove",markerId:m.id,name:m.name}));
            }else if(action==="bulk")p.ops=bulkMarkerOps(data.markers,batch,condition,owner);
            else if(city)cityPlan(p);
            else if(action==="delete")p.ops=[{op:"remove",markerId:original.id,name:original.name}];
            else p.ops=markerDraftOps(data,original,draft);
            clear();preview(p);
        }catch(e){fail(e.message);top.current?.scrollTo(0,0);}
    };
    const apply=()=>runBusy(async()=>{
        const plan=review;
        preview(null);
        if(plan.action==="restore")await restoreCities();
        else if(plan.city)await saveScenarioCities((collection,world,game)=>planCityChange({...plan,data},collection,world,game));
        else await applyAdminMarkerOps(plan.ops,plan.action==="clear");
        reset(plan.city&&plan.action!=="restore");
        filter(emptyFilters);go(0);
        return plan.action==="restore"?"Default cities enabled. Scenario records retained.":"Map changes saved.";
    });
    const button=(label,fn,style="",disabled=false)=><button type="button" className={style} onClick={fn} disabled={disabled}>{uiString(label)}</button>;
    const back=()=>{if(discard())reset();};
    const pair=(k,from,to)=><div className="ef-map-diff" key={k}><span>{uiString(labels[k])}</span><b data-no-translate="">{display(k,from)||"—"} → {display(k,to)||"—"}</b></div>;
    const coords=<div className="ef-map-fields">{["lng","lat"].map(k=><label key={k}>{uiString(labels[k])}<input type="number" step="any" aria-label={labels[k]} value={draft[k]??""} onChange={e=>change({[k]:e.target.value})}/></label>)}</div>;
    const mapPreview=<MapPreview {...{rows,point,prior,glyph,focus}}/>;
    const list=<section className="ef-map-index">
        <div className="ef-c-line">
            <button type="button" disabled={!!batch} aria-pressed={!cityTab} onClick={()=>{if(discard())reset(false);}}>World features ({data.markers.length})</button>
            <button type="button" disabled={!!batch} aria-pressed={cityTab} onClick={()=>{if(discard())reset(true);}}>Cities ({data.customCities?data.cities.length:uiString("Default")})</button>
        </div>
        {cityTab&&!data.customCities?<p>Default cities are read-only. Adding a city places a world feature and keeps the default layer.</p>:<>
        <input type="search" aria-label="Find map records" placeholder="Search by name or ID" value={filters.q} onChange={e=>refine({q:e.target.value})}/>
        <details><summary>Filters</summary><div className="ef-map-fields">
            {cityTab?<select aria-label="Filter prominence" value={filters.tier} onChange={e=>refine({tier:e.target.value})}><option value="">All prominence levels</option>{tierOptions}</select>:<>
                <select aria-label="Filter country" value={filters.owner} onChange={e=>refine({owner:e.target.value})}><option value="">All countries</option>{owners}</select>
                <select aria-label="Filter type" value={filters.kind} onChange={e=>refine({kind:e.target.value})}><option value="">All types</option>
                    {[...new Set(data.markers.map(m=>m.kind))].sort().map(k=><option key={k} value={k}>{kindLabel(k)}</option>)}</select>
                <select aria-label="Filter status" value={filters.status} onChange={e=>refine({status:e.target.value})}><option value="">All statuses</option>{statusOptions}</select>
            </>}
            <button type="button" aria-pressed={filters.area} disabled={!map} onClick={()=>refine({area:!filters.area})}>Visible map area</button>
            {button("Reset filters",()=>refine(emptyFilters))}
        </div></details>
        {!batch&&<div className="ef-c-line">{button("Pick on map",()=>pick(true))}
            {!cityTab&&button("Select multiple",()=>{if(discard()){reset();multi([]);}})}</div>}
        {batch&&<div className="ef-c-box">
            <div className="ef-c-line"><strong>{batch.length} {uiString("selected")}</strong>
                {button("Select all matches",()=>multi([...new Set([...batch,...view])]))}{button("Cancel selection",()=>reset())}</div>
            <select aria-label="Bulk status" value={condition} onChange={e=>mark(e.target.value)}><option value="">Keep status</option>{statusOptions}</select>
            <select aria-label="Bulk country" value={owner===null?"":JSON.stringify(owner)} onChange={e=>assign(e.target.value?JSON.parse(e.target.value):null)}>
                <option value="">Keep country</option><option value={'""'}>No country</option>{polities.map(p=><option key={p.code} value={JSON.stringify(p.code)}>{p.name}</option>)}</select>
            {button("Review selection",()=>prepare("bulk"),"ef-c-primary",!batch.length)}
        </div>}
        <div className="ef-map-rows" key={slice.index}>{slice.rows.map((item,i)=><button type="button" key={i} aria-pressed={batch?batch.includes(item):original===item}
            onClick={()=>batch?multi(batch.includes(item)?batch.filter(m=>m!==item):[...batch,item]):open(item,cityTab)}>
            <span>{cityTab?cityProminenceTier(item)===4?"★":"●":getMarkerPresentation(item).glyph}</span>
            <span data-no-translate="">{cityTab?cityName(item):item.name}<small>{cityTab?tiers[cityProminenceTier(item)]:[kindLabel(item.kind),item.ownerCode].filter(Boolean).join(" · ")}</small></span>
            <small>{batch&&batch.includes(item)?"✓":cityTab?item.properties?.population:uiString(statusName(item.status))}</small>
        </button>)}</div>
        <div className="ef-c-line">
            <small>{view.length?slice.start+1:0}–{slice.start+slice.rows.length} / {view.length}</small>
            {button("Previous",()=>go(slice.index-1),"",slice.index===0)}
            <label>{uiString("Page")}<input type="number" aria-label="Page" min="1" max={slice.count} key={slice.index} defaultValue={slice.index+1}
                onKeyDown={e=>{if(e.key==="Enter")e.currentTarget.blur();}} onBlur={e=>{const n=Number(e.target.value);if(Number.isInteger(n)&&n>=1&&n<=slice.count)go(n-1);else e.target.value=slice.index+1;}}/></label>
            {button("Next",()=>go(slice.index+1),"",slice.index+1===slice.count)}
        </div></>}
    </section>;
    const editor=editing&&<section className="ef-map-editor">
        <div className="ef-c-line">{button(creating?"Back to editor":"All features",back)}
            {!creating&&<details><summary>Actions</summary>
                {button("Duplicate and place",()=>create(true))}
                {button("Delete",()=>prepare("delete"),"ef-c-danger",dirty)}
            </details>}</div>
        {mapPreview}
        <div className="ef-map-fields">
            {(!city||creating)&&<label>Type<select aria-label="Feature type" value={draft.type} onChange={e=>change({type:e.target.value,family:markerFamilyOf({kind:e.target.value})})}>{kindOptions}</select></label>}
            <label>Name<input aria-label="Feature name" value={draft.name} onChange={e=>change({name:e.target.value})}/></label>
            {city?<><label>Prominence<select aria-label="Prominence" value={draft.tier} onChange={e=>change({tier:e.target.value})}>{tierOptions}</select></label>
                <label>Population<input type="number" min="0" aria-label="Population" value={draft.population} onChange={e=>change({population:e.target.value})}/></label>
            </>:<>
                {draft.type==="other"&&<label>Custom type<input aria-label="Custom type" value={draft.customKind} onChange={e=>change({customKind:e.target.value})}/></label>}
                <label>Map symbol<select aria-label="Map symbol" value={draft.family} onChange={e=>change({family:e.target.value})}>
                    {families.map(f=><option value={f.id} key={f.id}>{f.icon} {uiString(f.label)}</option>)}</select></label>
                <label>Country<select aria-label="Feature country" value={draft.ownerCode} onChange={e=>change({ownerCode:e.target.value})}>
                    <option value="">No country</option>{draft.ownerCode&&!polities.some(p=>p.code===draft.ownerCode)&&<option>{draft.ownerCode}</option>}{owners}</select></label>
                <label>Status<select aria-label="Feature status" value={draft.status} onChange={e=>change({status:e.target.value})}>{statusOptions}</select></label>
            </>}
        </div>
        {city?<><small>Scenario city · {draft.loadedPopulation?.source||uiString("Authored population")}</small><CityZoom {...draft}/></>:
            draft.type==="city"&&<small>World feature · The city layer is unchanged.</small>}
        <details key={"location:"+String(original?.id??mode)}><summary>{city?"Location":"Location, date and notes"}</summary>
            {coords}
            {!city&&<div className="ef-map-fields">
                <label>Founded<input aria-label="Founded" value={draft.foundedAt} onChange={e=>change({foundedAt:e.target.value})}/></label>
                <label>Notes<textarea aria-label="Feature notes" value={draft.note} onChange={e=>change({note:e.target.value})}/></label>
            </div>}
        </details>
        {original&&<Related key={"related:"+String(original.id??original.name??cityName(original))} item={original} context={data.context} {...{location,polities,assertContext}}/>}
        <div className="ef-c-line">{button(creating?"Pick position":"Move on map",()=>pick(false))}
            {button(creating?"Review placement":"Review changes",()=>prepare(creating?"create":"edit"),"ef-c-primary",!dirty)}</div>
    </section>;
    const layers=<section className="ef-c-box">
        <h3>Manage layers</h3><p>These actions affect the whole layer, even with filters on.</p>
        <div className="ef-c-line"><strong>World features ({data.markers.length})</strong>{button("Clear world features",()=>prepare("clear",false),"ef-c-danger",!data.markers.length)}</div>
        {data.customCities?<><div className="ef-c-line"><strong>Scenario cities ({data.cities.length})</strong>{button("Clear scenario cities",()=>prepare("clear",true),"ef-c-danger",!data.cities.length)}</div>
            <small>Clearing cities leaves the scenario layer empty.</small>
            <div className="ef-c-line"><strong>Keep records and change source</strong>{button("Use default cities",()=>prepare("restore"))}</div>
            <small>Default cities may include places from a later era.</small></>:<small>Using default cities.</small>}
        {button("Back to editor",back)}
    </section>;
    const destructive=review&&["clear","delete"].includes(review.action);
    const restore=review?.action==="restore";
    const reviewKey=review?.action;
    const reviewView=review&&<article className="ef-c-box">
        <h3>{restore?"Use default cities?":destructive?"Confirm deletion":"Review map changes"}</h3>
        {restore?<p>Keep all {review.count} scenario city records and show default cities instead. Some may belong to a later era.</p>:
            destructive?<><strong>{reviewKey==="clear"?uiString("Delete the entire layer")+" · "+review.count+" "+uiString(review.city?"scenario cities":"world features"):
                (review.city?cityName(original):original.name)}</strong>
                <p>This cannot be undone here. The other layer will stay unchanged.</p>
                {reviewKey==="clear"&&review.city&&<p>Default cities stay off. {data.markers.length} world features will remain.</p>}
                {review.city&&<p>The city layer will lose these records. Population, rename and capital references stay in place.</p>}</>:
            reviewKey==="bulk"?<><strong>{review.ops.length} {uiString("changes across selected features")}</strong>
                {review.ops.map(op=>{const m=batch.find(a=>a.id===op.markerId);return <div key={m.id}><b>{m.name}</b>
                    {["status","ownerCode"].filter(k=>Object.hasOwn(op,k)).map(k=>pair(k,m[k],op[k]))}</div>;})}</>:
            <>{mapPreview}<strong>{city?"Scenario city":"World feature"}</strong>
                {city?["name","population","tier","lng","lat"].filter(k=>creating||String(baseline[k])!==String(draft[k])).map(k=>pair(k,creating?"":baseline[k],draft[k])):
                    review.ops.map(op=>op.op==="rename"?pair("name",op.name,op.newName):
                        Object.entries(op.marker??op).filter(([k])=>labels[k]&&(k!=="name"||creating)).map(([k,v])=>pair(k,creating?"":k==="family"?baseline.family:original[k],v)))}
            </>}
        <div className="ef-c-line">{button("Back to draft",()=>preview(null))}
            {button(restore?"Change source":destructive?"Confirm deletion":creating?"Create feature":"Apply changes",apply,destructive?"ef-c-danger":"ef-c-primary")}</div>
    </article>;
    return <div className="ef-command ef-map-tools" ref={top}>
        {statusLine}{error&&<p className="ef-c-alert" role="alert">{error}</p>}
        {running&&<small>Finish the current turn before editing.</small>}
        <fieldset className="ef-c-body" disabled={locked}>
            {review?reviewView:mode==="layers"?layers:creating?editor:<>
                {!batch&&<div className="ef-c-line">{button("Manage layers",()=>{if(discard()){reset();show("layers");}})}
                    {button("Add feature",()=>create(),"ef-c-primary")}</div>}
                <div className="ef-map-grid" data-detail={!!original} data-batch={!!batch}>{list}{editor||<p>Choose a feature from the list or pick its symbol on the map.</p>}</div>
            </>}
        </fieldset>
    </div>;
}
