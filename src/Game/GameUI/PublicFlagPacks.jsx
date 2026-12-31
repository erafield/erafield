import {CommunityIndicators,PublicationActions} from "./ErafieldCommunityAdministration.jsx";
import { flagActions } from "../../runtime/web/browserServices.js";
import React,{useEffect,useRef,useState} from "react";
import {communityFlagImages} from "../../runtime/communityFlagImages.js";
import {makePack,packMember,packLimit,writePack} from "../../runtime/flagPacks.js";
import {parsePublicCatalogueTarget,readPublicCatalogueResponse} from "../../../server/erafieldPublicCatalogueContract.js";
import {flagQuery} from "./flagCountries.js";

async function catalogue(filter,page,signal){
 const url=flagQuery(filter,page),target=parsePublicCatalogueTarget(url);
 const response=await fetch(url,{headers:{Accept:"application/json"},credentials:"omit",cache:"no-store",
  redirect:"error",signal:AbortSignal.any([signal,AbortSignal.timeout(15000)])});
 return (await readPublicCatalogueResponse(response,location.origin+url,target)).items;
}

function Tile({row,blocked,chosen,select}){
 const source=row.cover||row;
 const [img,set]=useState(null),[failed,fail]=useState(false),[attempt,retry]=useState(0);
 useEffect(()=>{
  const request=new AbortController();
  fail(false);set(null);
  communityFlagImages().read(source,request.signal).then(url=>{
   if(!request.signal.aborted){set(url);fail(!url);}
  });
  return ()=>request.abort();
 },[source,attempt]);
 return <article>
  <button type="button" className="fs-flag-card" disabled={blocked||(!img&&!row.cover&&chosen===undefined)}
   aria-pressed={chosen} onClick={()=>select(row,img)}>
   {img?<img src={img} alt=""/>:<small className="fs-image-state">{failed?"Image unavailable":"Loading flag..."}</small>}
   <span data-no-translate="">{chosen?"✓ ":""}{row.title}</span>
  </button>
  <small data-no-translate="">{row.creatorUsername}</small><CommunityIndicators row={row}/>
  {row.packId&&<small>{row.size} {row.size===1?"flag":"flags"}</small>}
  {failed&&<button type="button" onClick={()=>retry(n=>n+1)}>Retry image</button>}
 </article>;
}

