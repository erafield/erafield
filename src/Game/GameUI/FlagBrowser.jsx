import {CommunityIndicators,PublicationActions} from "./ErafieldCommunityAdministration.jsx";
import PublishFlag from "./PublishFlag.jsx";
import { flagActions } from "../../runtime/web/browserServices.js";
import React,{useEffect,useRef,useState} from "react";
import {parsePublicCatalogueTarget,readPublicCatalogueResponse} from "../../../server/erafieldPublicCatalogueContract.js";
import {communityBrowseCache} from "../../runtime/communityBrowseCache.js";
import {communityFlagImages} from "../../runtime/communityFlagImages.js";

import {flagQuery,uses,ideologies,governments,classifications,label} from "./flagCountries.js";
import FlagCountryPicker,{Options} from "./FlagCountryPicker.jsx";

// Retry only idempotent catalogue reads.
async function read(url,accept,signal){
  const get=()=>fetch(url,{method:"GET",credentials:"omit",cache:"no-store",redirect:"error",headers:{Accept:accept},
    signal:AbortSignal.any([signal,AbortSignal.timeout(15000)])});
  const response=await get();
  if(response.status!==503||signal.aborted)return response;
  await response.body?.cancel();
  await new Promise(resolve=>setTimeout(resolve,750));
  signal.throwIfAborted();
  return get();
}

