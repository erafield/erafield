/*! erafield World Tools • Countries & Territory. AGPL-3.0-or-later. */
import FlagStudio from "./FlagStudio.jsx";
import React,{useEffect,useMemo,useRef,useState} from "react";
import {getNationFlags,loadRegionCatalog,JSON_URLS,readJson,writeJson} from "../../runtime/assets.js";
import {mutateFlagsState,mutateWorldState,readWorldState} from "../../runtime/gameState.js";
import {normalizeGroups,groupFlag,GROUP_PALETTE,GROUP_NAME_MAX,GROUP_DESCRIPTION_MAX} from "../../runtime/groups.js";
import {isDissolvedPolity} from "../../runtime/ownerNames.js";
import {PUPPET_COUP_LOYALTY,puppetKindLabel} from "../../runtime/puppets.js";
import {gmPuppetRows} from "./puppetStatesTool.js";
import {PUPPET_KIND_OPTIONS,PUPPET_SECRECY_OPTIONS} from "../../Editor/scenarioPuppets.js";
import {emptyCountryDraft} from "../../Editor/countryCreationDraft.js";
import {planCountryCreation} from "../../Editor/countryCreationPlan.js";
import {TAG_SUGGESTIONS} from "../../runtime/countryTags.js";
import {builtInFlagChoices} from "../../Editor/builtInFlags.js";
import {fileToFlagDataUrl,FLAG_ACCEPT} from "../../Editor/flagImage.js";
import {listFlags} from "../../runtime/flagLibrary.js";
import {bundledFlagUrl} from "../../runtime/countryFlags.js";
import {resolvePolityFlag,setPolityFlag} from "../../runtime/polityFlags.js";
import {groupBannerDataUrl} from "./groupBanner.js";
import GameFlagPicker from "./GameFlagPicker.jsx";
import ColorPicker from "../../runtime/ColorPicker.jsx";
import {uiString} from "../../runtime/translator.js";
import {useTurnRunning} from "./useTurnRunning.js";
import {planTerritory,territoryRows} from "./worldwrightTerritory.js";
import "./territoryTools.css";

const clean=value=>String(value??"").trim();
const matches=(q,...values)=>values.some(s=>clean(s).toLocaleLowerCase().includes(clean(q).toLocaleLowerCase()));
const rid=props=>clean(props?.GID_1??props?.id);
const flagUrl=image=>{
    const url=bundledFlagUrl(image);
    return /^(data:image\/|\/(?!\/)|\.\/)/.test(url)?url:"";
};
const flagFor=(name,world,flags)=>resolvePolityFlag({polity:{polityKey:name,name},world,flags}).imageUrl;
const names=text=>text.split(/[,\n]/).map(clean).filter(Boolean);
const colourArray=text=>/^#[0-9a-f]{6}$/i.test(text)?text.slice(1).match(/../g).map(s=>parseInt(s,16)):null;
const toggle=(ids,id)=>ids.includes(id)?ids.filter(k=>k!==id):[...ids,id];
const fresh=()=>({...emptyCountryDraft(),colour:"",aliasText:"",formerText:"",tagText:"",startingRelations:[]});

export function ToolFlag({image,name=""}){
    const src=flagUrl(image);
    const [failed,setFailed]=useState(null);
    return src&&failed!==src?<img className="ef-land-flag" alt="" src={src} onError={()=>setFailed(src)}/>:<span className="ef-land-flag" aria-hidden="true">{name.slice(0,2)}</span>;
}

export function FlagChoice({image,flags,onChange,disabled=false,automatic="Use default flag"}){
    const [tab,setTab]=useState(""),[query,setQuery]=useState(""),[saved,setSaved]=useState([]),[error,setError]=useState("");
    const [limit,setLimit]=useState(24),[upload,setUpload]=useState(false);
    useEffect(()=>{let active=true;if(tab==="Saved")listFlags().then(rows=>{if(active)setSaved(Array.isArray(rows)?rows:[]);});
        return()=>{active=false;};},[tab]);
    const choices=useMemo(()=>{
        if(!tab)return [];
        const all=tab==="Built-in"?builtInFlagChoices():tab==="Saved"?saved.map(f=>({name:f.name||f.code||"Saved flag",imageUrl:f.dataUrl})):
            Object.entries(flags||{}).map(([name,imageUrl])=>({name,imageUrl}));
        return all.filter(f=>matches(query,f.name,f.code)&&flagUrl(f.imageUrl)&&groupFlag(f.imageUrl));
    },[tab,query,flags,saved]);
    const choose=value=>{onChange(value);setTab("");setError("");setQuery("");};
    return <div className="ef-land-stack">
        <div className="ef-record-actions"><ToolFlag image={image}/>
            <button type="button" disabled={disabled||upload} onClick={()=>setTab(tab?"":"Built-in")}>{tab?"Close flags":image?"Change flag":"Choose flag"}</button>
            {image&&<button type="button" disabled={disabled||upload} onClick={()=>choose(null)}>{automatic}</button>}
        </div>
        {tab&&<fieldset className="ef-record-card ef-land-stack" disabled={disabled||upload}>
            <div className="ef-record-tabs">{["Built-in","Saved","On this map","Upload","Design"].map(t=>
                <button type="button" key={t} aria-pressed={t===tab} onClick={()=>{setTab(t);setQuery("");setLimit(24);setError("");}}>{uiString(t)}</button>)}</div>
            {tab==="Design"?<FlagStudio initial="design" onPick={choose} disabled={disabled||upload}/>:tab==="Upload"?<label>Choose a local flag image
                <input type="file" accept={FLAG_ACCEPT} onChange={async event=>{
                    const file=event.target.files?.[0];event.target.value="";if(!file)return;
                    setUpload(true);
                    try{
                        if(file.size>16*1024*1024)throw Error("Choose an image up to 16 MiB.");
                        const data=await fileToFlagDataUrl(file);
                        if(!groupFlag(data))throw Error("The flag image is invalid.");
                        choose(data);
                    }catch(e){setError(e.message);}finally{setUpload(false);}
                }}/>
            </label>:<>
                <input type="search" aria-label="Search flags" placeholder="Search flags" value={query} onChange={e=>setQuery(e.target.value)}/>
                <div className="ef-land-palette">{choices.slice(0,limit).map((f,i)=>
                    <button type="button" key={i} onClick={()=>choose(f.imageUrl)}><ToolFlag image={f.imageUrl}/>{f.name}</button>)}</div>
                {!choices.length&&<small>No matching flags.</small>}
                {choices.length>limit&&<button type="button" onClick={()=>setLimit(n=>n+24)}>Show more flags</button>}
            </>}
            {error&&<p role="alert">{error}</p>}
        </fieldset>}
    </div>;
}

