import React,{useEffect,useRef,useState} from "react";
import {parsePublicCatalogueTarget,readPublicCatalogueResponse,readFlagImage} from "../../../server/erafieldPublicCatalogueContract.js";
import {fileToFlagDataUrl} from "../../Editor/flagImage.js";

import {flagQuery,uses,ideologies,governments,classifications,label} from "./flagCountries.js";
import FlagCountryPicker,{Options} from "./FlagCountryPicker.jsx";

// Only idempotent public reads can retry. Each image gets its own deadline.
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

export default function FlagBrowser({onSave,onPick,verified,disabled}) {
  const [filters,set]=useState({}),[rows,setRows]=useState([]),[status,message]=useState("");
  const [basic,legacy]=useState(false),[selected,show]=useState(null),[page,turn]=useState(0);
  const [applied,apply]=useState({}),[rating,rate]=useState(false);
  const controller=useRef(null);
  const input=k=>({value:filters[k]||"",onChange:e=>set({...filters,[k]:e.target.value})});
  async function loadImage(row,signal){
    const patch=values=>{
      if(!signal.aborted)setRows(prev=>prev.map(r=>r.flagId===row.flagId?{...r,...values}:r));
    };
    if(row.unavailable)patch({unavailable:false});
    const path="/v1/flags/"+row.flagId+"/image";
    try{
      const response=await read(path,"image/png",signal);
      const bytes=await readFlagImage(response,location.origin+path,row);
      const dataUrl=await fileToFlagDataUrl(new Blob([bytes],{type:"image/png"}));
      patch({dataUrl});
    }catch{patch({unavailable:true});}
  }
  async function search(criteria,n=0){
    show(null);turn(n);set(criteria);apply(criteria);
    const {polity,...rest}=criteria;
    const params={...rest,country:polity?.key,q:rest.q?.trim(),tag:rest.tag?.trim().toLowerCase()};
    controller.current?.abort();
    const current=controller.current=new AbortController();
    setRows([]);message("Searching community flags...");
    try {
      let raw=flagQuery(params,n);
      let target=parsePublicCatalogueTarget(raw);
      let response=await read(raw,"application/json",current.signal);
      if([400,404,422].includes(response.status)){
        if(current.signal.aborted)return;
        legacy(true);
        if(n||Object.keys(params).some(k=>k!=="q"&&params[k])){
          message("These filters need a newer catalogue. Reset filters to use basic search.");return;
        }
        raw="/v1/flags?limit=12"+(params.q?"&q="+encodeURIComponent(params.q):"");
        target=parsePublicCatalogueTarget(raw);response=await read(raw,"application/json",current.signal);
      }else if(!current.signal.aborted)legacy(false);
      const {items}=await readPublicCatalogueResponse(response,location.origin+raw,target);
      if(current.signal.aborted)return;
      message(items.length?"":"No matching community flags.");
      setRows(items);
      // One request at a time leaves room for other catalogue reads.
      for(const row of items){
        if(current.signal.aborted)return;
        await loadImage(row,current.signal);
      }
    }catch{if(!current.signal.aborted)message("Community flags are unavailable. My flags and the designer work offline.");}
  }
  useEffect(()=>{search({});return()=>controller.current?.abort();},[]);
  const activity=verified&&!basic&&window.erafieldFlags?.activity;
  async function vote(row,stars){
    if(rating)return;
    const request=controller.current;
    rate(true);
    try{
      const result=await activity(row.flagId,"rate",stars);
      if(result?.phase!=="committed")throw Error();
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
    <div className="fs-gallery">{rows.filter(row=>!selected||selected===row.flagId).map(row=>{
      const c=row.context;
      return <article key={row.flagId} className={selected?"fs-wide fs-detail":""}>
        {selected&&<button type="button" onClick={()=>{show(null);message("");}}>Back to results</button>}
        <button type="button" className="fs-flag-card" onClick={()=>show(row.flagId)}>
          {row.dataUrl?<img src={row.dataUrl} alt=""/>:
            <small className="fs-image-state">{row.unavailable?"Image unavailable":"Loading flag..."}</small>}
          <span data-no-translate="">{row.title}</span>
        </button>
        {row.unavailable&&<button type="button" onClick={()=>loadImage(row,controller.current.signal)}>Retry image</button>}
        <p data-no-translate="">{c?.countries.map(x=>x.name).join(", ")||row.subjectName} · {row.creatorUsername}</p>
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
          {activity&&<div className="fs-options">Rate this flag
            {[1,2,3,4,5].map(n=><button type="button" disabled={rating||disabled} key={n} onClick={()=>vote(row,n)}>{n} ★</button>)}
          </div>}
        </div>:<button type="button" onClick={()=>show(row.flagId)}>Details</button>}
        <button type="button" disabled={disabled||!row.dataUrl} onClick={()=>save(row)}>Save a copy</button>
        {onPick&&<button type="button" disabled={disabled||!row.dataUrl} onClick={()=>onPick(row.dataUrl,row.title)}>Preview flag</button>}
      </article>;
    })}</div>
    {!selected&&!basic&&(page>0||rows.length===12)&&<div className="fs-actions">
      <button type="button" disabled={!page} onClick={()=>search(applied,page-1)}>Previous</button>
      Page {page+1}
      <button type="button" disabled={rows.length<12||page>=9999} onClick={()=>search(applied,page+1)}>Next</button>
    </div>}
  </>;
}