export default function FlagBrowser({onSave,onPick,verified,disabled,username}) {
  const [filters,set]=useState({}),[rows,setRows]=useState([]),[status,message]=useState("");
  const [basic,legacy]=useState(false),[selected,show]=useState(null),[page,turn]=useState(0);
  const [failedSearch,setFailedSearch]=useState(false);
  const [applied,apply]=useState({}),[rating,rate]=useState(false);
  const controller=useRef(null);
  const input=k=>({value:filters[k]||"",onChange:e=>set({...filters,[k]:e.target.value})});
  async function search(criteria,n=0,refresh=true){
    setFailedSearch(false);show(null);turn(n);set(criteria);apply(criteria);
    const {polity,...rest}=criteria;
    const params={...rest,country:polity?.key,q:rest.q?.trim(),tag:rest.tag?.trim().toLowerCase()};
    controller.current?.abort();
    const current=controller.current=new AbortController();
    setRows([]);message("Searching community flags...");
    try {
      const path=flagQuery(params,n);
      const load=async signal=>{
        let raw=path,target=parsePublicCatalogueTarget(raw);
        let response=await read(raw,"application/json",signal);
        const basic=[400,404,422].includes(response.status);
        if(basic){
          signal.throwIfAborted();
          if(n||Object.keys(params).some(k=>k!=="q"&&params[k]))return {basic};
          raw="/v1/flags?limit=12"+(params.q?"&q="+encodeURIComponent(params.q):"");
          target=parsePublicCatalogueTarget(raw);response=await read(raw,"application/json",signal);
        }
        const {items}=await readPublicCatalogueResponse(response,location.origin+raw,target);
        return {items,basic};
      };
      const {items,basic}=path===flagQuery({},0)
        ?await communityBrowseCache.read(location.origin+path,current.signal,load,{refresh})
        :await load(current.signal);
      if(current.signal.aborted)return;
      legacy(basic);
      if(!items){message("These filters need a newer catalogue. Reset filters to use basic search.");return;}
      message(items.length?"":"No matching community flags.");
      setRows(items);

    }catch{if(!current.signal.aborted){setFailedSearch(true);message("Community flags are unavailable. My flags and the designer work offline.");}}
  }
  useEffect(()=>{search({},0,false);return()=>controller.current?.abort();},[]);
  const activity=verified&&!basic&&flagActions()?.activity;
  async function vote(row,stars){
    if(rating)return;
    const request=controller.current;
    rate(true);
    try{
      const result=await activity(row.flagId,"rate",stars);
      if(result?.phase!=="committed")throw Error();
      communityBrowseCache.clear();
      if(request===controller.current)message("Rating saved. Search again to refresh the average.");
    }catch{if(request===controller.current)message("Unable to rate this flag. You cannot rate your own work.");}
    finally{rate(false);}
  }
  async function save(row){
    try{
      await onSave({name:row.title,author:row.creatorUsername,dataUrl:row.dataUrl,
        source:{community:true,flagId:row.flagId,attribution:row.attribution,sourceReference:row.sourceReference,
          licenseReference:row.licenseReference,context:row.context}});
    }catch{message("Could not save this flag.");return;}
    if(activity){try{await activity(row.flagId,"save");}catch{/* The local copy is independent of the count. */}}
  }
  const [checking,setChecking]=useState(false);
  const using=useRef(false);
  async function checkPublication(row,pick){
    if(using.current||disabled)return;
    const {signal}=controller.current;
    using.current=true;setChecking(true);message("Checking publication…");
    try{
      // The preview may be a memory or disk hit. Revalidate the exact image
      // before passing a copy into the editor or personal library.
      await communityFlagImages().originalBase64(row,signal);
      signal.throwIfAborted();message("");
      if(pick)await onPick(row.dataUrl,row.title);
      else await save(row);
    }catch{if(!signal.aborted)message("Could not verify this flag. Refresh the catalogue.");}
    finally{using.current=false;setChecking(false);}
  }
  const refresh=()=>{communityBrowseCache.clear();return search(applied,page);};
  const refine=(key,value)=>search({...applied,[key]:value});
  return <>
    <form className="fs-tools fs-search" onSubmit={e=>{e.preventDefault();search(filters);}}>
      <div className="fs-actions fs-wide">
        <input style={{flex:3}} aria-label="Find community flags" type="search" maxLength={100} {...input("q")}
          placeholder="Search flags, countries and aliases"/>
        <select aria-label="Sort flags" {...input("sort")}>
          <option value="">Newest</option><option value="popular">Most popular</option>
          <option value="downloads">Most saved</option><option value="rating">Highest rated</option>
        </select>
        <button type="submit" className="fs-primary">Search</button>
        <button type="button" onClick={()=>search({})}>Reset</button>
        {verified&&username&&!onPick&&<button type="button" aria-pressed={!!filters.creator}
          onClick={()=>search(filters.creator?{}:{creator:username})}>My publications</button>}
      </div>
      <FlagCountryPicker selected={filters.polity?[filters.polity]:[]} onChange={([polity])=>set({...filters,polity})}/>
      <label>Ideology<select {...input("ideology")}><Options values={ideologies} empty="Any ideology"/></select></label>
      <label>Government<select {...input("government")}><Options values={governments} empty="Any government"/></select></label>
      <label>Setting<select {...input("classification")}><Options values={classifications} empty="Any setting"/></select></label>
      <label>Use<select {...input("type")}><Options values={uses} empty="Any use"/></select></label>
      <label>Year<input type="number" min="1" max="9999" placeholder="Any year" {...input("year")}/></label>
      <label>Tag<input placeholder="e.g. tricolour" maxLength={32} pattern="[a-zA-Z0-9]+(-[a-zA-Z0-9]+)*" minLength={2} {...input("tag")}/></label>
    </form>
    {basic&&<small>Basic catalogue connected. Advanced filters and ratings require an updated server.</small>}
    <p role="status">{status}</p>
    {failedSearch&&<button type="button" onClick={()=>search(applied,page)}>Retry search</button>}
    <div className="fs-gallery fs-community">{rows.filter(row=>!selected||selected===row.flagId).map(row=>{
      return <FlagCard key={row.flagId+"."+row.assetSha256} item={row}
        owner={!!(verified&&username===row.creatorUsername&&!onPick&&flagActions()?.publish)} refresh={refresh}
        {...{selected,show,message,basic,refine,activity,rating,vote}}
        disabled={disabled||checking} save={item=>checkPublication(item,false)}
        onPick={onPick?item=>checkPublication(item,true):null}/>;
    })}</div>
    {!selected&&!basic&&(page>0||rows.length===12)&&<div className="fs-actions">
      <button type="button" disabled={!page} onClick={()=>search(applied,page-1)}>Previous</button>
      Page {page+1}
      <button type="button" disabled={rows.length<12||page>=9999} onClick={()=>search(applied,page+1)}>Next</button>
    </div>}
  </>;
}