export function ColourChoice({value,onChange}){
    const [recent,setRecent]=useState([]);
    const pick=hex=>{onChange(hex);if(colourArray(hex))setRecent(old=>[hex,...old.filter(h=>h!==hex)].slice(0,5));};
    return <div className="ef-land-stack">
        <div className="ef-record-actions">
            <ColorPicker value={value||"#879dae"} onChange={pick} aria-label="Custom map colour"/>
            <input aria-label="Map colour" className="ef-land-hex" placeholder="#879dae" value={value} maxLength={7} onChange={e=>onChange(e.target.value)} onBlur={()=>{if(colourArray(value))pick(value);}}/>
            {GROUP_PALETTE.map(c=><button type="button" className="ef-land-chip" key={c} aria-label={c} aria-pressed={value===c} style={{backgroundColor:c}} onClick={()=>pick(c)}/>)}
        </div>
        {!!recent.length&&<div className="ef-record-actions"><small>Recent</small>{recent.map(c=><button type="button" className="ef-land-chip" key={c} aria-label={c} style={{backgroundColor:c}} onClick={()=>pick(c)}/>)}</div>}
    </div>;
}

export function CountryChoice({label,value,onChange,polities,onMap,placeholder="Select country"}){
    const [q,setQ]=useState("");
    const found=polities.filter(p=>matches(q,p.code,p.name));
    return <div className="ef-land-stack">
        <div className="ef-record-line"><strong>{label}</strong>{onMap&&<button type="button" onClick={onMap}>Pick on map</button>}</div>
        <div className="ef-record-line">
            <input className="ef-record-body" type="search" aria-label={"Search "+label} value={q} placeholder="Search countries" onChange={e=>setQ(e.target.value)}/>
            <select className="ef-record-body" aria-label={label} value={value} onChange={e=>{onChange(e.target.value);setQ("");}}>
                <option value="">{q&&!found.length?"No matching countries":placeholder}</option>
                {polities.filter(p=>p.code===value||matches(q,p.code,p.name)).map(p=>
                    <option key={p.code} value={p.code}>{p.name}{p.name!==p.code?" · "+p.code:""}</option>)}
            </select>
        </div>
        {q&&<div className="ef-record-actions">{found.slice(0,5).map(p=><button key={p.code} type="button" onClick={()=>{onChange(p.code);setQ("");}}>{p.name} {p.name!==p.code?p.code:""}</button>)}</div>}
    </div>;
}

