// Ordinary Creator Studio. Native capture, consent, ownership, durability and
// publication remain authoritative. The renderer never receives archive bytes.
import {useEffect,useRef,useState} from "react";
import {formatCommunityBytes} from "../../runtime/erafieldCommunityWorkbench.js";
import {workshopTags,prepareWorkshopArtwork} from "../../runtime/erafieldWorkshopListingInput.js";
import {creatorLocalPresentation} from "../../runtime/erafieldCreatorPresentation.js";
import {readCreatorListings,updateListingFields} from "../../runtime/erafieldCreatorListingDetails.js";

const categories=[["historical","Historical"],["alternate-history","Alternate history"],["fictional","Fictional"],["modern-day","Modern day"]];
const steps=["Choose scenario","Listing details","Review & publish"];
const Btn=({children,...props})=><button type="button" className="ef-button" {...props}>{children}</button>;
function Preview({title,description,chosen,tags,cover,version}){
 return <aside className="ef-studio-preview"><span className="ef-caption">Workshop preview</span><article className="ef-workshop-project"><div className="ef-workshop-project-cover">{cover?<img src={cover} alt="Selected scenario cover preview"/>:<><svg viewBox="0 0 240 110" aria-hidden="true"><g fill="none" stroke="currentColor" opacity=".23"><circle cx="120" cy="55" r="44"/><ellipse cx="120" cy="55" rx="22" ry="44"/><path d="M76 55h88M120 11v88M90 24l60 62M90 86l60-62"/></g></svg><span className="ef-caption">No cover preview available</span></>}<span className="ef-workshop-version-badge">v{version}</span></div><div className="ef-workshop-project-copy"><span className="ef-caption">{chosen.map(x=>categories.find(c=>c[0]===x)?.[1]).join(" · ")||"Scenario"}</span><h4 className="ef-heading" data-no-translate>{title||"Untitled scenario"}</h4><p className="ef-workshop-card-excerpt" data-no-translate>{description||"Your description will appear here."}</p><div className="ef-workshop-tags">{tags.map(t=><span key={t} data-no-translate>{t}</span>)}</div></div></article><p className="ef-caption">Preview of your listing details. Published artwork is optimized for the Workshop.</p></aside>;
}
export default function OrdinaryWorkshopPublication({model,actions,localScenarios=[],target=null,onBack=()=>{},recoveryOnly=false}){
 const [step,setStep]=useState(0),[title,setTitle]=useState(target?.title??""),[description,setDescription]=useState(""),[chosen,setChosen]=useState([]),[tags,setTags]=useState(""),[localId,setLocalId]=useState(""),[rights,setRights]=useState(false),[preview,setPreview]=useState(null);
 const [artwork,setArtwork]=useState(null),[artworkBusy,setArtworkBusy]=useState(false),artworkSequence=useRef(0);
 const [metadata,setMetadata]=useState(target?"loading":"ready"),[reload,setReload]=useState(0),[error,setError]=useState(""),[working,setWorking]=useState(false),busy=useRef(false),active=useRef(false);
 useEffect(()=>{active.current=true;return()=>{active.current=false;artworkSequence.current++;};},[]);
 useEffect(()=>{
  if(!target)return;
  const abort=new AbortController();setMetadata("loading");
  void readCreatorListings(target,{signal:abort.signal}).then(rows=>{
   if(abort.signal.aborted)return;
   const fields=updateListingFields(target,rows.find(r=>r.scenarioId===target.scenarioId&&r.versionId===target.versionId));
   if(!fields){setMetadata("unavailable");return;}
   setTitle(fields.title);setDescription(fields.description);setChosen(fields.categories);setTags(fields.tags);setMetadata("ready");
  }).catch(()=>{if(!abort.signal.aborted)setMetadata("unavailable");});
  return()=>abort.abort();
 },[target,reload]);
 const source=model.source,tagResult=workshopTags(tags),targetCurrent=!target||model.creations?.some(r=>r.scenarioId===target.scenarioId&&r.versionId===target.versionId&&r.visibility==="published");
 const locked=artworkBusy||working||model.busy||model.privateBlocked||!!model.pending;
 const validDetails=metadata==="ready"&&!!title.trim()&&!tagResult.error&&targetCurrent;
 const run=async(fn,retry=false)=>{if(working||model.busy||model.privateBlocked||(!retry&&model.pending)||busy.current)return;busy.current=true;setWorking(true);setError("");try{await fn();}catch{if(active.current)setError("Something went wrong. Please try again.");}finally{busy.current=false;if(active.current)setWorking(false);}};
 function choose(pick,id=null){void run(async()=>{const r=await pick();if(!active.current)return;if(r?.phase==="selected"){artworkSequence.current++;setArtwork(null);if(!target)setTitle(r.title??"");setRights(false);setPreview(r.coverPreview?.mediaType==="image/jpeg"&&r.coverPreview.base64?"data:image/jpeg;base64,"+r.coverPreview.base64:id?creatorLocalPresentation(localScenarios,id)?.url??null:null);}else if(r?.phase!=="cancelled"){artworkSequence.current++;setArtwork(null);setPreview(null);}});}
 async function chooseArtwork(file){
  if(locked||!source||!file)return;const seq=++artworkSequence.current;setArtworkBusy(true);setError("");setRights(false);
  try{const base64=await prepareWorkshopArtwork(file);if(active.current&&seq===artworkSequence.current)setArtwork(base64);}
  catch{if(active.current&&seq===artworkSequence.current)setError("Choose a supported image under 8 MB (PNG, JPEG or WebP).");}
  finally{if(active.current&&seq===artworkSequence.current)setArtworkBusy(false);}
 }
 function submit(e){
  e.preventDefault();
  if(step!==2||locked||!source||!rights||!validDetails)return;
  void run(()=>actions.publish({sourceId:source.sourceId,scenarioId:target?.scenarioId??null,expectedVersionId:target?.versionId??null,title:title.trim(),description:description.trim(),categories:chosen,tags:tagResult.tags,rightsAcknowledged:true,...(artwork?{coverBase64:artwork}:{})}));
 }
 const feedback=error||model.message;
 return <section className="ef-creator-studio" aria-label="Creator Studio">
  <header className="ef-ordinary-publisher-heading"><div><Btn disabled={working||model.busy||!!model.pending} onClick={onBack}>← My Workshop</Btn><h3 className="ef-heading">{recoveryOnly?"Finish your upload":target?"Update scenario":"Share a scenario"}</h3>{target&&<p className="ef-caption" data-no-translate>{target.title} · Version {target.ordinal} → {target.ordinal+1}</p>}</div><Btn disabled={model.privateBlocked||working||model.busy&&!model.canRefresh} onClick={()=>actions.refresh()}>Refresh</Btn></header>
  {model.privateBlocked?<p role="status">Sign in to share your scenarios.</p>:<>
   {model.pending&&<section className="ef-workshop-recovery" aria-label="Unfinished upload"><h4>Unfinished upload</h4><p>Finish your previous upload before starting a new one.</p><div className="ef-community-actions"><Btn disabled={working||model.busy} onClick={()=>void run(()=>actions.check(),true)}>Check publication status</Btn><Btn data-variant="primary" disabled={working||model.busy} onClick={()=>void run(()=>actions.retry(),true)}>Resume the same upload</Btn></div></section>}
   {!recoveryOnly&&!model.pending&&<>
    <ol className="ef-studio-steps" aria-label="Publication progress">{steps.map((label,i)=><li key={label} aria-current={i===step?"step":undefined} data-completed={i<step}><span>{i<step?"✓":String(i+1).padStart(2,"0")}</span>{label}</li>)}</ol>
    {target&&!targetCurrent&&<p className="ef-workshop-feedback" role="status">This listing changed. Return to My Workshop and select its current version.</p>}
    <div className="ef-studio-workbench">
     <form className="ef-creator-form ef-studio-stage" aria-label="Publish a scenario" onSubmit={submit}>
      {step===0&&<><h4 className="ef-heading">Choose {target?"your updated":"a"} scenario</h4><p className="ef-caption">Upload an export or choose a scenario you already have.</p>
       {source&&<div className="ef-workshop-selected" role="status"><span className="ef-workshop-file-badge">{source.mediaType==="application/json"?"JSON":"ZIP"}</span><div><strong data-no-translate>{source.title}</strong><p className="ef-caption">{formatCommunityBytes(source.packageBytes)} · Ready to upload</p></div></div>}
       <div className="ef-studio-source-options"><button type="button" className="ef-button ef-workshop-file-picker" disabled={locked} onClick={()=>choose(()=>actions.chooseFile())}><strong>{source?"Choose another file":"Upload a file"}</strong><span>ZIP or JSON · Up to 50 MB</span></button><section className="ef-studio-local-source"><h5>Choose from your library</h5><label>Local scenario<select className="ef-community-input" value={localId} onChange={e=>setLocalId(e.target.value)} disabled={locked}><option value="">Choose a local scenario</option>{localScenarios.filter(x=>x?.id&&!x.missing).map(x=><option key={x.id} value={x.id}>{x.name??x.id}</option>)}</select></label><Btn disabled={locked||!localId} onClick={()=>choose(()=>actions.chooseScenario(localId),localId)}>Use local scenario</Btn></section></div></>}
      {step===1&&<><h4 className="ef-heading">Make it yours</h4><p className="ef-caption">Introduce your scenario to other players.</p>{metadata!=="ready"?<div role="status">{metadata==="loading"?"Loading your existing listing…":<>Couldn't load the existing listing details. <Btn onClick={()=>setReload(n=>n+1)}>Try again</Btn></>}</div>:<>
       <label>Title<input className="ef-community-input" value={title} onChange={e=>setTitle(e.target.value)} maxLength={512} required disabled={locked}/></label>
       <label>Description<textarea className="ef-community-input" value={description} onChange={e=>setDescription(e.target.value)} rows={5} maxLength={4000} disabled={locked} placeholder="What kind of world awaits the player?"/></label>
       <fieldset className="ef-studio-categories"><legend>Categories (optional)</legend>{categories.map(([id,label])=><label key={id}><input type="checkbox" checked={chosen.includes(id)} onChange={e=>setChosen(prev=>e.target.checked?[...prev,id]:prev.filter(x=>x!==id))} disabled={locked}/>{label}</label>)}</fieldset>
       <fieldset disabled={locked}><legend>Workshop cover artwork</legend><p className="ef-caption">Choose a separate image for the Community listing. This does not change your world artwork.</p><label>Upload custom cover<input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{const file=e.target.files?.[0];e.target.value="";void chooseArtwork(file);}}/></label><div className="ef-community-actions"><Btn disabled={locked||!artwork} onClick={()=>{artworkSequence.current++;setArtwork(null);setRights(false);setError("");}}>Use world artwork</Btn><span className="ef-caption" role="status">{artworkBusy?"Preparing cover...":artwork?"Custom Workshop cover":"Using world artwork"}</span></div></fieldset>
       <label>Tags (optional)<input className="ef-community-input" value={tags} onChange={e=>setTags(e.target.value)} maxLength={340} disabled={locked} placeholder="e.g. cold war, europe" aria-invalid={!!tagResult.error} aria-describedby="ef-workshop-tag-help"/><span id="ef-workshop-tag-help" className="ef-caption">{tagResult.error??"Separate tags with commas."}</span></label>
      </>}</>}
      {step===2&&<><h4 className="ef-heading">Ready to share?</h4><p className="ef-caption">{target?"Your new version will appear on the existing listing. Previous versions remain in its history.":"Your scenario will be available for other players to discover and download."}</p><dl className="ef-studio-review"><dt>Scenario</dt><dd data-no-translate>{source?.title}</dd><dt>File size</dt><dd>{source?formatCommunityBytes(source.packageBytes):"Choose a scenario"}</dd><dt>Version</dt><dd>{target?target.ordinal+" → "+(target.ordinal+1):"1"}</dd></dl><label className="ef-creator-consent"><input type="checkbox" checked={rights} onChange={e=>setRights(e.target.checked)} disabled={locked}/>{artwork?"I have permission to share this scenario and the custom Workshop cover.":"I have permission to share the contents of this scenario."}</label></>}
      {feedback&&<p className="ef-workshop-feedback" role={error?"alert":"status"}>{feedback}</p>}
      <footer className="ef-workshop-form-footer"><Btn disabled={locked} onClick={()=>{setRights(false);if(step>0)setStep(n=>n-1);else onBack();}}>{step>0?"Back":"Cancel"}</Btn>{step<2?<Btn data-variant="primary" disabled={locked||!source||!targetCurrent||step===1&&!validDetails} onClick={()=>{setRights(false);setStep(n=>n+1);}}>Continue →</Btn>:<button type="submit" className="ef-button" data-variant="primary" disabled={locked||!source||!rights||!validDetails}>{working?"Please wait…":target?"Publish update":"Publish scenario"}</button>}</footer>
     </form>
     <Preview title={title} description={description} chosen={chosen} tags={tagResult.error?[]:tagResult.tags} cover={source?(artwork?"data:image/jpeg;base64,"+artwork:preview):null} version={target?target.ordinal+1:1}/>
    </div>
   </>}
   {(recoveryOnly||model.pending)&&feedback&&<p className="ef-workshop-feedback" role="status">{feedback}</p>}
   {model.diagnostic!==null&&model.diagnostic!==undefined&&<details className="ef-studio-tools"><summary>Support details</summary><p>{model.diagnostic.length?model.diagnostic.map(x=>x.stage.replaceAll("_"," ")+(x.status===null?"":" / HTTP "+x.status)+(x.code===null?"":" / "+x.code)).join(" → "):"No additional details are available."}</p></details>}
  </>}
 </section>;
}