function FlagCard({item,owner,refresh,selected,show,message,basic,refine,activity,rating,disabled,vote,save,onPick}){
  const [removing,remove]=useState(false),[editing,edit]=useState(false);
  async function withdraw(){
    if(removing||editing||disabled)return;
    remove(true);
    try{
      const result=await flagActions().publish({action:"withdraw",flagId:item.flagId});
      if(result?.phase==="committed")refresh();
      else if(result?.phase!=="cancelled")message("Could not unpublish. Check the listing and try again.");
    }catch{message("Could not confirm removal. Refresh the listing.");}
    finally{remove(false);}
  }
  const store=communityFlagImages(),ref=useRef(null);
  const [dataUrl,ready]=useState(()=>store.peek(item)),[failed,fail]=useState(false),[attempt,retry]=useState(0);
  useEffect(()=>{
    if(dataUrl)return;
    const controller=new AbortController();
    const load=()=>store.read(item,controller.signal).then(value=>{
      if(!controller.signal.aborted){if(value)ready(value);else fail(true);}
    });
    let observer;
    if(selected||attempt||typeof IntersectionObserver!=="function")load();
    else{
      observer=new IntersectionObserver(entries=>{
        if(entries.some(entry=>entry.isIntersecting)){observer.disconnect();load();}
      },{rootMargin:"200px"});
      observer.observe(ref.current);
    }
    return ()=>{observer?.disconnect();controller.abort();};
  },[store,item,attempt,dataUrl,selected]);
  const row={...item,dataUrl},c=row.context;
      return <article ref={ref} className={selected?"fs-wide fs-detail":""}>
        {selected&&<button type="button" onClick={()=>{show(null);message("");}}>Back to results</button>}
        <button type="button" className="fs-flag-card" onClick={()=>show(row.flagId)}>
          {row.dataUrl?<img src={row.dataUrl} alt={row.title}/>:
            <small className="fs-image-state">{failed?"Image unavailable":"Loading flag..."}</small>}
          <span data-no-translate="">{row.title}</span>
        </button>
        {failed&&<button type="button" onClick={()=>{fail(false);retry(n=>n+1);}}>Retry image</button>}
        <p data-no-translate="">{c?.countries.map(x=>x.name).join(", ")||row.subjectName} · {row.creatorUsername}</p><CommunityIndicators row={row}/>
        <p>{label(row.classification)} · {label(c?.usage||row.flagType)}</p>
        {!basic&&<p>{row.downloads} saves · {row.votes?row.score.toFixed(1)+" / 5 ("+row.votes+")":"Unrated"}</p>}
        {selected?<div>
          <p data-no-translate="">{c?.description}</p>
          <div className="fs-actions">
            {c?.countries.map(x=><button type="button" key={x.key} onClick={()=>refine("polity",x)}>{x.name}</button>)}
            {row.governmentKey&&<button type="button" onClick={()=>refine("government",row.governmentKey)}>{label(row.governmentKey)}</button>}
            {c?.ideologies.map(i=><button type="button" key={i} onClick={()=>refine("ideology",i)}>{label(i)}</button>)}
            {row.tags.map(t=><button type="button" key={t} onClick={()=>refine("tag",t)}>#{t}</button>)}
          </div>
          {!!c?.aliases.length&&<p>Also known as {c.aliases.join(", ")}</p>}
          {(row.validFromYear||row.validToYear)&&<p>{row.validFromYear||"..."} - {row.validToYear||"..."}</p>}
          <p>{row.attribution} · {row.sourceReference} · {row.licenseReference}</p>
          <PublicationActions row={row} own={owner} onRemoved={refresh}/>
          {activity&&!owner&&<div className="fs-options">Rate this flag
            {[1,2,3,4,5].map(n=><button type="button" disabled={rating||disabled} key={n} onClick={()=>vote(row,n)}>{n} ★</button>)}
          </div>}
          {owner&&<>
            <PublishFlag key={row.flagId} row={row} post={row} username={row.creatorUsername}
              onBusy={edit} disabled={disabled||removing} image={()=>store.originalBase64(row)} onPublished={refresh}/>
            <button type="button" onClick={withdraw} disabled={disabled||removing||editing}>Unpublish flag</button>
          </>}
        </div>:null}
        <div className="fs-actions fs-card-actions">
        {!selected&&<button type="button" onClick={()=>show(row.flagId)}>Details</button>}
        <button type="button" disabled={disabled||!row.dataUrl} onClick={()=>save(row)}>Save a copy</button>
        {onPick&&<button type="button" disabled={disabled||!row.dataUrl} onClick={()=>onPick(row)}>Preview flag</button>}
        </div>
      </article>;
}