export function RegionSearch({onChoose,rows,selected=[],api}){
    const [query,setQuery]=useState(""),[catalog,setCatalog]=useState([]),[error,setError]=useState("");
    useEffect(()=>{let active=true;if(!rows)readWorldState({force:true,strict:true}).then(async world=>territoryRows(world,await api.catalog(world))).then(list=>{if(active)setCatalog(list);}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[rows,api]);
    const list=rows||catalog;
    const options=query?list.filter(r=>matches(query,r.name,r.id,r.from)).sort((a,b)=>Number(String(b.id)===query)-Number(String(a.id)===query)).slice(0,12):[];
    return <div className="ef-land-stack">
        <input type="search" aria-label="Region name or ID" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Find a region by name or ID"/>
        {error&&<p role="alert">{error}</p>}
        {query&&<div className="ef-land-list">{options.map(r=><button type="button" key={r.id} aria-pressed={selected.includes(r.id)}
            onClick={()=>{onChoose(String(r.id));if(!rows)setQuery("");}}>{r.name} · {r.id} {r.from||""}</button>)}
            {!options.length&&<small>No matching regions.</small>}</div>}
    </div>;
}

function LandSelection({rows,ids,setIds,beginClickMode,group}){
    const chosen=useMemo(()=>new Set(ids),[ids]);
    const change=id=>{if(rows.some(r=>r.id===id))setIds(old=>toggle(old,id));};
    return <div className="ef-record-card ef-land-stack">
        <div className="ef-record-line"><h3>{ids.length} {ids.length===1?"region selected":"regions selected"}</h3><div className="ef-record-actions">
            <button type="button" onClick={()=>beginClickMode("Click regions to toggle selection. Choose Done to review.",p=>change(rid(p)))}>Select on map</button>
            {!!ids.length&&<button type="button" onClick={()=>setIds([])}>Clear selection</button>}
        </div></div>
        <RegionSearch onChoose={change} rows={rows} selected={ids}/>
        {!!ids.length&&<div className="ef-land-list">{rows.filter(r=>chosen.has(r.id)).map(r=>
            <button key={r.id} type="button" onClick={()=>change(r.id)}>{r.name} · {r.from||"Unclaimed"} {group&&(r.group===group?" · Release":" · Assign")} ×</button>)}</div>}
        <small>Map clicks only change your selection. Review it before applying.</small>
    </div>;
}

function SubjectFields({form,set,fixed=false}){
    return <div className="ef-land-stack">
        <strong>Relationship type</strong>
        <div className="ef-record-tabs">{PUPPET_KIND_OPTIONS.map(o=>
            <button type="button" key={o.id} aria-pressed={form.kind===o.id} onClick={()=>set({kind:o.id})}>{uiString(o.label)}</button>)}</div>
        <small>{form.kind==="protectorate"?"The overlord directs defence and foreign policy.":form.kind==="satellite"?"The overlord directs the government.":"The subject retains more independence."}</small>
        <div className="ef-record-line">
            <label className="ef-record-body">Loyalty · {form.loyalty} / 100
                <input type="range" min="0" max="100" value={form.loyalty} onChange={e=>set({loyalty:Number(e.target.value)})}/>
            </label>
            <input aria-label="Exact loyalty" type="number" min="0" max="100" step="1" value={form.loyalty} onChange={e=>set({loyalty:e.target.value===""?"":Number(e.target.value)})}/>
        </div>
        <small>Below {PUPPET_COUP_LOYALTY} loyalty, a coup plot can develop.</small>
        {fixed?<small>{form.secrecy==="covert"?"Only informed governments know about this relationship.":"Public relationships cannot become covert. Loyalty stays private."}</small>:
            <label>Visibility<select value={form.secrecy} onChange={e=>set({secrecy:e.target.value})}>{PUPPET_SECRECY_OPTIONS.map(o=><option key={o.id} value={o.id}>{o.label}</option>)}</select></label>}
    </div>;
}

function CountryWizard({form,set,setup,review}){
    const [page,go]=useState(0);
    const {polities,world,flags,ids}=setup;
    const pages=["Identity","Appearance","People & forces","Relations & land"];
    const identity=planCountryCreation({name:form.name,polities:world.polityOverrides,occupiedKeys:polities.flatMap(p=>[p.code,p.name])});
    const adjust=(i,edit)=>set({startingRelations:form.startingRelations.map((row,j)=>j===i?{...row,...edit}:row)});
    const submit=()=>{
        if(form.colour&&!colourArray(form.colour))return setup.fail("Enter a six-digit map colour.");
        review({type:"create",ids,form:{...form,aliases:names(form.aliasText),formerNames:names(form.formerText),tags:names(form.tagText),
            assignSelectedRegions:!!ids.length,color:colourArray(form.colour),military:Object.values(form.military||{}).some(v=>v!=="")?form.military:null}});
    };
    return <>
        <div className="ef-record-tabs">{pages.map((label,i)=><button type="button" key={label} aria-pressed={page===i} onClick={()=>go(i)}>{i+1} · {uiString(label)}</button>)}</div>
        <div className="ef-land-grid"><div className="ef-record-card ef-land-stack">
        {page===0&&<>
            <h3>Name &amp; identity</h3>
            <label>Country name<input value={form.name} onChange={e=>set({name:e.target.value})} placeholder="Atlantis"/></label>
            {!!form.name&&<small role={identity.ok?"status":"alert"}>{identity.ok?"Name available":identity.reason}</small>}
            <label>Alternative names<input placeholder="Separate names with commas" value={form.aliasText} onChange={e=>set({aliasText:e.target.value})}/></label>
            <label>Former names<input placeholder="Separate names with commas" value={form.formerText} onChange={e=>set({formerText:e.target.value})}/></label>
            <label>Country note<textarea rows={3} value={form.note} onChange={e=>set({note:e.target.value})}/></label>
            <small>A name is enough. Finish the other steps now or use Country Editor later.</small>
        </>}
        {page===1&&<>
            <h3>Flag &amp; map colour</h3>
            <FlagChoice image={form.flag} flags={flags} onChange={flag=>set({flag})}/>
            <ColourChoice value={form.colour} onChange={colour=>set({colour})}/>
            <label>Country traits<input placeholder="Separate tags with commas" value={form.tagText} onChange={e=>set({tagText:e.target.value})}/></label>
            <div className="ef-record-actions">{[...new Set([...Object.values(world.countryTags||{}).flat(),...TAG_SUGGESTIONS])].slice(0,12).map(t=>
                <button type="button" key={t} aria-pressed={names(form.tagText).includes(t)} onClick={()=>set({tagText:toggle(names(form.tagText),t).join(", ")})}>{t}</button>)}</div>
        </>}
        {page===2&&<>
            <h3>Population &amp; military</h3>
            <label>Population<input inputMode="numeric" value={form.population} onChange={e=>set({population:e.target.value})}/></label>
            <small>Blank fields inherit scenario defaults. A zero is an explicit value.</small>
            <div className="ef-land-fields">{[["quality","Quality"],["technology","Technology"],["readiness","Readiness"],["land","Land"],["sea","Sea"],["air","Air"],["spending","Spending"],["weariness","War weariness"]].map(([key,label])=>
                <label key={key}>{uiString(label)} (0–100)<input type="number" min="0" max="100" placeholder="Default" value={form.military?.[key]??""}
                    onChange={e=>set({military:{...form.military,[key]:e.target.value===""?"":Number(e.target.value)}})}/></label>)}</div>
        </>}
        {page===3&&<>
            <CountryChoice label="Overlord" value={form.overlord} onChange={overlord=>set({overlord})} polities={polities} placeholder="Independent"/>
            {form.overlord&&<SubjectFields form={{...form,kind:form.dependencyKind}} set={v=>set(v.kind?{dependencyKind:v.kind}:v)}/>}
            <h3>Diplomatic relations</h3>
            {form.startingRelations.map((row,i)=><div className="ef-record-line" key={i}>
                <select aria-label="Counterpart" className="ef-record-body" value={row.other} onChange={e=>adjust(i,{other:e.target.value})}><option value="">Select country</option>
                    {polities.map(p=><option key={p.code} value={p.code}>{p.name}</option>)}</select>
                <input aria-label="Relation score" type="number" min="-100" max="100" value={row.score} onChange={e=>adjust(i,{score:e.target.value})}/>
                <button type="button" onClick={()=>set({startingRelations:form.startingRelations.filter((_,j)=>i!==j)})}>Remove</button>
            </div>)}
            <button type="button" onClick={()=>set({startingRelations:[...form.startingRelations,{other:"",score:0}]})}>+ Add relation</button>
            <LandSelection {...setup}/>
        </>}
        </div>
        <aside className="ef-record-card ef-land-stack">
            <small>Draft preview</small>
            <div className="ef-record-actions"><ToolFlag image={form.flag} name={form.name}/><h3>{form.name||"New country"}</h3></div>
            <div className="ef-land-sample" style={{borderColor:colourArray(form.colour)?form.colour:undefined}}>{form.colour||"Default colour"}</div>
            <div>{form.overlord?"Subject of "+form.overlord:"Independent country"}</div>
            <div>Population · {form.population||"Scenario default"}</div><div>Territory · {ids.length} regions</div>
            {!ids.length&&<small>Assign territory later in Annex Regions.</small>}
        </aside></div>
        <div className="ef-record-actions ef-land-foot">
            {page>0&&<button type="button" onClick={()=>go(page-1)}>Back</button>}
            {page<3&&<button type="button" onClick={()=>go(page+1)}>Next</button>}
            <button type="button" className="ef-record-primary" disabled={!identity.ok} onClick={submit}>Review country</button>
        </div>
    </>;
}

const groupImage=(group,flags)=>group.flag||flags[group.flagKey];
const banner=(g,flags)=>groupBannerDataUrl(g.color,groupImage(g,flags));

function Groups({setup,review}){
    const {world,flags,rows,ids,setIds}=setup;
    const groups=useMemo(()=>Object.values(normalizeGroups(world.groups)),[world]);
    const [query,search]=useState(""),[filter,show]=useState("All"),[before,select]=useState(null),[form,edit]=useState(null);
    const set=patch=>edit(prev=>({...prev,...patch}));
    const counts=useMemo(()=>{const map=new Map();for(const r of rows)if(r.group)map.set(r.group,(map.get(r.group)||0)+1);return map;},[rows]);
    const list=groups.filter(g=>matches(query,g.name,g.description,...(g.formerNames||[]))&&(filter==="All"||counts.has(g.name)===(filter==="With regions")));
    const start=g=>{select(g);edit({name:g?.name||"",description:g?.description||"",color:g?.color||GROUP_PALETTE[0]});setIds([]);};
    const selected=before?.name||"";
    const submit=action=>review({type:"group",action,selected,before,form:action==="profile"?form:null,ids:action==="area"?ids:[]});
    const image=form?.flag===undefined?(before&&groupImage(before,flags)):form.flag;
    const dirty=form&&(form.name!==selected||form.description!==(before?.description||"")||form.color!==before?.color||form.flag!==undefined);
    return <div className="ef-land-grid" data-selected={!!form}>
        <section className="ef-land-stack ef-land-index">
            <div className="ef-record-line"><h3>Groups · {list.length}</h3><button type="button" onClick={()=>start(null)}>+ New group</button></div>
            <input type="search" value={query} onChange={e=>search(e.target.value)} placeholder="Search groups" aria-label="Search groups"/>
            <div className="ef-record-tabs">{["All","With regions","Without regions"].map(f=><button type="button" key={f} aria-pressed={filter===f} onClick={()=>show(f)}>{uiString(f)}</button>)}</div>
            <div className="ef-land-list">{list.map(g=><button type="button" key={g.name} aria-pressed={g.name===selected} onClick={()=>start(g)}>
                <ToolFlag image={banner(g,flags)} name={g.name}/><span>{g.name}<br/><small>{counts.get(g.name)||0} regions</small></span>
                <span className="ef-land-dot" style={{background:g.color}}/></button>)}
                {!list.length&&<small>No matching groups.</small>}</div>
        </section>
        {!form?<div className="ef-record-empty">Select a group to edit its identity or area. Countries keep ownership of the land.</div>:
        <article className="ef-land-stack">
            <div className="ef-record-line"><h3>{selected||"New group"}</h3><button type="button" onClick={()=>edit(null)}>All groups</button></div>
            <div className="ef-record-card ef-land-stack">
                <label>Name<input value={form.name} maxLength={GROUP_NAME_MAX} onChange={e=>set({name:e.target.value})}/></label>
                <label>Description for the simulation<textarea maxLength={GROUP_DESCRIPTION_MAX} value={form.description} onChange={e=>set({description:e.target.value})}/></label>
                <strong>Group flag</strong>
                <FlagChoice image={image||groupBannerDataUrl(form.color)} automatic="Use automatic banner" flags={flags} onChange={flag=>set({flag})}/>
                <strong>Map tint</strong>
                <ColourChoice value={form.color} onChange={color=>set({color})}/>
                <button className="ef-record-primary" type="button" disabled={!dirty||!clean(form.name)||!colourArray(form.color)} onClick={()=>submit("profile")}>Review group</button>
            </div>
            {before&&<>
                <h3>Controlled area · {counts.get(selected)||0} regions</h3>
                {dirty?<small>Save or discard profile edits before changing the area.</small>:<>
                    <details><summary>View controlled regions</summary>{rows.filter(r=>r.group===selected).map(r=><div key={r.id}>{r.name} · {r.from}</div>)}</details>
                    <LandSelection {...setup} group={selected}/>
                    <div className="ef-record-actions"><button type="button" disabled={!ids.length} onClick={()=>submit("area")}>Review area</button>
                        <button type="button" disabled={!counts.get(selected)} onClick={()=>submit("clear")}>Clear area</button>
                        <button type="button" className="ef-record-danger" onClick={()=>submit("erase")}>Erase group</button>
                    </div>
                </>}
            </>}
        </article>}
    </div>;
}

function Subjects({setup,review}){
    const {world,flags,polities,initialCountry}=setup;
    const {live,ended}=gmPuppetRows(world);
    const [history,inspect]=useState(null);
    const [query,search]=useState(initialCountry||""),[filter,show]=useState("Active"),[before,select]=useState(null),[form,edit]=useState(null);
    const set=patch=>edit(prev=>({...prev,...patch}));
    const list=(filter==="History"?ended:live).filter(r=>matches(query,r.overlord,r.puppet,puppetKindLabel(r.kind),...polities.filter(p=>[r.overlord,r.puppet].includes(p.code)).map(p=>p.name))
        &&(filter!=="Covert"||r.secrecy==="covert")&&(filter!=="Low loyalty"||r.loyalty<PUPPET_COUP_LOYALTY));
    const start=r=>{
        inspect(null);
        if(!r&&filter==="History")show("Active");
        select(r);edit(r?{overlord:r.overlord,puppet:r.puppet,kind:r.kind,loyalty:r.loyalty,secrecy:r.secrecy}:
        {overlord:initialCountry||"",puppet:"",kind:"protectorate",loyalty:50,secrecy:"open"});};
    const submit=op=>review({type:"puppet",change:{...form,op},before});
    const flag=key=><ToolFlag image={flagFor(key,world,flags)} name={key}/>;
    return <div className="ef-land-grid" data-selected={!!form||!!history}>
        <section className="ef-land-stack ef-land-index">
            <div className="ef-record-line"><h3>Relationships · {list.length}</h3><button type="button" onClick={()=>start(null)}>+ New relationship</button></div>
            <input type="search" aria-label="Search relationships" placeholder="Find an overlord or subject" value={query} onChange={e=>search(e.target.value)}/>
            <div className="ef-record-tabs">{["Active","Covert","Low loyalty","History"].map(f=>
                <button type="button" key={f} aria-pressed={filter===f} onClick={()=>{show(f);edit(null);inspect(null);}}>{uiString(f)}</button>)}</div>
            <div className="ef-land-list">{[...new Set(list.map(r=>r.overlord))].map(key=>{
                const subjects=list.filter(r=>r.overlord===key);
                return <details key={key} open><summary>{flag(key)} {key} · {subjects.length}</summary>
                    {subjects.map((r,i)=><button type="button" key={i} aria-pressed={history===r||before===r&&!!form} onClick={()=>filter==="History"?inspect(r):start(r)}>
                        {flag(r.puppet)}<span>{r.puppet}<br/><small>{puppetKindLabel(r.kind)} · {filter==="History"?r.status:r.secrecy==="covert"?"Covert":"Public"}</small></span>
                        <small>{r.loyalty}/100<progress value={r.loyalty} max="100"/></small></button>)}</details>;
            })}{!list.length&&<small>No matching relationships.</small>}</div>
        </section>
        {history?<article className="ef-record-card ef-land-stack">
            <h3>Relationship history</h3>
            <div>{history.overlord} → {history.puppet}</div>
            <div>{puppetKindLabel(history.kind)} · {history.secrecy==="covert"?"Covert":"Public"}</div>
            <div>{history.startedDate||"Start unknown"} → {history.endedDate||"End unknown"}</div>
            <div>Last loyalty · {history.loyalty} / 100</div>
            <strong>Outcome · {history.status}</strong>
            <button type="button" onClick={()=>inspect(null)}>Back to history</button>
        </article>:!form?<div className="ef-record-empty">Choose a subject to change its loyalty or relationship. Each subject can have one overlord and no subjects of its own.</div>:
            <article className="ef-land-stack">
                <div className="ef-record-line"><h3>{before?"Edit relationship":"New relationship"}</h3><button type="button" onClick={()=>edit(null)}>Back to list</button></div>
                <div className="ef-record-card ef-land-stack">
                    {before?<div className="ef-record-actions">{flag(form.overlord)} {form.overlord} → {flag(form.puppet)} {form.puppet}</div>:<>
                        <CountryChoice label="Overlord" value={form.overlord} onChange={overlord=>set({overlord})} polities={polities}/>
                        <CountryChoice label="Subject" value={form.puppet} onChange={puppet=>set({puppet})} polities={polities.filter(p=>p.code!==form.overlord)}/>
                    </>}
                    <SubjectFields form={form} set={set} fixed={!!before}/>
                    <button className="ef-record-primary" type="button" disabled={!form.overlord||!form.puppet||form.overlord===form.puppet||!!before&&form.loyalty===before.loyalty&&form.kind===before.kind}
                        onClick={()=>submit(before?"edit":"install")}>Review relationship</button>
                </div>
                {before&&<div className="ef-record-actions">
                    {before.secrecy==="covert"&&<button type="button" onClick={()=>submit("reveal")}>Make public</button>}
                    <button type="button" onClick={()=>submit("release")}>Release subject</button>
                    <button type="button" className="ef-record-danger" onClick={()=>submit("annex")}>Annex subject</button>
                </div>}
            </article>}
    </div>;
}

function Transfer({setup,review,whole}){
    const {initialCountry,polities,rows,ids,beginClickMode,endClickMode,fail}=setup;
    const [from,source]=useState(whole?initialCountry:""),[to,target]=useState(whole?"":initialCountry);
    const pick=set=>()=>beginClickMode("Select a country by clicking a region it controls.",props=>{
        const key=rows.find(r=>r.id===rid(props))?.from;
        endClickMode();
        if(!polities.some(p=>p.code===key))return fail("Choose land held by an active country.");
        set(key);
    });
    const count=whole?rows.filter(r=>r.from===from&&from).length:ids.length;
    return <>
        <div className="ef-land-fields">
            {whole&&<article className="ef-record-card"><CountryChoice label="Country to annex" value={from} onChange={source} polities={polities} onMap={pick(source)}/></article>}
            <article className="ef-record-card"><CountryChoice label="New owner" value={to} onChange={target} polities={polities} onMap={pick(target)}/></article>
        </div>
        {!whole&&<LandSelection {...setup}/>}
        <div className="ef-record-card ef-land-stack">
            <h3>{count} {count===1?"region":"regions"} {to?"→ "+to:"selected"}</h3>
            <small>Control and legal title both transfer. Occupied regions are included.</small>
            {whole&&from&&from===to&&<p role="alert">Choose two different countries.</p>}
            <button type="button" className="ef-record-primary" disabled={!count||!to||from===to} onClick={()=>review({type:whole?"country":"regions",from,to,ids})}>Review transfer</button>
        </div>
    </>;
}

function Review({pending,apply,back,catalog}){
    const {draft,summary,affected,name,reputation}=pending;
    const {form,change,type,action}=draft;
    const group=type==="group",op=change?.op;
    const destructive=op==="annex"||action==="erase"||action==="clear";
    return <article className="ef-record-card ef-land-stack">
        <h3>Review changes</h3>
        <small>Proposed result · Nothing has been saved yet.</small>
        <strong>{summary}</strong>
        {form&&<>
            <div className="ef-record-actions"><ToolFlag name={name} image={form.flag}/>{name} · {form.colour||form.color||"Default colour"}</div>
            {group?<p>{form.description||"No description"} · {form.flag===undefined?"Flag unchanged":form.flag?"Custom flag":"Automatic banner"}</p>:<>
                <div>Population · {form.population||"Scenario default"}</div>
                <div>{form.overlord?form.dependencyKind+" · "+form.overlord+" · "+form.secrecy+" · Loyalty "+form.loyalty:"Independent"}</div>
                {[["Other names",form.aliasText],["Former names",form.formerText],["Traits",form.tagText],["Note",form.note],...Object.entries(form.military||{})].map(([key,v])=>
                    v!==""&&v!=null?<div key={key}>{key} · {v}</div>:null)}
                {form.startingRelations.map(r=><div key={r.other}>{r.other} · {r.score}</div>)}
                {!affected.length&&<p>No land assigned. You can transfer regions later.</p>}
            </>}
        </>}
        {change&&<>
            <div>{change.overlord} → {change.puppet}</div>
            {["edit","install"].includes(op)&&<div>{puppetKindLabel(change.kind)} · {change.secrecy} · Loyalty {change.loyalty}</div>}
            {op==="release"&&<p>The subject keeps its land.</p>}
            {op==="reveal"&&<p>This relationship cannot become secret again.</p>}
            {reputation&&<p>{change.overlord} reputation · {reputation[0]} → {reputation[1]}</p>}
        </>}
        {!!affected.length&&<>
            <RegionPlot catalog={catalog} ids={affected.map(r=>r.id)}/>
            <strong>Affected regions · {affected.length}</strong>
            <div className="ef-land-list">{affected.map(r=><div className="ef-record-rule" key={r.id}>
                {r.name} · {r.id}<br/>
                {group?<small>Group control · {r.group||"None"} → {action==="area"&&r.group!==name?name:"None"}</small>:
                <small>{r.from||"Unclaimed"} {r.sovereign!==r.from?"(occupied, sovereign "+r.sovereign+")":""} → {draft.to||name||change?.overlord}</small>}
            </div>)}</div>
        </>}
        <div className="ef-record-actions ef-land-foot">
            <button type="button" onClick={back}>Back to draft</button>
            <button type="button" className={destructive?"ef-record-danger":"ef-record-primary"} onClick={apply}>{op==="annex"?"Annex subject":action==="erase"?"Erase group":type==="create"?"Create country":"Apply changes"}</button>
        </div>
    </article>;
}

export function TerritoryTools({tool,meta,header,busy,status,statusFailed,runBusy,setStatus,beginClickMode,endClickMode,refresh,api,initialCountry=""}){
    const [snapshot,load]=useState(null),[version,reload]=useState(0),[error,report]=useState("");
    const [pending,preview]=useState(null),[ids,setIds]=useState([]),[form,setForm]=useState(fresh);
    const running=useTurnRunning(),pane=useRef(null);
    const fail=message=>{setStatus(message,"error");pane.current?.scrollTo(0,0);};
    useEffect(()=>{
        let active=true;
        report("");load(null);
        (async()=>{
            const context=await api.capture();
            const world=await readWorldState({force:true,strict:true});
            const [catalog,{polities},flags]=await Promise.all([api.catalog(world),api.loadPolities(world),getNationFlags({force:true})]);
            const game=await api.assert(context);
            if(active)load({world,game,context,catalog,flags:flags||{},polities:polities.filter(p=>!isDissolvedPolity(world,p.code)),rows:territoryRows(world,catalog)});
        })().catch(e=>{if(active)report(e.message);});
        return()=>{active=false;};
    },[version,api]);
    const reset=()=>{preview(null);setForm(fresh());setIds([]);reload(n=>n+1);};
    const review=draft=>{
        try{
            if(draft.type==="group"&&draft.form?.flag){
                const taken=new Set([...Object.keys(snapshot.flags),...snapshot.polities.map(p=>p.code),...Object.values(snapshot.world.groups||{}).map(g=>g.flagKey)].map(k=>clean(k).toLowerCase()));
                let i=1;while(taken.has("@group-flag/"+i))i++;
                draft={...draft,form:{...draft.form,flagKey:"@group-flag/"+i}};
            }
            const eventId="gm-territory-"+Date.now();
            const {world:proposedWorld,...plan}=planTerritory({...snapshot,draft,eventId});
            if(!proposedWorld)throw Error("No campaign change could be prepared.");
            preview({...plan,draft,eventId});setStatus("");pane.current?.scrollTo(0,0);
        }catch(e){fail(e.message);}
    };
    const apply=()=>runBusy(()=>api.lock(async()=>{
        const {context}=snapshot,{draft,eventId,key,summary,name}=pending;
        const {form}=draft;
        const assert=async()=>{
            const g=await api.assert(context);
            if(g.round!==snapshot.game.round||g.gameDate!==snapshot.game.gameDate)throw Error("The turn changed. Reload and review the new position.");
            return g;
        };
        let saved,asset=false;
        try{
            await assert();
            if(draft.type==="group"&&form?.flag){
                await mutateFlagsState(async current=>{
                    await assert();
                    if(!current||typeof current!=="object"||Array.isArray(current))throw Error("Invalid flag registry.");
                    if(Object.hasOwn(current,form.flagKey)&&current[form.flagKey]!==form.flag)throw Error("Flag slot changed. Reload the groups.");
                    return {...current,[form.flagKey]:form.flag};
                },{strictRead:true});
                asset=true;
            }
            saved=await mutateWorldState(async world=>{
                const [catalog,{polities}]=await Promise.all([api.catalog(world),api.loadPolities(world)]);
                const game=await assert();
                return planTerritory({world,catalog,game,polities,draft,eventId,expected:key}).world;
            },{strictRead:true,...context.writeOptions});
            if(!saved)throw Error("The campaign did not accept the change.");
            if(draft.type==="create"){
                if(form.color){
                    await assert();
                    const colorUrl=JSON_URLS.colors;
                    const colors=await readJson(colorUrl,{force:true});
                    if(!colors||typeof colors!=="object"||Array.isArray(colors)||Object.hasOwn(colors,name))throw Error("Check this country's existing map colour in Country Editor.");
                    await assert();
                    if(colorUrl!==JSON_URLS.colors)throw Error("The colour registry changed.");
                    await writeJson(colorUrl,{...colors,[name]:form.color},{pretty:true});
                }
                if(form.flag){
                    await assert();
                    await setPolityFlag({polity:{polityKey:name,name},world:saved,dataUrl:form.flag,validateTarget:async()=>{
                        await assert();
                        const live=await readWorldState({force:true,strict:true});
                        await assert();
                        if(!live.polityOverrides?.[name]||isDissolvedPolity(live,name))throw Error("The new country is no longer available.");
                        return live;
                    }});
                }
            }
            await refresh();
            window.dispatchEvent(new CustomEvent("ef:territory-edited"));
            return summary;
        }catch(e){
            if(saved){await refresh().catch(()=>{});throw Error(summary+" Saved. Check the map and appearance. "+e.message);}
            if(asset)throw Error("A flag image was stored separately. "+e.message);
            throw e;
        }finally{
            if(saved)reset();else preview(null);
            pane.current?.scrollTo(0,0);
        }
    }));
    const setup={...snapshot,ids,setIds,initialCountry,beginClickMode,endClickMode,fail};
    return <>
        {header(meta.title,meta.subtitle)}
        <div ref={pane} className="ef-records ef-land">
            {status&&<p role={statusFailed?"alert":"status"}>{status}</p>}
            {error?<p role="alert">{error}</p>:!snapshot&&<p>Loading campaign…</p>}
            {(error||statusFailed)&&<div><button type="button" disabled={busy} onClick={()=>{setStatus("");reset();}}>Reload and discard draft</button></div>}
            {snapshot&&<fieldset key={version} disabled={busy||running}>
                {pending&&<Review catalog={snapshot.catalog} pending={pending} apply={apply} back={()=>preview(null)}/>}
                <div hidden={!!pending} className="ef-land-stack">
                    {tool==="groups"?<Groups setup={setup} review={review}/>:tool==="puppets"?<Subjects setup={setup} review={review}/>:
                    tool==="add-country"?<CountryWizard form={form} set={patch=>setForm(old=>({...old,...patch}))} setup={setup} review={review}/>:
                    <Transfer setup={setup} review={review} whole={tool==="annex-country"}/>}
                </div>
            </fieldset>}
        </div>
    </>;
}

function RegionPlot({catalog,ids}){
    const focus=new Set(ids);
    const points=catalog.filter(r=>Number.isFinite(r.lng)&&Number.isFinite(r.lat));
    const selected=points.filter(p=>focus.has(String(p.id)));
    if(!selected.length)return null;
    const xs=selected.map(r=>r.lng),ys=selected.map(r=>r.lat);
    const x=(Math.min(...xs)+Math.max(...xs))/2,y=(Math.min(...ys)+Math.max(...ys))/2;
    const k=Math.max(.15,Math.cos(y*Math.PI/180));
    const scale=Math.min(300/Math.max(1,(Math.max(...xs)-Math.min(...xs))*k),105/Math.max(.5,Math.max(...ys)-Math.min(...ys)));
    const px=r=>170+(r.lng-x)*scale*k,py=r=>70-(r.lat-y)*scale;
    return <figure className="ef-land-plot"><svg viewBox="0 0 340 140" role="img" aria-label="Region locations">
        {points.filter(r=>!focus.has(String(r.id))&&Math.abs(px(r)-170)<170&&Math.abs(py(r)-70)<70).map(r=>
            <circle key={r.id} cx={px(r)} cy={py(r)} r="2" fill="currentColor" opacity=".3"><title>{r.name}</title></circle>)}
        {selected.map(r=><circle key={r.id} cx={px(r)} cy={py(r)} r={selected.length>30?3:5} fill="var(--ef-success,#8bd5ae)" stroke="#14181c"><title>{r.name}</title></circle>)}
    </svg><figcaption>Highlighted locations · {selected.length} of {ids.length} regions</figcaption></figure>;
}

export function NationalIdentity({target,world,form}){
    const [flags,display]=useState({}),[open,show]=useState(false);
    useEffect(()=>{let active=true;getNationFlags({force:true}).then(f=>{if(active)display(f);});return()=>{active=false;};},[target]);
    return <aside className="ef-record-card ef-land-stack">
        <div className="ef-record-actions"><ToolFlag image={flagFor(target,world,flags)} name={target}/><h3>{form.name||target}</h3></div>
        <div className="ef-land-sample" style={{borderColor:colourArray(form.color||"")?form.color:undefined}}>Capital · {form.capital||"Unset"}</div>
        <small>Country ID · {target}. Renaming keeps treaties and history linked.</small>
        <button type="button" onClick={()=>show(true)}>Change flag</button>
        <small>Flag changes are saved separately in the Flag Registry.</small>
        {open&&<GameFlagPicker isOpen polity={{polityKey:target,name:target}} world={world} onApplied={display} onClose={()=>show(false)}/>}
    </aside>;
}

function RecordList({title,items}){
    return <div className="ef-record-card"><h3>{title} · {items.length}</h3>
        <div className="ef-land-list">{items.map((s,i)=><div className="ef-record-rule" key={i}>{s}</div>)}</div></div>;
}

export function CountryLinks({target,world,navigateTool,page,api}){
    const [catalog,load]=useState(null),[error,report]=useState("");
    useEffect(()=>{let active=true;if(page==="territory")api.catalog(world).then(list=>{if(active)load(list);}).catch(e=>{if(active)report(e.message);});
        return()=>{active=false;};},[page,world,api]);
    if(page==="diplomacy"){
        const relations=(world.relations||[]).filter(r=>r.a===target||r.b===target).map(r=>[r.a===target?r.b:r.a,r.score,r.status].filter(x=>x!=null).join(" · "));
        const agreements=(world.agreements||[]).filter(r=>r.parties?.includes(target)).map(r=>[r.name||r.title||r.kind,r.parties.join(", "),r.status].filter(Boolean).join(" · "));
        const wars=(world.wars||[]).filter(w=>["active","ceasefire"].includes(w.status)&&[...w.sideA||[],...w.sideB||[]].includes(target)).map(w=>w.name||w.title||[w.sideA.join(", "),w.sideB.join(", ")].join(" / "));
        const subjects=gmPuppetRows(world).live.filter(r=>r.overlord===target||r.puppet===target).map(r=>r.overlord+" → "+r.puppet+" · "+puppetKindLabel(r.kind));
        return <div className="ef-records ef-land-inline">
            <div className="ef-record-line"><h3>{target}</h3><button type="button" onClick={()=>navigateTool("puppets",target)}>Manage puppet states</button></div>
            <div className="ef-land-fields">
                <RecordList title="Relations" items={relations}/><RecordList title="Agreements and treaties" items={agreements}/>
                <RecordList title="Current wars" items={wars}/><RecordList title="Overlords and subjects" items={subjects}/>
            </div>
        </div>;
    }
    if(!catalog)return <p>{error||"Loading regions…"}</p>;
    const rows=territoryRows(world,catalog).filter(r=>r.from===target||r.sovereign===target||r.claims.includes(target));
    return <div className="ef-records ef-land-inline">
        <div className="ef-record-line"><h3>Controlled regions · {rows.filter(r=>r.from===target).length}</h3>
            <div className="ef-record-actions">
                <button type="button" onClick={()=>navigateTool("annex-regions",target)}>Transfer regions here</button>
                <button type="button" onClick={()=>navigateTool("annex-country",target)}>Annex this country</button>
            </div>
        </div>
        <RegionPlot catalog={catalog} ids={rows.filter(r=>r.from===target).map(r=>r.id)}/>
        <div className="ef-land-list">{rows.map(r=><button type="button" key={r.id} onClick={()=>navigateTool("regions",r.id)}>
            {r.name} · {r.from||"Unclaimed"} {r.sovereign!==r.from?" · Sovereign "+r.sovereign:""} {r.claims.includes(target)?" · Claimed":""} →</button>)}</div>
    </div>;
}

export function RegionDetails({fields,choose,initial}){
    const [features,show]=useState(null);
    const opened=useRef(false);
    useEffect(()=>{if(initial&&!fields.id&&!opened.current){opened.current=true;choose(initial);}},[initial,fields.id,choose]);
    if(!fields.id)return null;
    const inspect=async()=>{
        if(features)return;
        try{
            const cities=fields.cityUrl?await readJson(fields.cityUrl,{force:true}):null;
            const places=(cities?.features||[]).map(f=>f.properties||{}).filter(p=>String(p.regionId??p.GID_1??"")===fields.id).map(p=>p.name||p.NAME);
            show([...new Set([...fields.places,...places].filter(Boolean))]);
        }catch{show(["Could not read the city layer."]);}
    };
    return <details onToggle={e=>{if(e.currentTarget.open)void inspect();}}>
        <summary>Location, places and neighbouring regions</summary>
        {fields.location&&<p>{fields.location}</p>}
        <small>Places linked by region ID</small>
        <p>{features?features.join(", ")||"No linked places.":"Loading…"}</p>
        <div className="ef-record-actions">{fields.neighbours?.map(r=><button type="button" key={r.id} onClick={()=>choose(r.id)}>{r.name}</button>)}
            {!fields.neighbours?.length&&<small>No neighbouring regions recorded.</small>}</div>
    </details>;
}
