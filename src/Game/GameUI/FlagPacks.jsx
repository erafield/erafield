import PublicFlagPacks from "./PublicFlagPacks.jsx";
import React,{useEffect,useRef,useState} from "react";
import {importPack,libraryCopy,listPacks,makePack,openPack,packLimit,packMember,writePack} from "../../runtime/flagPacks.js";
import {listFlags,saveFlag} from "../../runtime/flagLibrary.js";
import {saveTextToDisk} from "../../runtime/saveFile.js";
import {FLAG_ACCEPT,fileToFlagDataUrl} from "../../Editor/flagImage.js";
import {acceptFor} from "../../runtime/fileAccept.js";
import {templates,previewFlag,renderFlag} from "./flagArt.js";
import {bundledFlagUrl} from "../../runtime/countryFlags.js";

const key=flag=>flag.name+"\n"+flag.dataUrl;
const matches=(name,query)=>name.toLowerCase().includes(query.trim().toLowerCase());
function Credits({flag}){
 const line=[flag.author,flag.attribution,flag.sourceReference,flag.licenseReference].filter(Boolean).join(" · ");
 return line?<small data-no-translate="">{line}</small>:null;
}
export default function FlagPacks({onPick,disabled=false,manage=false,username}){
 const [community,setCommunity]=useState(false);
 const [index,setIndex]=useState(null),[current,setCurrent]=useState(null),[query,search]=useState("");
 const [editing,edit]=useState(false),[title,name]=useState(""),[members,select]=useState([]),[choices,options]=useState([]);
 const [error,warn]=useState(""),[notice,say]=useState(""),[busy,setBusy]=useState(false);
 const file=useRef(null),images=useRef(null),locked=useRef(false);
 useEffect(()=>{
  let live=true;
  listPacks().then(rows=>{if(live)setIndex(rows);},()=>{if(live)warn("Flag pack storage is unavailable on this device.");});
  return ()=>{live=false;};
 },[]);
 const blocked=busy||disabled;
 async function run(fn){
  if(disabled||locked.current)return;
  locked.current=true;setBusy(true);warn("");say("");
  try{await fn();}catch(e){warn(e.message||"Unable to open the pack.");}
  finally{locked.current=false;setBusy(false);}
 }
 function view(value){
  setCurrent(value);search("");edit(false);select([]);options([]);warn("");say("");
 }
 async function start(pack){
  const flags=await listFlags();
  search("");edit(true);name(pack?.title||"");select(pack?.flags||[]);
  options(flags);
 }
 async function store(){
  const pack=await makePack(title,members);
  const summary=await writePack(pack,current?.summary);
  setIndex(rows=>[summary,...rows.filter(row=>row.id!==summary.id)]);
  view({summary,pack});say("Pack saved on this device.");
 }
 async function remove(){
  if(!window.confirm("Delete this pack? My flags, maps and campaigns will keep their own copies."))return;
  await writePack(null,current.summary);
  setIndex(rows=>rows.filter(row=>row.id!==current.summary.id));view(null);
 }
 const filter=placeholder=><input type="search" aria-label={placeholder} placeholder={placeholder} value={query} onChange={e=>search(e.target.value)}/>;
 const alerts=<>{error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}</>;
 if(editing){
  const chosen=new Set(members.map(key));
  const available=choices.filter(f=>matches(f.name,query)&&!chosen.has(key(f)));
  const national=templates.slice(0,-1).filter(f=>matches(f.name,query));
  async function addFiles(files){
   if(members.length+files.length>packLimit)throw Error("Choose up to 128 flags per pack.");
   if(files.some(f=>!f.size||f.size>8*1024*1024)||files.reduce((n,f)=>n+f.size,0)>64*1024*1024)
    throw Error("Choose images up to 8 MB each and 64 MB in total.");
   const additions=[];
   for(const file of files){
    const dataUrl=await fileToFlagDataUrl(file);
    const flag=packMember({name:file.name.replace(/\.[^.]+$/,"").slice(0,80)||"Flag",dataUrl});
    if(!chosen.has(key(flag))){chosen.add(key(flag));additions.push(flag);}
   }
   select([...members,...additions]);
   say("Added "+additions.length+" of "+files.length+" images.");
  }
  const add=flag=>{
   if(chosen.has(key(flag)))throw Error("This flag is already in your pack.");
   select([...members,flag]);
  };
  return <section className="fs-pack">
   <div className="fs-tools">
    <div className="fs-actions">
     <label>Pack name<input maxLength={80} placeholder="e.g. Baltic states, 1918" value={title} onChange={e=>name(e.target.value)}/></label>
     <strong>{members.length} / {packLimit}</strong>
     <button type="button" className="fs-primary" disabled={blocked||!title.trim()||!members.length} onClick={()=>run(store)}>{busy?"Preparing flags...":"Save pack"}</button>
     <button type="button" disabled={blocked} onClick={()=>view(current)}>Cancel</button>
    </div>
    <p>Click a selected flag to remove it. The first four appear on the cover.</p>
    <div className="fs-pack-grid">{members.map((f,i)=><button type="button" key={i} disabled={blocked}
      onClick={()=>select(members.filter((_,n)=>n!==i))} aria-label={"Remove "+f.name}>
     <img src={f.dataUrl} alt=""/><span data-no-translate="">{f.name} ×</span>
    </button>)}</div>
    {alerts}
   </div>
   <div className="fs-actions">
    {filter("Find flags to add")}
    <button type="button" disabled={blocked||members.length>=packLimit} onClick={()=>images.current.click()}>Add images</button>
    <input type="file" ref={images} hidden multiple accept={acceptFor(FLAG_ACCEPT)} onChange={e=>{
     const files=Array.from(e.target.files||[]);e.target.value="";
     if(files.length)run(()=>addFiles(files));
    }}/>
   </div>
   <div className="fs-actions">
    <h3>My flags</h3>
    {!!available.length&&<button type="button" disabled={blocked||members.length+available.length>packLimit}
      onClick={()=>run(()=>select([...members,...available.map(packMember)]))}>Add all shown ({available.length})</button>}
   </div>
   {!available.length&&<p>Save community flags to My flags to include them here.</p>}
   <div className="fs-pack-grid">{available.map(f=><button type="button" key={f.id} disabled={blocked||members.length>=packLimit}
     onClick={()=>run(()=>add(packMember(f)))}>
     <img loading="lazy" src={f.dataUrl} alt=""/><span data-no-translate="">{f.name}</span>
   </button>)}</div>
   <h3>National templates</h3>
   <div className="fs-pack-grid">{national.map(f=><button type="button" key={f.name} disabled={blocked||members.length>=packLimit}
     onClick={()=>run(async()=>add(packMember({name:f.name,dataUrl:await renderFlag(f.design)})))}>
     <img loading="lazy" src={bundledFlagUrl(previewFlag(f.design))} alt=""/><span>{f.name}</span>
   </button>)}</div>
  </section>;
 }
 if(!current){
  const tabs=<div className="fs-actions fs-pack-tabs">
   <button type="button" disabled={blocked} aria-pressed={!community} onClick={()=>setCommunity(false)}>On this device</button>
   <button type="button" disabled={blocked} aria-pressed={community} onClick={()=>setCommunity(true)}>Community packs</button>
  </div>;
  if(community)return <>{tabs}<PublicFlagPacks key={username} username={manage?username:null} onPick={onPick} disabled={disabled}
   onStored={summary=>{setIndex(rows=>[summary,...(rows||[])]);setCommunity(false);search("");say("Pack saved on this device.");}}/></>;
  const rows=index?.filter(row=>matches(row.title,query));
  return <section className="fs-pack">
   <div className="fs-actions">
    {tabs}
    {filter("Search flag packs")}
    {manage&&<>
     <button type="button" className="fs-primary" disabled={blocked||!index} onClick={()=>run(()=>start(null))}>Create pack</button>
     <button type="button" disabled={blocked||!index} onClick={()=>file.current.click()}>Import pack</button>
     <input type="file" ref={file} hidden accept={acceptFor(".json")} onChange={e=>{
      const source=e.target.files?.[0];e.target.value="";
      if(source)run(async()=>{await start(await importPack(source));say("Review these flags and save to keep a new copy.");});
     }}/>
    </>}
   </div>
   {alerts}
   {!index&&!error&&<p>Loading packs...</p>}
   {index&&!index.length&&<p>{manage?"Collect flags from My flags and national templates. Share a pack as a file, with credits attached.":"Create or import packs in Community → Flags → Packs."}</p>}
   {!!index?.length&&!rows.length&&<p>No matching packs.</p>}
   <div className="fs-gallery">{rows?.map(row=><article key={row.id}>
    <button className="fs-flag-card" type="button" disabled={blocked} onClick={()=>run(async()=>view({summary:row,pack:await openPack(row)}))}>
     <span className="fs-pack-cover">{row.preview.map((url,i)=><img key={i} loading="lazy" src={url} alt=""/>)}</span>
     <span data-no-translate="">{row.title}</span>
    </button>
    <small>{row.count} {row.count===1?"flag":"flags"} · On this device</small>
   </article>)}</div>
  </section>;
 }
 const {pack}=current;
 const shown=pack.flags.filter(f=>matches(f.name,query));
 return <section className="fs-pack">
  <div className="fs-actions">
   <button type="button" disabled={blocked} onClick={()=>view(null)}>All packs</button>
   <h3 data-no-translate="">{pack.title}</h3>
   {manage&&<>
    <button type="button" disabled={blocked} onClick={()=>run(()=>start(pack))}>Edit pack</button>
    <button type="button" disabled={blocked} onClick={()=>run(()=>saveTextToDisk(JSON.stringify(pack),
      (pack.title.replace(/[^\p{L}\p{N} _-]/gu,"").trim()||"flags")+".flagpack.json"))}>Export pack</button>
    <button type="button" disabled={blocked} onClick={()=>run(remove)}>Delete pack</button>
   </>}
  </div>
  {alerts}
  {filter("Search this pack")}
  {!shown.length&&<p>No matching flags.</p>}
  <div className="fs-gallery">{shown.map((f,i)=><article key={i}>
    <img src={f.dataUrl} loading="lazy" alt={f.name}/><h3 data-no-translate="">{f.name}</h3>
    <Credits flag={f}/>
    <div className="fs-actions">
     {onPick&&<button type="button" className="fs-primary" disabled={blocked} onClick={()=>onPick(f.dataUrl,f.name)}>Use flag</button>}
     {manage&&<button type="button" disabled={blocked} onClick={()=>run(async()=>{
       const saved=await saveFlag(libraryCopy(f));say(saved.name+" is in My flags.");
     })}>Save to My flags</button>}
    </div>
  </article>)}</div>
 </section>;
}
