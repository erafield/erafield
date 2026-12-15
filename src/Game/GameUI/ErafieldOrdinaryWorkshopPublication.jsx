// Ordinary creator form. The existing native controller owns captured bytes,
// session, retries and publication; this component never receives a file path,
// account credentials or archive bytes.
import {useState,useRef} from "react";
import {formatCommunityBytes} from "../../runtime/erafieldCommunityWorkbench.js";

const categories=[["historical","Historical"],["alternate-history","Alternate history"],["fictional","Fictional"],["modern-day","Modern day"]];
export default function OrdinaryWorkshopPublication({model,actions,localScenarios=[]}){
 const [title,setTitle]=useState(""),[description,setDescription]=useState(""),[category,setCategory]=useState(""),[tags,setTags]=useState(""),[target,setTarget]=useState(""),[localId,setLocalId]=useState(""),[rights,setRights]=useState(false);
 const [error,setError]=useState(""),[working,setWorking]=useState(false),busy=useRef(false);
 const source=model.source,rows=model.creations??[],selected=rows.find(row=>row.scenarioId===target);
 const locked=working||model.busy||model.privateBlocked||model.pending;
 const run=async (fn,retry=false)=>{if(working||model.busy||model.privateBlocked||(!retry&&model.pending)||busy.current)return;busy.current=true;setWorking(true);setError("");try{await fn();}catch{setError("The operation could not be completed. Check your connection or file and try again.");}finally{busy.current=false;setWorking(false);}};
 function choose(pick){void run(async()=>{const r=await pick();if(r?.phase==="selected"){setTitle(r.title??"");setRights(false);}else if(r?.phase!=="cancelled")setError("Could not read the selected scenario file.");});}
 function submit(e){
  e.preventDefault();
  if(!source||!rights||!title.trim()||target&&!selected?.versionId)return;
  void run(()=>actions.publish({sourceId:source.sourceId,scenarioId:selected?.scenarioId??null,expectedVersionId:selected?.versionId??null,title:title.trim(),description:description.trim(),categories:category?[category]:[],tags:tags.split(",").map(s=>s.trim()).filter(Boolean),rightsAcknowledged:true}));
 }
 return <section className="ef-studio" aria-label="Creator Studio">
  <header className="ef-studio-heading"><div><p className="ef-caption">YOUR CREATIVE SPACE</p><h2 className="ef-heading">Creator Studio</h2><p>Share any world you create with the community.</p></div></header>
  {model.privateBlocked?<p role="status">Sign in to publish or update a scenario.</p>:<>
   <form className="ef-panel ef-creator-form" aria-label="Publish a scenario" onSubmit={submit}>
    <h3 className="ef-section-title">Choose a scenario</h3>
    <div className="ef-community-actions"><button type="button" className="ef-button" disabled={!!locked} onClick={()=>choose(()=>actions.chooseFile())}>Choose ZIP or JSON file</button></div>
    <label>Or choose from your library<select className="ef-community-input" value={localId} onChange={e=>setLocalId(e.target.value)} disabled={!!locked}><option value="">Choose a local scenario</option>{localScenarios.filter(x=>x?.id&&!x.missing).map(x=><option key={x.id} value={x.id}>{x.name??x.id}</option>)}</select></label>
    <button type="button" className="ef-button" disabled={!!locked||!localId} onClick={()=>choose(()=>actions.chooseScenario(localId))}>Use local scenario</button>
    {source&&<p role="status">{source.title} / {formatCommunityBytes(source.packageBytes)} / {source.mediaType==="application/json"?"JSON":"ZIP"}</p>}
    <h3 className="ef-section-title">Listing</h3>
    <label>Publish as<select className="ef-community-input" value={target} onChange={e=>setTarget(e.target.value)} disabled={!!locked}><option value="">New scenario</option>{rows.filter(x=>x.versionId).map(x=><option key={x.scenarioId} value={x.scenarioId}>Update {x.title}</option>)}</select></label>
    <label>Title<input className="ef-community-input" value={title} onChange={e=>setTitle(e.target.value)} maxLength={512} required disabled={!!locked}/></label>
    <label>Description<textarea className="ef-community-input" value={description} onChange={e=>setDescription(e.target.value)} maxLength={4000} disabled={!!locked}/></label>
    <label>Category<select className="ef-community-input" value={category} onChange={e=>setCategory(e.target.value)} disabled={!!locked}><option value="">Optional</option>{categories.map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
    <label>Tags (optional)<input className="ef-community-input" value={tags} onChange={e=>setTags(e.target.value)} maxLength={340} disabled={!!locked}/></label>
    <label className="ef-creator-consent"><input type="checkbox" checked={rights} onChange={e=>setRights(e.target.checked)} disabled={!!locked}/>I have permission to share the contents of this scenario.</label>
    <div className="ef-community-actions"><button type="submit" className="ef-button" data-variant="primary" disabled={!!locked||!source||!rights||!title.trim()||!!target&&!selected?.versionId}>{target?"Publish update":"Publish scenario"}</button></div>
    {error&&<p role="alert">{error}</p>}
    {model.message&&<p role="status">{model.message}</p>}
    {model.diagnostic!==null&&model.diagnostic!==undefined&&<details><summary>Publication check details</summary><p>{model.diagnostic.length?model.diagnostic.map(x=>x.stage.replaceAll("_"," ")+(x.status===null?"":" / HTTP "+x.status)+(x.code===null?"":" / "+x.code)).join(" → "):"No transport details are available for this check."}</p></details>}
    {model.pending&&<div className="ef-community-actions"><button type="button" className="ef-button" disabled={working||model.busy} onClick={()=>void run(()=>actions.check(),true)}>Check publication status</button><button type="button" className="ef-button" disabled={working||model.busy} onClick={()=>void run(()=>actions.retry(),true)}>Resume the same upload</button></div>}
   </form>
   <section aria-label="My creations"><h3 className="ef-section-title">My creations</h3>{rows.length===0?<p className="ef-caption">Your published scenarios will appear here.</p>:rows.map(row=><article key={row.scenarioId} className="ef-panel ef-creator-card"><h4 className="ef-heading">{row.title}</h4><p className="ef-caption">{row.versionId?"Published version "+(row.ordinal??""):"Draft"}</p><button type="button" className="ef-button" disabled={!!locked||!row.versionId} onClick={()=>{setTarget(row.scenarioId);setTitle(row.title);setRights(false);}}>Update scenario</button></article>)}</section>
  </>}
 </section>;
}
