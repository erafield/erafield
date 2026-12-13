import {useEffect,useRef,useState} from "react";
import AtlasCover from "./AtlasCover.jsx";
import {creatorLocalPresentation} from "../../runtime/erafieldCreatorPresentation.js";
import {communityMessage,formatCommunityBytes} from "../../runtime/erafieldCommunityWorkbench.js";

const slotNames={seed:"Inherited scenario seed",cover:"Cover artwork",cities:"City tiles",countries:"Country tiles",regions:"Region tiles",regionsGeojson:"Region geometry",citiesGeojson:"City geometry",colors:"Palette",flags:"Flags",institutionLogos:"Institution logos",tags:"Country tags",stats:"Statistics",backgroundData:"Background map",ownBasemapsData:"Additional basemaps"};
const statusNames={candidate:"Ready for declaration","legacy-unverified":"Earlier source; provenance unverified","relink-required":"Relink required","bundle-replacement-held":"Imported replacement; held","legacy-hub-held":"Inherited hub provenance; held","imported-held":"Imported copy; held","derived-held":"Derived copy; held","binding-held":"Existing binding or pending submission","source-held":"Source unavailable or held"};
export function CreatorArtwork({localScenarios,localId,available=true,label="Current local artwork"}){
 const art=available?creatorLocalPresentation(localScenarios,localId):null;
 const [loaded,setLoaded]=useState(null),[failed,setFailed]=useState(null);
 const url=art?.url&&art.url!==failed?art.url:null;
 return <div className="ef-creator-artwork"><div className="ef-creator-artwork-image">{(!url||loaded!==url)&&<AtlasCover date={art?.date}/>} {url&&<img key={url} src={url} alt="" loading="lazy" onLoad={()=>setLoaded(url)} onError={()=>setFailed(url)}/>}</div><p className="ef-caption">{url?(loaded===url?label:"Loading local cover…"):"No local cover available"}</p></div>;
}
const categoryLabels={historical:"Historical","alternate-history":"Alternate history",fictional:"Fictional","modern-day":"Modern day"};
function SourceForm({source,locked,controller,localScenarios=[],shellHosted=false}){
 const [title,setTitle]=useState(source.title),[author,setAuthor]=useState(""),[category,setCategory]=useState(""),[tags,setTags]=useState(""),[consent,setConsent]=useState(false);
 const heading=useRef(null);
 useEffect(()=>{if(shellHosted)heading.current?.focus({preventScroll:true});},[shellHosted]);
 const [credits,setCredits]=useState(()=>source.creditSlots.map(slot=>({slot,rights:"unresolved",attribution:"",source:"",terms:null})));
 const edit=(slot,key,value)=>setCredits(old=>old.map(x=>x.slot!==slot?x:{...x,[key]:value,...(key==="rights"?{terms:value==="third-party"?"":null}:{})}));
 const declared=credits.filter(x=>x.rights!=="unresolved"&&x.attribution.trim()&&x.source.trim()&&(x.rights!=="third-party"||x.terms?.trim())).length;
 const ready=!!title.trim()&&!!author.trim()&&!!category&&consent&&credits.every(x=>x.attribution.trim()&&x.source.trim()&&(x.rights!=="third-party"||x.terms?.trim()));
 function submit(e){
  e.preventDefault();if(!ready||locked)return;
  void controller.proposeSubmission({title:title.trim(),author:author.trim(),categories:[category],tags:tags.split(",").map(x=>x.trim()).filter(Boolean),credits:credits.map(x=>({...x,attribution:x.attribution.trim(),source:x.source.trim(),terms:x.terms===null?null:x.terms.trim()})),acknowledge:"author-rights-declaration"});
 }
 return <form className="ef-panel ef-creator-form" onSubmit={submit} aria-label="Creator submission form">
  <h4 className="ef-heading" ref={heading} tabIndex={shellHosted?-1:undefined}>{source.scenarioId?"Prepare version update":"Prepare new scenario"}</h4>
  <div className={shellHosted?"ef-creator-listing-layout":undefined}><div className="ef-creator-listing-fields">
  <p className="ef-caption">The local scenario is not modified. Its description, starting data and assets are captured from the native store.</p>
  {source.description&&<p className="ef-creator-description">{source.description}</p>}
  <label>Listing title<input className="ef-community-input" value={title} onChange={e=>setTitle(e.target.value)} maxLength={512} required disabled={locked}/></label>
  <label>Creator attribution<input className="ef-community-input" value={author} onChange={e=>setAuthor(e.target.value)} maxLength={256} required disabled={locked}/></label>
  <label>Category<select className="ef-community-input" value={category} onChange={e=>setCategory(e.target.value)} required disabled={locked}><option value="">Choose category</option><option value="historical">Historical</option><option value="alternate-history">Alternate history</option><option value="fictional">Fictional</option><option value="modern-day">Modern day</option></select></label>
  <label>Tags (optional; lowercase, comma separated)<input className="ef-community-input" value={tags} onChange={e=>setTags(e.target.value)} maxLength={340} disabled={locked}/></label>
  </div>{shellHosted&&<aside className="ef-creator-live-preview" aria-label="Draft listing preview"><div className="ef-creator-preview-heading"><span className="ef-caption">LIVE LISTING PREVIEW</span><span className="ef-caption">Not published</span></div><article className="ef-panel ef-creator-listing-card"><CreatorArtwork localScenarios={localScenarios} localId={source.localScenarioId} label="Current local cover (not sealed)"/><div className="ef-creator-listing-copy"><h3 className="ef-heading">{title.trim()||"Your scenario title"}</h3><p className="ef-caption">by {author.trim()||"Creator attribution"}</p><p className="ef-caption">{categoryLabels[category]||"Choose a category"}</p>{source.description&&<p className="ef-creator-description">{source.description}</p>}{tags.trim()&&<div className="ef-creator-tags">{tags.split(",").map(x=>x.trim()).filter(Boolean).slice(0,10).map((tag,i)=><span key={i}>{tag}</span>)}</div>}</div></article><p className="ef-caption">This is a draft preview of current local data. The exact snapshot and credits must still be reviewed and independently admitted.</p></aside>}</div>
  <div className="ef-creator-credit-heading"><h4 className="ef-section-title">License and credits</h4>{shellHosted&&<span className="ef-caption">{declared} of {credits.length} credit declarations resolved</span>}</div>
  <p>Creative Commons Attribution 4.0 applies only to contributions you have authority to license. Inherited content and third-party assets retain their own terms.</p>
  <div className={shellHosted?"ef-creator-credit-grid":undefined}>{credits.map(c=><fieldset key={c.slot} className="ef-creator-credit" disabled={locked}><legend>{slotNames[c.slot]??c.slot}</legend>
   <label>Rights status<select className="ef-community-input" value={c.rights} onChange={e=>edit(c.slot,"rights",e.target.value)}><option value="unresolved">Unresolved</option>{c.slot!=="seed"&&<option value="own">My own contribution (CC BY 4.0)</option>}<option value="third-party">Third-party terms</option></select></label>
   <label>Attribution<input className="ef-community-input" value={c.attribution} onChange={e=>edit(c.slot,"attribution",e.target.value)} required maxLength={256}/></label>
   <label>Source or reference<input className="ef-community-input" value={c.source} onChange={e=>edit(c.slot,"source",e.target.value)} required maxLength={512}/></label>
   {c.rights==="third-party"&&<label>Existing license terms<input className="ef-community-input" value={c.terms} onChange={e=>edit(c.slot,"terms",e.target.value)} required maxLength={256}/></label>}
  </fieldset>)}</div>
  <label className="ef-creator-consent"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)} disabled={locked}/> <span>I declare the contributions I am entitled to license and have identified the inherited and third-party terms. Unresolved rights will hold publication.</span></label>
  <button type="submit" className="ef-button" data-variant="primary" disabled={!ready||locked}>Review exact snapshot</button>
 </form>;
}
export function CreatorSubmissionWizard({state,controller,shellHosted=false,localScenarios=[]}){
 if(!state.submissionEnabled||state.privateBlocked||state.intent?.kind==="submission")return null;
 const locked=!!state.busy||!!state.intent;
 const picker=<>
  <h3 className="ef-section-title">{shellHosted?"Choose a scenario":"Create a Workshop submission"}</h3>
  <p className="ef-caption">{shellHosted?"Choose a scenario from your library. Add listing information and credits before sending it for review.":"Choose a local scenario, declare the credits and review an exact snapshot. Independent admission is still required."}</p>
  <div className="ef-community-actions"><button type="button" className="ef-button" disabled={locked} onClick={()=>void controller.refreshCreatorSources()}>{shellHosted?"Refresh scenario library":"Find local scenarios"}</button>{!shellHosted&&<button type="button" className="ef-button" disabled={locked} onClick={()=>void controller.recoverSubmission()}>Recover submission</button>}</div>
  {state.submissionError&&<p role="alert">{communityMessage(state.submissionError)}</p>}
  {state.busy==="creator-sources"?<p role="status">Reading native sources...</p>:<div className={shellHosted?"ef-creator-picker-grid":undefined}>{state.submissionSources?.map(x=><article key={x.localScenarioId} className="ef-panel ef-creator-card">{shellHosted&&<CreatorArtwork localScenarios={localScenarios} localId={x.localScenarioId}/>}<h4 className="ef-heading">{x.title}</h4><p className="ef-caption">{statusNames[x.status]}</p>{x.status==="candidate"&&<button type="button" className="ef-button" disabled={locked} onClick={()=>void controller.chooseCreatorSource(x.localScenarioId)}>Choose this scenario</button>}</article>)}</div>}
  {state.submissionSources?.length===0&&<p className="ef-caption">No local source candidates.</p>}
 </>;
 return <section className="ef-creator-collection" aria-label="Creator submission">
  {shellHosted&&state.submissionSource?<details key={state.submissionSource.localScenarioId} className="ef-creator-change-source"><summary>Change scenario <span className="ef-caption">Currently selected: {state.submissionSource.title}</span></summary>{picker}</details>:picker}
  {state.submissionSource&&<SourceForm key={state.submissionSource.localScenarioId} source={state.submissionSource} locked={locked} controller={controller} localScenarios={localScenarios} shellHosted={shellHosted}/>}
 </section>;
}
export function SubmissionDossier({state,controller}){
 const {intent,result,busy}=state,p=intent?.preview,phase=intent?.phase;
 if(phase==="preparing"||phase==="working")return <section className="ef-panel ef-publication-dossier" role="status">{phase==="preparing"?"Capturing exact native snapshot...":"Submitting the confirmed snapshot for independent admission..."}</section>;
 if(phase==="confirm")return <section className="ef-panel ef-publication-dossier" aria-label="Confirm creator submission">
  <p className="ef-caption">Creator declaration / {p.scenarioId?"Version update":"New Workshop scenario"}</p><h3 className="ef-heading">{p.title}</h3>
  <p>{formatCommunityBytes(p.bytes)} / Public Workshop (isolated QA)</p>{intent.recovered&&<p>This is the previously sealed snapshot. Review it before confirming; it was not automatically submitted.</p>}
  <h4 className="ef-section-title">License and attribution</h4><p>{p.license.name} — author-owned contributions only. Existing third-party terms are preserved in the declaration.</p>
  <details className="ef-publication-details"><summary>Exact license notice and credits</summary><pre className="ef-publication-notice" tabIndex={0}>{p.notice}</pre></details>
  <details className="ef-publication-details"><summary>Snapshot details</summary><dl className="ef-publication-facts"><dt>Local source</dt><dd>{p.localScenarioId}</dd><dt>Expected current version</dt><dd>{p.expectedVersionId??"None"}</dd><dt>Package SHA-256</dt><dd>{p.sha256}</dd><dt>Declaration evidence</dt><dd>{p.submissionEvidenceSha256}</dd></dl></details>
  <p>{p.held?"Unresolved credits hold this submission. Cancel and address them before sharing.":"Your declaration is not verified rights or admission. Only this snapshot will be submitted; later edits are not included."}</p>
  <div className="ef-community-actions"><button type="button" className="ef-button" data-variant="primary" disabled={!!busy||p.held} onClick={()=>void controller.confirm()}>Submit exact snapshot</button><button type="button" className="ef-button" disabled={!!busy} onClick={()=>void controller.cancel()}>Cancel submission</button></div>
 </section>;
 if(!result)return null;
 const titles={complete:"Submission accepted by QA service",uncertain:"Submission not verified",cancelled:"Submission canceled",abandoned:"Submission retries stopped"};
 return <section className="ef-panel ef-publication-dossier" aria-live="polite"><h3 className="ef-heading">{titles[result.status]}</h3>
  {result.title&&<p>{result.title}</p>}{intent?.recovered&&intent.preview&&<details className="ef-publication-details"><summary>Recovered exact snapshot and credits</summary><p className="ef-community-identity">{intent.preview.title}<br/>{intent.preview.sha256}</p><pre className="ef-publication-notice">{intent.preview.notice}</pre></details>}{result.status==="complete"&&<p>No external publication took place.</p>}{result.status==="abandoned"&&<p>No rollback was performed. {result.publicQaAccepted===true?"The accepted version remains recorded.":"Remote acceptance is unknown."}</p>}{result.code&&<p role="status">{communityMessage(result.code)}</p>}
  {intent?<div className="ef-community-actions"><button type="button" className="ef-button" data-variant="primary" disabled={!!busy} onClick={()=>void controller.retry()}>{phase==="prepare-uncertain"?"Retry preview":phase==="cancel-uncertain"?"Retry cancellation":phase==="stop-uncertain"?"Retry stop request":"Retry exact submission"}</button>{phase==="prepare-uncertain"&&<button type="button" className="ef-button" disabled={!!busy} onClick={()=>void controller.cancel()}>Cancel submission</button>}{phase==="uncertain"&&<button type="button" className="ef-button" disabled={!!busy} onClick={()=>void controller.stopRetrying()}>Stop retries without rollback</button>}</div>:<button type="button" className="ef-button" disabled={!!busy} onClick={controller.clearResult}>Dismiss</button>}
 </section>;
}
