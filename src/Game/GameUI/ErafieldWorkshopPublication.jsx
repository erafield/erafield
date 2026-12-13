import { useEffect, useRef, useState } from "react";
import {CreatorSubmissionWizard,CreatorArtwork} from "./ErafieldCreatorSubmission.jsx";
import { communityMessage, formatCommunityBytes } from "../../runtime/erafieldCommunityWorkbench.js";

const categoryNames={"historical":"Historical","alternate-history":"Alternate history","fictional":"Fictional","modern-day":"Modern day"};
const modeLabel=row=>row.scenarioId===null?"New scenario":"Version update";
function Categories({row}){
 return <p className="ef-caption ef-publication-categories">{row.categories.map(x=>categoryNames[x]).join(" / ")}{row.tags.length?" / "+row.tags.join(", "):""}</p>;
}
function TechnicalDetails({preview}){
 return <details className="ef-publication-details">
  <summary>Package and version details</summary>
  <dl className="ef-publication-facts">
   <dt>Local source</dt><dd>{preview.localScenarioId}</dd>
   <dt>Workshop scenario</dt><dd>{preview.scenarioId??"Assigned on publication"}</dd>
   <dt>Expected current version</dt><dd>{preview.expectedVersionId??"None"}</dd>
   <dt>Exact package size</dt><dd className="ef-number">{preview.packageBytes.toLocaleString("en-US")} bytes</dd>
   <dt>Package SHA-256</dt><dd>{preview.sha256}</dd>
   <dt>License declaration SHA-256</dt><dd>{preview.licenseDeclarationSha256}</dd>
   <dt>License notice SHA-256</dt><dd>{preview.licenseNoticeSha256}</dd>
   <dt>Review reference</dt><dd>{preview.reviewId}</dd>
   <dt>Review evidence SHA-256</dt><dd>{preview.reviewEvidenceSha256}</dd>
  </dl>
 </details>;
}
export function PublicationDossier({state,controller}){
 const {intent,result,busy}=state,preview=intent?.preview,phase=intent?.phase;
 const heading=useRef(null);
 useEffect(()=>{if(phase==="confirm")heading.current?.focus({preventScroll:true});},[phase]);
 if(phase==="preparing"||phase==="working")return <section className="ef-panel ef-publication-dossier" role="status"><p className="ef-caption">Publication dossier</p><h3 className="ef-heading">{intent.label}</h3><p>{phase==="preparing"?"Verifying the reviewed scenario...":"Applying the confirmed publication..."}</p></section>;
 if(phase==="confirm")return <section className="ef-panel ef-publication-dossier" aria-label="Confirm Workshop publication">
  <header className="ef-publication-dossier-header">
   <span className="ef-caption">{modeLabel(preview)}</span>
   <h3 className="ef-heading" ref={heading} tabIndex={-1}>{preview.title}</h3>
   <Categories row={preview}/>
  </header>
  <dl className="ef-publication-facts ef-publication-overview">
   <dt>Audience</dt><dd>Public Workshop (isolated QA)</dd>
   <dt>Package</dt><dd className="ef-number">{formatCommunityBytes(preview.packageBytes)}</dd>
  </dl>
  <div className="ef-publication-section">
   <h4 className="ef-section-title">License and attribution</h4>
   <p>Shared under {preview.license.id==="CC-BY-4.0"?"Creative Commons Attribution 4.0 (CC BY 4.0)":preview.license.name}.</p>
   <p className="ef-caption">Other players can share and adapt your scenario with attribution. Existing third-party content keeps its own terms.</p>
   <details className="ef-publication-details"><summary>Original license and attribution record</summary>
    <p>{preview.license.name} ({preview.license.id})</p>
    <p className="ef-caption ef-community-identity">{preview.license.url}</p>
    <p className="ef-publication-declaration">{preview.license.notice}</p>
    <p className="ef-caption" id="ef-publication-notice-label">Exact accompanying license notice</p>
    <pre className="ef-publication-notice" tabIndex={0} aria-labelledby="ef-publication-notice-label">{preview.notice}</pre>
   </details>
  </div>
  <TechnicalDetails preview={preview}/>
  <div className="ef-publication-consent">
   <h4 className="ef-section-title">Confirm publication</h4>
   <p>{intent.candidate?.recoveryRequestId?"This resumes the earlier confirmed publication, using the same snapshot and operation reference.":preview.scenarioId===null?"This creates a new Workshop entry.":"This creates a new version of the existing Workshop entry."} Only this version will be shared; later local edits are not included.</p>
   <p className="ef-caption">Synthetic catalogue only. Actual redistribution rights are not verified. Independent admission still applies.</p>
   <div className="ef-community-actions"><button type="button" className="ef-button" data-variant="primary" disabled={!!busy} onClick={()=>void controller.confirm()}>{intent.candidate?.recoveryRequestId?"Resume exact publication":preview.scenarioId===null?"Publish reviewed scenario":"Publish reviewed version"}</button>{intent.candidate?.recoveryRequestId?<button type="button" className="ef-button" disabled={!!busy} onClick={()=>void controller.stopRetrying()}>Stop retries without rollback</button>:<button type="button" className="ef-button" disabled={!!busy} onClick={()=>void controller.cancel()}>Cancel publication</button>}</div>
  </div>
 </section>;
 if(!result)return null;
 const titles={complete:"Workshop entry accepted",uncertain:"Publication result not verified",cancelled:"Publication preview canceled",abandoned:"Publication retries stopped"};
 return <section className="ef-panel ef-publication-dossier" aria-live="polite">
  <span className="ef-caption">Publication dossier</span>
  <h3 className="ef-heading">{titles[result.status]}</h3>
  {result.title&&<p>{result.title}</p>}
  {result.status==="complete"&&<p>{result.updated?"The version was accepted by the synthetic service.":"The scenario was accepted by the synthetic service."} Refresh My creations for its current status. No external publication took place.</p>}
  {result.status==="abandoned"&&<p>No rollback was performed. {result.publicQaAccepted===true?"The accepted version remains recorded.":"Remote acceptance is unknown."}</p>}
  {result.versionId&&<details className="ef-publication-details"><summary>Accepted version details</summary><dl className="ef-publication-facts"><dt>Scenario</dt><dd>{result.scenarioId}</dd><dt>Version</dt><dd>{result.versionId}</dd></dl></details>}
  {result.code&&<p role="status">{communityMessage(result.code)}</p>}
  {intent&&<><details className="ef-publication-details"><summary>Operation reference</summary><p className="ef-community-identity">{intent.input.requestId}</p></details><div className="ef-community-actions">
   <button type="button" className="ef-button" data-variant="primary" disabled={!!busy} onClick={()=>void controller.retry()}>{phase==="prepare-uncertain"?"Retry preview":phase==="cancel-uncertain"?"Retry cancellation":phase==="stop-uncertain"?"Retry stop request":"Retry exact publication"}</button>
   {phase==="prepare-uncertain"&&<button type="button" className="ef-button" disabled={!!busy} onClick={()=>void controller.cancel()}>Cancel publication</button>}
   {phase==="uncertain"&&<button type="button" className="ef-button" disabled={!!busy} onClick={()=>void controller.stopRetrying()}>Stop retries without rollback</button>}
  </div></>}
  {!intent&&<button type="button" className="ef-button" disabled={!!busy} onClick={controller.clearResult}>Dismiss</button>}
 </section>;
}
const creationStatus={published:"Published",draft:"Unpublished draft",unlisted:"Unlisted",withdrawn:"Withdrawn",unavailable:"Temporarily unavailable","needs-reconciliation":"Needs reconciliation"};
function CreatorCollection({rows,localScenarios=[] ,shellHosted=false}){
 if(rows===null)return null;
 return <section className="ef-creator-collection" aria-label="My creations">
  <div className="ef-creator-heading"><h3 className="ef-section-title">My creations</h3><span className="ef-caption">{rows.length} linked {rows.length===1?"scenario":"scenarios"}</span></div>
  {rows.length===0?<p className="ef-caption">Your published scenarios and reserved drafts will appear here.</p>:rows.map(row=><article key={row.scenarioId} className="ef-panel ef-creator-card">
   {shellHosted&&<CreatorArtwork localScenarios={localScenarios} localId={row.localScenarioId} available={row.localAvailable===true} label="Current local artwork (published version may differ)"/>}
   <div className="ef-creator-heading"><span className="ef-caption ef-creator-status" data-status={row.status}>{creationStatus[row.status]}</span>{row.pending&&<span className="ef-caption">{row.versionId===null?"Publication pending":"Update pending"}</span>}</div>
   <h4 className="ef-heading">{row.title}</h4>
   <div className="ef-creator-facts"><span>{row.ordinal===null?"Not yet published":"Version "+row.ordinal}</span><span>{formatCommunityBytes(row.packageBytes)}</span>{row.localAvailable!==null&&<span>{row.localAvailable?"Local source available":"Local source unavailable"}</span>}</div>
   {row.metrics&&<div className="ef-creator-metrics"><span><strong>{row.metrics.averageRating===null?"Not rated":row.metrics.averageRating.toFixed(1)+" / 5"}</strong><small>{row.metrics.ratingCount.toLocaleString("en-US")} {row.metrics.ratingCount===1?"rating":"ratings"}</small></span><span><strong>{row.metrics.verifiedDownloadAccounts.toLocaleString("en-US")}</strong><small>Verified downloaders</small></span></div>}
   {row.status==="needs-reconciliation"&&<p className="ef-caption">The remote version does not match the recorded creator binding.</p>}
  </article>)}
 </section>;
}
function Studio({state,controller,dossier,localScenarios}){
 const [view,setView]=useState("collection");
 const locked=!!state.busy||!!state.intent||state.privateBlocked;
 // A pending operation always takes priority over navigation or an empty state.
 if(dossier)return <section className="ef-studio ef-studio-review" aria-label="Creator Studio">
  <header className="ef-studio-heading"><div><p className="ef-caption">Creator Studio</p><h2 className="ef-heading">Review your publication</h2><p>Review the exact scenario and its credits before sharing.</p></div></header>
  {dossier}
 </section>;
 const rows=state.privateBlocked?null:state.creations;
 const published=rows?.filter(x=>x.status==="published")??[];
 const drafts=rows?.filter(x=>x.status==="draft")??[];
 const completeMetrics=published.length>0&&published.every(x=>x.metrics&&Number.isSafeInteger(x.metrics.verifiedDownloadAccounts));
 const downloads=completeMetrics?published.reduce((n,x)=>n+x.metrics.verifiedDownloadAccounts,0):null;
 const start=()=>{setView("publish");if(state.submissionEnabled&&state.submissionSources===null&&!state.submissionError)controller.refreshCreatorSources();};
 return <section className="ef-studio" data-view={view} aria-label="Creator Studio">
  <header className="ef-studio-heading"><div><p className="ef-caption">YOUR CREATIVE SPACE</p><h2 className="ef-heading">Creator Studio</h2><p>Share your worlds with the erafield community.</p></div><button type="button" className="ef-button" data-variant="primary" disabled={locked||!state.submissionEnabled} onClick={start}>+ Publish a scenario</button></header>
  {state.privateBlocked?<div className="ef-panel ef-studio-empty"><h3 className="ef-heading">Account access unavailable</h3><p>Your creations are private. Restore account access to continue.</p><button className="ef-button" disabled={!!state.busy||!!state.intent} onClick={()=>controller.refreshReviewed()}>Retry account access</button></div>:<>
   {state.reviewError&&<p role="alert">{communityMessage(state.reviewError)} <button className="ef-button" disabled={locked} onClick={()=>controller.refreshReviewed()}>Retry</button></p>}
   {view==="collection"&&<div className="ef-studio-stats"><div><span>Published scenarios</span><strong>{rows===null?"—":published.length}</strong></div><div><span>Drafts</span><strong>{rows===null?"—":drafts.length}</strong></div><div><span>Verified downloads across published scenarios</span><strong>{downloads===null?"—":downloads.toLocaleString("en-US")}</strong></div></div>}
   <nav className="ef-studio-tabs" aria-label="Creator collection"><button aria-pressed={view==="collection"} disabled={locked} onClick={()=>setView("collection")}>My scenarios</button><button aria-pressed={view==="publish"} disabled={locked||!state.submissionEnabled} onClick={start}>Publish a scenario</button><button aria-pressed={view==="reviewed"} disabled={locked} onClick={()=>setView("reviewed")}>Ready to publish{state.reviews?.length?" ("+state.reviews.length+")":""}</button></nav>
   {view==="collection"?rows===null?<p role="status">{state.reviewError?"Your collection is unavailable.":"Loading your creations…"}</p>:rows.length?<CreatorCollection rows={rows} localScenarios={localScenarios} shellHosted/>:<div className="ef-studio-empty"><div className="ef-studio-emblem" aria-hidden="true">✦</div><h3 className="ef-heading">Every history begins somewhere.</h3><p>Share a scenario from your library and let other players explore the world you've created.</p><button className="ef-button" data-variant="primary" disabled={locked||!state.submissionEnabled} onClick={start}>Choose a scenario</button></div>:view==="publish"?<>
    <div className="ef-studio-steps" aria-label="Publishing steps"><span data-active={!state.submissionSource}>1. Choose scenario</span><span data-active={!!state.submissionSource}>2. Listing &amp; credits</span><span>3. Review &amp; share</span></div>
    <CreatorSubmissionWizard shellHosted localScenarios={localScenarios} state={state} controller={controller}/>
   </>:<section className="ef-studio-ready"><h3 className="ef-heading">Ready to publish</h3><p>Scenarios that have already received independent review.</p>{state.reviews===null?<p role="status">{state.reviewError?"The list is unavailable.":"Loading reviewed scenarios…"}</p>:state.reviews.length===0?<p>Nothing ready to publish yet.</p>:state.reviews.map(row=><article key={row.reviewId} className="ef-panel ef-publication-card"><CreatorArtwork localScenarios={localScenarios} localId={row.localScenarioId} label="Current local artwork (reviewed snapshot may differ)"/><div><span className="ef-caption">{row.recoveryRequestId?"Resume publication":modeLabel(row)}</span><h4 className="ef-heading">{row.title}</h4><Categories row={row}/></div><button type="button" className="ef-button" data-variant="primary" disabled={locked} onClick={()=>controller.proposePublication(row.reviewId)}>Review &amp; publish</button></article>)}</section>}
   <details className="ef-studio-tools"><summary>Publishing tools</summary><div className="ef-community-actions"><button className="ef-button" disabled={locked} onClick={()=>controller.refreshReviewed()}>Refresh collection</button>{state.submissionEnabled&&<button className="ef-button" disabled={locked} onClick={()=>controller.recoverSubmission()}>Recover interrupted submission</button>}</div></details>
  </>}
 </section>;
}
export default function WorkshopPublication({state,controller,dossier,shellHosted=false,localScenarios=[]}){
 if(shellHosted)return <Studio state={state} controller={controller} dossier={dossier} localScenarios={localScenarios}/>;
 const locked=!!state.busy||!!state.intent||state.privateBlocked;
 return <section aria-label="Workshop publication studio" className="ef-publication">
  <header className="ef-publication-heading">
   <div><p className="ef-caption">Workshop / Creator collection</p><h2 className="ef-heading">Publish a scenario</h2><p>Share a reviewed scenario snapshot or prepare an update to an existing Workshop entry.</p></div>
   <button type="button" className="ef-button" disabled={!!state.busy||!!state.intent} onClick={()=>void controller.refreshReviewed()}>Refresh reviewed scenarios</button>
  </header>
  {state.reviewError&&<p role="alert">{communityMessage(state.reviewError)}</p>}
  <div className="ef-publication-split">
   <div className="ef-publication-collection">
    <CreatorCollection rows={state.creations}/>
    <CreatorSubmissionWizard state={state} controller={controller}/>
    <h3 className="ef-section-title">Reviewed scenarios</h3>
    {state.busy==="publication-list"?<p role="status">Reading reviewed scenarios...</p>:state.reviews===null?<div className="ef-panel ef-publication-empty"><p>{state.privateBlocked?"Account access is required.":"Refresh the creator collection to see available QA packages."}</p></div>:state.reviews.length===0?<div className="ef-panel ef-publication-empty"><p>No reviewed packages are available for this account and profile.</p></div>:state.reviews.map(row=><article key={row.reviewId} className="ef-panel ef-publication-card" data-selected={state.intent?.candidate?.reviewId===row.reviewId||undefined}>
     <div className="ef-publication-card-heading"><p className="ef-caption">{row.recoveryRequestId?"Resume publication":modeLabel(row)}</p><h4 className="ef-heading">{row.title}</h4></div>
     <Categories row={row}/>
     <p className="ef-caption ef-number">{formatCommunityBytes(row.packageBytes)} / Reviewed QA package</p>
     <button type="button" className="ef-button" disabled={locked} onClick={()=>void controller.proposePublication(row.reviewId)}>Review publication</button>
    </article>)}
   </div>
   <aside className="ef-publication-aside" aria-label="Publication review">
    {dossier??<section className="ef-panel ef-publication-dossier"><span className="ef-caption">Publication dossier</span><h3 className="ef-heading">Review before sharing</h3><p>Select a reviewed scenario to inspect the exact snapshot, public audience, version intent and license notice before confirming.</p><p className="ef-caption">Only synthetic reviewed packages are available in this QA collection.</p></section>}
   </aside>
  </div>
 </section>;
}