export default function PublicFlagPacks({username,onPick,disabled,onStored}){
 const [pack,open]=useState(null),[creating,create]=useState(false),[chosen,choose]=useState([]);
 const [title,name]=useState(""),[page,turn]=useState(0),[rows,list]=useState([]);
 const [busy,working]=useState(false),[loading,load]=useState(true),[error,warn]=useState("");
 const [query,search]=useState(""),[term,find]=useState(""),[attempt,reload]=useState(0);
 const [notice,say]=useState(""),[preview,inspect]=useState(null);
 const task=useRef(null),submission=useRef(null);
 const manage=username&&flagActions()?.publish;
 useEffect(()=>()=>task.current?.abort(),[]);
 useEffect(()=>{
  const request=new AbortController();
  const filter=pack?{pack:pack.packId}:creating?{creator:username,q:term}:{packs:"1",q:term};
  load(true);list([]);warn("");
  catalogue(filter,page,request.signal).then(items=>{
   if(!request.signal.aborted)list(items);
  }).catch(()=>{if(!request.signal.aborted)warn("Community packs are unavailable. You can still use packs on this device.");})
   .finally(()=>{if(!request.signal.aborted)load(false);});
  return ()=>request.abort();
 },[pack,creating,username,term,page,attempt]);
 const blocked=busy||disabled;
 function navigate(next=null,make=false){
  inspect(null);open(next);create(make);choose([]);turn(0);name("");search("");find("");warn("");say("");list([]);
 }
 async function run(work){
  if(task.current||blocked)return;
  const controller=task.current=new AbortController();
  working(true);warn("");say("");
  try{await work(controller.signal);}
  catch(e){if(!controller.signal.aborted)warn(e.message||"Unable to complete this action.");}
  finally{task.current=null;working(false);}
 }
 async function submit(){
  const data=pack?{action:"withdraw-pack",packId:pack.packId}
   :{action:"publish-pack",title:title.trim(),flagIds:chosen.map(f=>f.flagId)};
  if(!pack){
   const key=JSON.stringify(data);
   if(submission.current?.key!==key)submission.current={key,id:crypto.randomUUID()};
   data.packId=submission.current.id;
  }
  const result=await flagActions().publish(data);
  if(result?.phase==="cancelled")return;
  if(result?.phase!=="committed")throw Error(result?.phase==="quota"?"Public pack limit reached.":"Could not confirm the change. Check your published flags and try again.");
  submission.current=null;navigate();say(pack?"Pack unpublished. The individual flags remain available.":"Pack published.");
 }
 async function download(signal){
  const flags=[],seen=new Set(),pages=[];
  for(let n=0;n<Math.ceil(pack.size/12);n++){
   const items=await catalogue({pack:pack.packId},n,signal);
   pages.push(items);
   for(const row of items){
    if(seen.has(row.flagId)||row.creatorId!==pack.creatorId)throw Error("This pack changed. Please reopen it.");
    seen.add(row.flagId);
    say("Saving flags… "+(flags.length+1)+" / "+pack.size);
    const dataUrl=await communityFlagImages().read(row,signal);
    if(!dataUrl)throw Error("A flag could not be loaded. No partial pack was saved.");
    flags.push(packMember({name:Array.from(row.title).slice(0,80).join(""),author:row.creatorUsername,dataUrl,
     source:{flagId:row.flagId,attribution:row.attribution,sourceReference:row.sourceReference,licenseReference:row.licenseReference}}));
   }
  }
  if(flags.length!==pack.size)throw Error("This pack changed. Please reopen it.");
  const snapshot=await makePack(pack.title,flags);
  // A member or pack may have been withdrawn during a long download.
  // Recheck the ordered public manifest before writing any local record.
  for(let n=0;n<pages.length;n++)await checkMembers(pages[n],n,signal);
  signal.throwIfAborted();
  const summary=await writePack(snapshot);
  if(!signal.aborted)onStored(summary);
 }
 async function checkMembers(expected,n,signal){
  const current=await catalogue({pack:pack.packId},n,signal);
  if(current.length!==expected.length||current.some((x,i)=>x.flagId!==expected[i].flagId||
    x.creatorId!==pack.creatorId||x.assetSha256!==expected[i].assetSha256))
   throw Error("This pack changed. Please reopen it.");
 }
 function select(row,img){
  if(creating){
   if(chosen.some(x=>x.flagId===row.flagId))choose(chosen.filter(x=>x.flagId!==row.flagId));
   else if(chosen.length<packLimit)choose([...chosen,row]);
   else warn("Choose up to 128 flags.");
  }else if(!pack)navigate(row);
  else void run(async signal=>{
   await checkMembers(rows,page,signal);
   signal.throwIfAborted();
   if(onPick)onPick(img,row.title);
   else inspect({...row,img});
  });
 }
 return <section className="fs-pack">
  <div className="fs-actions">
   {(creating||pack)&&<button type="button" disabled={blocked} onClick={()=>navigate()}>All community packs</button>}
   {pack?<><h3 data-no-translate="">{pack.title}</h3><span data-no-translate="">{pack.creatorUsername}</span><CommunityIndicators row={pack}/>
    <button type="button" className="fs-primary" disabled={blocked||loading||!rows.length} onClick={()=>run(download)}>Save pack</button>
    {manage&&username===pack.creatorUsername&&<button type="button" disabled={blocked} onClick={()=>run(submit)}>Unpublish pack</button>}
   </>:<>
    <form className="fs-actions" onSubmit={e=>{e.preventDefault();turn(0);find(query.trim());}}>
     <input type="search" aria-label="Search" maxLength={100} value={query} onChange={e=>search(e.target.value)}
      placeholder={creating?"Find your published flags":"Search community packs"}/>
     <button disabled={blocked}>Search</button>
    </form>
    {manage&&!creating&&<button className="fs-primary" type="button" disabled={blocked} onClick={()=>navigate(null,true)}>Create public pack</button>}
   </>}
  </div>
  {pack&&!preview&&<PublicationActions key={pack.packId} row={pack} onRemoved={()=>navigate()}/>}
  {creating&&<div className="fs-tools">
   <p>Choose your published flags in order. The first flag becomes the cover.</p>
   <div className="fs-actions">
    <label>Pack name<input value={title} maxLength={80} onChange={e=>name(e.target.value)}/></label>
    <strong>{chosen.length} / {packLimit}</strong>
    <button type="button" className="fs-primary" disabled={blocked||!chosen.length||!title.trim()} onClick={()=>run(submit)}>Review pack</button>
   </div>
   <div className="fs-actions">{chosen.map(row=><button type="button" disabled={blocked} key={row.flagId}
     onClick={()=>select(row)} data-no-translate="">{row.title} ×</button>)}</div>
  </div>}
  {error?<p role="alert">{error} <button type="button" disabled={blocked} onClick={()=>reload(v=>v+1)}>Retry</button></p>:
    <p role="status">{loading?"Loading…":notice||(!rows.length?(creating?"Publish a flag from My flags to include it here.":"No results."):"")}</p>}
  {preview&&<article className="fs-detail">
   <button type="button" onClick={()=>inspect(null)}>Back to pack</button>
   <h3 data-no-translate="">{preview.title}</h3>
   <span data-no-translate="">{preview.creatorUsername}</span><CommunityIndicators row={preview}/>
   <PublicationActions key={preview.flagId} row={preview} onRemoved={()=>navigate()}/>
   <img alt={preview.title} src={preview.img} style={{height:"min(36vh,20rem)"}}/>
   <p data-no-translate="">{preview.context?.description}</p>
   <small data-no-translate="">{preview.attribution} · {preview.licenseReference}</small>
  </article>}
  {pack&&onPick&&<p>Choose a flag to preview it.</p>}
  <div className="fs-gallery" hidden={!!preview} style={preview?{display:"none"}:undefined}>{rows.map(row=><Tile key={row.packId||row.flagId} row={row}
    blocked={blocked} chosen={creating?chosen.some(x=>x.flagId===row.flagId):undefined} select={select}/>)}</div>
  {!preview&&(page>0||rows.length===12)&&<div className="fs-actions">
   <button type="button" disabled={blocked||loading||!page} onClick={()=>turn(page-1)}>Previous</button>
   Page {page+1}
   <button type="button" disabled={blocked||loading||rows.length<12||page>=9999} onClick={()=>turn(page+1)}>Next</button>
  </div>}
 </section>;
}
