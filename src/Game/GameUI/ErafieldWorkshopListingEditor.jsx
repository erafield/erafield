import {useEffect,useRef,useState,useSyncExternalStore} from "react";
import {getNativeWorkshopPresentation,getWorkshopAccountScope} from "../../runtime/erafieldNativeWorkshopPresentation.js";
import {prepareWorkshopArtwork,workshopTags} from "../../runtime/erafieldWorkshopListingInput.js";
import {WorkshopListingFields,WorkshopCoverControls,WorkshopListingPreview} from "./ErafieldWorkshopListingForm.jsx";

const emptyState=Object.freeze({busy:false,pending:null}),empty=()=>emptyState,noop=()=>()=>{};
export default function ListingEditor({controller,row,onBack,onSaved}){
 const api=getNativeWorkshopPresentation(controller),activity=useSyncExternalStore(api?.subscribe??noop,api?.getSnapshot??empty,api?.getSnapshot??empty);
 const [data,setData]=useState(null),[tags,setTags]=useState(""),[mode,setMode]=useState("keep"),[replacement,setReplacement]=useState(null),[rights,setRights]=useState(false),[message,setMessage]=useState(""),[processing,setProcessing]=useState(false),[loading,setLoading]=useState(false);
 const live=useRef(true),scope=getWorkshopAccountScope(controller),scopeRef=useRef(scope),seq=useRef(0);
 useEffect(()=>{live.current=true;return()=>{live.current=false;seq.current++;};},[]);
 const current=()=>live.current&&getWorkshopAccountScope(controller)===scopeRef.current;
 async function load(){if(!api||!current())return;setLoading(true);const r=await api.action({operation:"ownListing",scenarioId:row.scenarioId,versionId:row.versionId});if(!current())return;setLoading(false);if(r.phase==="accepted"){setData(r.value);setTags(r.value.tags.join(", "));setMode("keep");setReplacement(null);setRights(false);setMessage("");}else setMessage("Could not load this listing. Try again.");}
 useEffect(()=>{void load();},[]);
 const locked=activity.busy||!!activity.pending||processing||loading,tagResult=workshopTags(tags);
 async function choose(file){
  if(locked||!file||!current())return;const n=++seq.current;setRights(false);setProcessing(true);setMessage("");
  try{const base64=await prepareWorkshopArtwork(file);if(current()&&seq.current===n){setReplacement(base64);setMode("replace");}}
  catch{if(current()&&seq.current===n)setMessage("Choose a supported image under 8 MB (PNG, JPEG or WebP).");}
  finally{if(current()&&seq.current===n)setProcessing(false);}
 }
 function resetCover(next){seq.current++;setMode(next);setReplacement(null);setRights(false);setMessage("");}
 async function save(e){
  e.preventDefault();if(!data||locked||!current()||!data.title.trim()||tagResult.error||mode==="replace"&&(!rights||!replacement))return;
  const r=await api.action({operation:"editListing",requestId:crypto.randomUUID(),scenarioId:data.scenarioId,versionId:data.versionId,visibilityRevision:data.visibilityRevision,metadataRevision:data.metadataRevision,title:data.title.trim(),description:data.description.trim(),categories:data.categories,tags:tagResult.tags,coverMode:mode,coverBase64:mode==="replace"?replacement:null,rightsAcknowledged:true});
  if(!current())return;if(r.phase==="accepted")onSaved();else setMessage(r.phase==="outcome_unknown"?"Save not confirmed. Return to My Workshop to check the original operation before retrying.":r.code==="STALE_PUBLICATION_POINTER"?"The listing changed. Reload it before saving.":"Could not save your listing. Check the details and try again.");
 }
 const cover=mode==="replace"?replacement:mode==="keep"?data?.cover?.base64:null;
 const update=(field,value)=>setData(prev=>({...prev,[field]:value}));
 return <section className="ef-creator-studio" aria-label="Edit listing">
  <header className="ef-ordinary-publisher-heading"><div><button type="button" className="ef-button" disabled={activity.busy} onClick={onBack}>Back to publications</button><h3 className="ef-heading">Edit listing</h3><p className="ef-caption">Change the listing without publishing another playable version.</p></div></header>
  {!data?<div className="ef-studio-stage"><p role="status">{loading?"Loading listing...":message||"Your listing is unavailable."}</p>{!loading&&<button type="button" className="ef-button" disabled={locked} onClick={()=>void load()}>Load listing</button>}</div>:
   <div className="ef-studio-workbench ef-listing-workbench">
    <form className="ef-creator-form ef-studio-stage" aria-label="Edit scenario listing" onSubmit={save}>
     <WorkshopListingFields title={data.title} description={data.description} chosen={data.categories} tags={tags} onTitle={v=>update("title",v)} onDescription={v=>update("description",v)} onCategories={v=>update("categories",v)} onTags={setTags} tagError={tagResult.error} disabled={locked}/>
     <WorkshopCoverControls disabled={locked} busy={processing} custom={mode==="replace"} hasCover={!!cover} mode={mode} restoreLabel="Keep existing" defaultStatus={data.cover?"Keeping existing artwork":"No cover artwork"} onChoose={choose} onRestore={()=>resetCover("keep")} onRemove={()=>resetCover("remove")} rights={rights} onRights={setRights}/>
     {message&&<p className="ef-workshop-feedback" role="status">{message}</p>}
     <footer className="ef-workshop-form-footer"><button className="ef-button" type="button" disabled={locked} onClick={()=>void load()}>Reload listing</button><button className="ef-button" data-variant="primary" type="submit" disabled={locked||!data.title.trim()||!!tagResult.error||mode==="replace"&&(!rights||!replacement)}>Save listing</button></footer>
    </form>
    <WorkshopListingPreview title={data.title} description={data.description} chosen={data.categories} tags={tagResult.error?[]:tagResult.tags} cover={cover?"data:image/jpeg;base64,"+cover:null} version={row.ordinal}/>
   </div>}
 </section>;
}
