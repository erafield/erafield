import {useEffect,useRef,useState,useSyncExternalStore} from "react";
import {getNativeWorkshopPresentation,getWorkshopAccountScope} from "../../runtime/erafieldNativeWorkshopPresentation.js";
const categories=["historical","alternate-history","fictional","modern-day"];
const emptyState=Object.freeze({busy:false,pending:null}),empty=()=>emptyState,noop=()=>()=>{};
export default function ListingEditor({controller,row,onBack,onSaved}){
 const api=getNativeWorkshopPresentation(controller),activity=useSyncExternalStore(api?.subscribe??noop,api?.getSnapshot??empty,api?.getSnapshot??empty);
 const [data,setData]=useState(null),[tags,setTags]=useState(""),[mode,setMode]=useState("keep"),[replacement,setReplacement]=useState(null),[rights,setRights]=useState(false),[message,setMessage]=useState(""),[processing,setProcessing]=useState(false),[loading,setLoading]=useState(false);
 const live=useRef(true),scope=getWorkshopAccountScope(controller),scopeRef=useRef(scope),seq=useRef(0);
 useEffect(()=>{live.current=true;return()=>{live.current=false;seq.current++;};},[]);
 const current=()=>live.current&&getWorkshopAccountScope(controller)===scopeRef.current;
 async function load(){if(!api||!current())return;setLoading(true);const r=await api.action({operation:"ownListing",scenarioId:row.scenarioId,versionId:row.versionId});if(!current())return;setLoading(false);if(r.phase==="accepted"){setData(r.value);setTags(r.value.tags.join(", "));setMode("keep");setReplacement(null);setRights(false);setMessage("");}else setMessage("Could not load this listing. Try again.");}
 useEffect(()=>{void load();},[]);
 async function choose(file){const n=++seq.current;setReplacement(null);setRights(false);if(!file)return;setProcessing(true);try{
  if(!["image/jpeg","image/png","image/webp"].includes(file.type)||file.size>8_000_000)throw Error();
  const bitmap=await createImageBitmap(file);let base64=null;
  try{if(bitmap.width*bitmap.height>8_000_000)throw Error();const scale=Math.min(1,640/bitmap.width,480/bitmap.height);const canvas=document.createElement("canvas");canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));const ctx=canvas.getContext("2d");ctx.fillStyle="#142629";ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);for(const q of [.82,.68,.5,.3]){const candidate=canvas.toDataURL("image/jpeg",q).split(",")[1];if(candidate?.length<=85332){base64=candidate;break;}}}finally{bitmap.close();}
  if(!base64)throw Error();if(current()&&seq.current===n){setReplacement(base64);setMode("replace");setMessage("");}
 }catch{if(current()&&seq.current===n)setMessage("Choose a supported image under 8 MB (PNG, JPEG or WebP).");}finally{if(current()&&seq.current===n)setProcessing(false);}}
 const locked=activity.busy||!!activity.pending||processing||loading;
 async function save(e){e.preventDefault();if(!data||locked||!current())return;
 const normalized=[...new Set(tags.split(",").map(x=>x.trim().toLowerCase().replace(/ +/g,"-")).filter(Boolean))];if(normalized.length>10||normalized.some(x=>x.length<2||x.length>32||!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(x))){setMessage("Use up to 10 tags, each 2–32 letters, numbers or hyphen-separated words.");return;}
 if(mode==="replace"&&(!rights||!replacement))return;
 const r=await api.action({operation:"editListing",requestId:crypto.randomUUID(),scenarioId:data.scenarioId,versionId:data.versionId,visibilityRevision:data.visibilityRevision,metadataRevision:data.metadataRevision,title:data.title.trim(),description:data.description.trim(),categories:data.categories,tags:normalized,coverMode:mode,coverBase64:mode==="replace"?replacement:null,rightsAcknowledged:true});
 if(!current())return;if(r.phase==="accepted")onSaved();else setMessage(r.phase==="outcome_unknown"?"Save not confirmed. Use the operation status controls before retrying.":r.code==="STALE_PUBLICATION_POINTER"?"The listing changed. Reload it before saving.":"Could not save your listing. Check the details and try again.");
 }
 const preview=mode==="replace"?replacement:mode==="keep"?data?.cover?.base64:null;
 return <section className="ef-panel ef-community-section"><header className="ef-discovery-shelf-heading"><div><span className="ef-landing-kicker">Creator Studio</span><h2 className="ef-heading">Edit listing</h2><p>Change the presentation of this scenario without publishing another playable version.</p></div><button className="ef-button" disabled={activity.busy} onClick={onBack}>Back to publications</button></header>
 {!data?<button className="ef-button" disabled={locked} onClick={()=>void load()}>{loading?"Loading…":"Load listing"}</button>:<form className="ef-community-section" onSubmit={save}>
 <div className="ef-workshop-project-cover">{preview?<img src={"data:image/jpeg;base64,"+preview} alt="Listing cover preview"/>:<p>No cover artwork selected.</p>}</div>
 <fieldset disabled={locked}><legend>Cover artwork</legend><label>Choose a new cover<input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>void choose(e.target.files?.[0])}/></label>
 <div className="ef-community-actions"><button type="button" className="ef-button" onClick={()=>{seq.current++;setProcessing(false);setMode("keep");setReplacement(null);setRights(false);}}>Keep existing</button><button type="button" className="ef-button" onClick={()=>{seq.current++;setProcessing(false);setMode("remove");setReplacement(null);setRights(false);}}>Remove cover</button></div>
 {mode==="replace"&&<label><input type="checkbox" checked={rights} onChange={e=>setRights(e.target.checked)}/> I have the right to publish this artwork.</label>}</fieldset>
 <label>Title<input className="ef-community-input" value={data.title} maxLength={512} required disabled={locked} onChange={e=>setData({...data,title:e.target.value})}/></label>
 <label>Description<textarea className="ef-community-input" value={data.description} maxLength={4000} disabled={locked} onChange={e=>setData({...data,description:e.target.value})}/></label>
 <fieldset disabled={locked}><legend>Categories</legend>{categories.map(c=><label key={c}><input type="checkbox" checked={data.categories.includes(c)} onChange={e=>setData({...data,categories:e.target.checked?[...data.categories,c]:data.categories.filter(x=>x!==c)})}/>{c.replaceAll("-"," ")}</label>)}</fieldset>
 <label>Tags (comma-separated)<input className="ef-community-input" value={tags} disabled={locked} onChange={e=>setTags(e.target.value)}/></label>
 <div className="ef-community-actions"><button className="ef-button" type="button" disabled={locked} onClick={()=>void load()}>Reload listing</button><button className="ef-button" data-variant="primary" type="submit" disabled={locked||!data.title.trim()||mode==="replace"&&(!rights||!replacement)}>Save listing</button></div></form>}
 {message&&<p role="status">{message}</p>}</section>;
}
