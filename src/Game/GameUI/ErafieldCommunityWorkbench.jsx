import { useEffect, useState, useSyncExternalStore } from "react";
import { nextCommunityRead } from "../../runtime/erafieldCommunityRead.js";
import { communityMessage, formatCommunityBytes, localCandidates, cloudSnapshotTitle, cloudRestoreAvailable } from "../../runtime/erafieldCommunityWorkbench.js";
import "./erafieldCommunity.css";
import {formatGameDateShort} from "../../runtime/gameDates.js";
import ErafieldCommunityDiscovery from "./ErafieldCommunityDiscovery.jsx";
import WorkshopPublication,{PublicationDossier} from "./ErafieldWorkshopPublication.jsx";
import OrdinaryWorkshopPublication from "./ErafieldOrdinaryWorkshopPublication.jsx";
import {SubmissionDossier} from "./ErafieldCreatorSubmission.jsx";

const short=id=>id.slice(0,8);
const intentCopy={
 install:["Install a new local copy?","The exact listed Workshop version will be downloaded and verified. Existing scenarios and selection are not replaced."],
 restore:["Restore as a new campaign?","The exact revision and its required scenario version will be verified. Existing campaigns are not replaced or activated."],
 head:["Change the current cloud revision?","Both revisions remain retained. This changes the remote current revision only; local campaigns are not overwritten or rebased."],
};
function UploadResult({state,controller}){
 const {intent,result,busy}=state;
 const preview=intent?.preview,phase=intent?.phase;
 if(phase==="preparing"||phase==="working")return <div className="ef-panel ef-community-confirm" role="status">{phase==="preparing"?"Preparing an exact private snapshot...":"Applying the confirmed private upload operation..."}</div>;
 if(phase==="confirm")return <section className="ef-panel ef-community-confirm" aria-label="Confirm private cloud upload">
  <h3 className="ef-heading">Upload this private snapshot?</h3>
  {intent.recovered&&<p className="ef-caption">Recovered earlier preparation. Nothing has been uploaded by this recovery check.</p>}
  <p>{intent.label} / {intent.candidate.newCampaign?"New cloud campaign":"Continue bound cloud campaign"}</p>
  <p>Only your account. {formatCommunityBytes(preview.bytes)} ({preview.bytes.toLocaleString("en-US")} bytes). Later local edits are not part of this snapshot.</p>
  <details className="ef-cabinet-details"><summary>Exact snapshot details</summary><p className="ef-caption ef-community-identity">Campaign: {preview.campaignId}<br/>Base revision: {preview.baseRevisionId??"None (new campaign)"}<br/>Scenario version: {preview.versionId}<br/>Package SHA-256: {preview.sha256}</p></details>
  <p>The service still independently checks admission and quota. No automatic synchronization or public publication.</p>
  <div className="ef-community-actions"><button type="button" className="ef-button" data-variant="primary" disabled={!!busy} onClick={()=>void controller.confirm()}>Confirm private upload</button><button type="button" className="ef-button" disabled={!!busy} onClick={()=>void controller.cancel()}>Cancel upload</button></div>
 </section>;
 if(!result)return null;
 const titles={complete:"Private revision accepted",partial:"Private revision accepted; local metadata not reconciled",uncertain:"Upload operation not verified",cancelled:"Upload preview canceled",abandoned:"Upload retries stopped"};
 return <section className="ef-panel ef-community-confirm" aria-live="polite">
  <h3 className="ef-heading">{titles[result.status]}</h3>
  {result.remoteAccepted===true&&<details className="ef-cabinet-details"><summary>Accepted snapshot details</summary><p className="ef-community-identity">Revision: {result.revisionId}</p></details>}
  {result.outcome==="conflict"&&<p>The uploaded revision was retained as a divergent branch. The cloud head was not replaced at acceptance.</p>}
  {result.outcome==="advanced"&&<p>The uploaded revision advanced the cloud campaign at acceptance.</p>}
  {result.status==="partial"&&<p>Your current local data has not been declared synchronized.</p>}
  {result.status==="abandoned"&&<p>No remote rollback was performed. {result.remoteAccepted===null?"Remote acceptance is unknown.":result.remoteAccepted===true?"The earlier acceptance is recorded.":""}</p>}
  {result.code&&<p>{communityMessage(result.code)}</p>}
  {intent&&<>{intent.recovered&&preview&&<><p>{intent.label} / {formatCommunityBytes(preview.bytes)}. This is the earlier sealed snapshot.</p><details className="ef-cabinet-details"><summary>Recovered snapshot details</summary><p className="ef-caption ef-community-identity">Campaign: {preview.campaignId}<br/>Required version: {preview.versionId}<br/>SHA-256: {preview.sha256}</p></details></>}<p className="ef-caption ef-community-identity">Operation ID: {intent.input.requestId}</p><div className="ef-community-actions">
   <button type="button" className="ef-button" data-variant="primary" disabled={!!busy||intent.retryAllowed===false&&["partial","uncertain"].includes(phase)} onClick={()=>void controller.retry()}>{phase==="prepare-uncertain"?"Retry preview":phase==="cancel-uncertain"?"Retry cancellation":phase==="stop-uncertain"?"Retry stop request":"Retry exact upload"}</button>
   {phase==="prepare-uncertain"&&<button type="button" className="ef-button" disabled={!!busy} onClick={()=>void controller.cancel()}>Cancel upload</button>}
   {["partial","uncertain"].includes(phase)&&<button type="button" className="ef-button" disabled={!!busy} onClick={()=>void controller.stopRetrying()}>Stop retries without rollback</button>}
  </div></>}
  {!intent&&<button type="button" className="ef-button" disabled={!!busy} onClick={controller.clearResult}>Dismiss</button>}
 </section>;
}
function ActionResult({state,controller}){
 const {intent,result,busy}=state;
 if(!intent&&!result)return null;
 if(state.privateBlocked)return <section className="ef-panel ef-community-confirm" role="status"><p>Private operation details are hidden until account access is verified again.</p><div className="ef-community-actions"><button type="button" className="ef-button" disabled={!!busy} onClick={()=>void controller.refreshCloud()}>Check account access</button>{!["upload","publication","submission"].includes(intent?.kind)&&intent?.phase==="confirm"&&<button type="button" className="ef-button" disabled={!!busy} onClick={controller.cancel}>Cancel</button>}{!["upload","publication","submission"].includes(intent?.kind)&&["partial","uncertain"].includes(intent?.phase)&&<button type="button" className="ef-button" disabled={!!busy} onClick={controller.stopRetrying}>Stop retrying</button>}</div></section>;
 if(intent?.kind==="submission"||result?.kind==="submission")return <SubmissionDossier state={state} controller={controller}/>;
 if(intent?.kind==="publication"||result?.kind==="publication")return <PublicationDossier state={state} controller={controller}/>;
 if(intent?.kind==="upload"||result?.kind==="upload")return <UploadResult state={state} controller={controller}/>;
 if(intent?.phase==="confirm"){
  const [title,copy]=intentCopy[intent.kind];
  return <section className="ef-panel ef-community-confirm" aria-label="Confirm Community operation">
    <h3 className="ef-heading">{title}</h3><p className="ef-community-identity">{intent.label}</p><p>{copy}</p>
    <div className="ef-community-actions"><button type="button" className="ef-button" data-variant="primary" disabled={!!busy} onClick={()=>void controller.confirm()}>Confirm</button><button type="button" className="ef-button" disabled={!!busy} onClick={controller.cancel}>Cancel</button></div>
  </section>;
 }
 if(intent?.phase==="working")return <div className="ef-panel ef-community-confirm" role="status">Verifying and applying the requested operation...</div>;
 if(!result)return null;
 return <section className="ef-panel ef-community-confirm" aria-live="polite">
  <h3 className="ef-heading">{result.status==="complete"?result.kind==="head"?"Current revision selected":"Local copy created":result.status==="partial"?"Local copy created; metadata not reconciled":result.status==="uncertain"?"Operation result not verified":"Retry stopped"}</h3>
  {(result.localId||result.revisionId)&&<details className="ef-cabinet-details"><summary>Operation details</summary>{result.localId&&<p className="ef-community-identity">Local copy: {result.localId}</p>}{result.revisionId&&<p className="ef-community-identity">Selected revision: {result.revisionId}</p>}</details>}
  {result.code&&<p>{communityMessage(result.code)}</p>}
  {intent&&<><p className="ef-caption ef-community-identity">Operation ID: {intent.input.requestId}</p><p>Retry uses the same operation ID. Stopping retries does not undo an operation that may already have completed.</p><div className="ef-community-actions"><button type="button" className="ef-button" data-variant="primary" disabled={!!busy} onClick={()=>void controller.retry()}>Retry exact operation</button><button type="button" className="ef-button" disabled={!!busy} onClick={controller.stopRetrying}>Stop retrying</button></div></>}
  {!intent&&<button type="button" className="ef-button" disabled={!!busy} onClick={controller.clearResult}>Dismiss</button>}
 </section>;
}
const saveTime=v=>v?new Intl.DateTimeFormat("en-GB",{dateStyle:"medium",timeStyle:"short",timeZone:"UTC"}).format(new Date(v))+" UTC":"Save time unavailable";
const copyLabel=(rows,x,field,id)=>{const label=x[field]??"Unnamed local copy";return rows.filter(y=>(y[field]??"Unnamed local copy")===label).length>1?label+" ("+short(x[id])+")":label;};
function Revision({row,head,cloud,controller,locked}){
 const [selected,setSelected]=useState("");
 const matches=localCandidates(cloud,row),available=cloudRestoreAvailable(row),meta=row.cabinet,p=meta?.presentation;
 const copy=matches.some(x=>x.localScenarioId===selected)?selected:matches.length===1?matches[0].localScenarioId:"";
 const base=cloud.revisions.find(x=>x.revisionId===row.baseRevisionId);
 return <article className="ef-panel ef-community-section ef-cabinet-revision" data-revision-id={row.revisionId}>
  <header className="ef-community-heading"><span className="ef-caption ef-discovery-kicker">{head===row.revisionId?"Current cloud revision":"Retained revision"}</span><span className="ef-caption">{formatCommunityBytes(row.bytes)}</span></header>
  <h3 className="ef-heading">{meta?cloudSnapshotTitle(row):"Cloud snapshot "+short(row.revisionId)}</h3>
  {p?.scenarioName&&<p>{p.scenarioName}</p>}
  {meta&&<dl className="ef-cabinet-facts"><dt>Campaign date</dt><dd>{p?.gameDate?formatGameDateShort(p.gameDate,"en")||p.gameDate:"Unavailable"}</dd><dt>Round</dt><dd>{p?.round??"Unavailable"}</dd><dt>Saved</dt><dd>{saveTime(meta.savedAt)}</dd><dt>Scenario version</dt><dd>Version {meta.versionOrdinal}</dd></dl>}
  <p className="ef-caption">{row.baseRevisionId===null?"Initial snapshot":base?.cabinet?"Based on "+saveTime(base.cabinet.savedAt):base?"Based on an earlier retained snapshot":"Earlier base revision is not in this listing"}{meta?.outcome==="conflict"?" / Accepted as a divergent branch":""}</p>
  {!available?<p className="ef-cabinet-dependency" role="status">{meta.dependencyStatus==="historical"?"This snapshot requires an earlier scenario version. Historical retrieval is not enabled.":"The required scenario version is currently unavailable."} Your snapshot is retained; no replacement version will be substituted.</p>:matches.length?<label className="ef-community-copy">Exact local scenario copy<select className="ef-community-input" value={copy} onChange={e=>setSelected(e.target.value)} disabled={locked}>
    <option value="">Choose exact local copy</option>{matches.map(x=><option key={x.localScenarioId} value={x.localScenarioId}>{copyLabel(matches,x,"name","localScenarioId")}</option>)}
   </select><span className="ef-caption">The local copy and its required version will be verified before restore.</span></label>:<p className="ef-caption">No linked local scenario for this exact version. Install the matching Workshop version first.</p>}
  <div className="ef-community-actions"><button type="button" className="ef-button" data-variant="primary" disabled={locked||!copy||!available} onClick={()=>controller.proposeRestore(row.revisionId,copy)}>Restore new copy</button>
   {head&&head!==row.revisionId&&<button type="button" className="ef-button" disabled={locked} onClick={()=>controller.proposeHead(row.campaignId,row.revisionId)}>Make current</button>}</div>
  <details className="ef-cabinet-details"><summary>Snapshot details</summary><p className="ef-caption ef-community-identity">Revision: {row.revisionId}<br/>Base: {row.baseRevisionId??"None"}<br/>Required version: {row.scenarioVersionId}<br/>SHA-256: {row.sha256}</p></details>
 </article>;
}
function UploadCandidates({state,controller,initialGameId}){
 const [selected,setSelected]=useState(initialGameId??"");
 const items=state.cloud?.uploadCandidates??[],candidate=items.find(x=>x.localGameId===selected);
 const locked=!!state.busy||!!state.intent||state.privateBlocked;
 if(!state.uploadEnabled||!state.cloud)return null;
 const base=state.cloud.revisions.find(x=>x.revisionId===candidate?.baseRevisionId);
 const linked=candidate&&state.cloud.localScenarioCandidates.find(x=>x.localScenarioId===candidate.localScenarioId);
 return <section className="ef-panel ef-community-confirm ef-cabinet-upload" aria-label="Prepare a private cloud upload">
  <h3 className="ef-heading">Upload a local campaign</h3>
  <p>Prepare a fixed snapshot of your progress. Nothing is uploaded until you confirm.</p>
  {selected&&!candidate&&<p className="ef-caption">The selected campaign is not currently eligible for backup. Choose another campaign or check its scenario version.</p>}
  {items.length?<><label className="ef-community-copy">Local campaign to upload<select className="ef-community-input" value={candidate?.localGameId??""} onChange={e=>setSelected(e.target.value)} disabled={locked}><option value="">Choose a local campaign</option>{items.map(x=><option value={x.localGameId} key={x.localGameId}>{copyLabel(items,x,"name","localGameId")}</option>)}</select></label>
   {candidate&&<><p>{linked?.name??"Linked scenario"}{base?.cabinet?" / version "+base.cabinet.versionOrdinal:""}</p><p className="ef-caption">{candidate.newCampaign?"Create a new private cloud campaign":base?.cabinet?"Continue the local branch based on "+saveTime(base.cabinet.savedAt):"Continue the linked local branch"}</p><details className="ef-cabinet-details"><summary>Local identity</summary><p className="ef-caption ef-community-identity">{candidate.localGameId}<br/>Required version: {candidate.versionId}</p></details></>}
   <div className="ef-community-actions"><button type="button" className="ef-button" data-variant="primary" disabled={locked||!candidate} onClick={()=>void controller.proposeUpload(candidate.localGameId)}>Prepare private upload</button></div></>:<p className="ef-caption">No eligible local campaigns with current, linked Workshop versions are listed.</p>}
 </section>;
}
function Cloud({state,controller,initialGameId}){
 const [campaign,setCampaign]=useState(""),[page,setPage]=useState(0);
 const cloud=state.cloud,locked=!!state.busy||!!state.intent||state.privateBlocked;
 const heads=new Map((cloud?.revisions??[]).map(x=>[x.revisionId,x]));
 const current=cloud?.campaigns.find(x=>x.campaignId===campaign)??(cloud?.campaigns.length===1?cloud.campaigns[0]:null);
 const rows=current?cloud.revisions.filter(x=>x.campaignId===current.campaignId).sort((a,b)=>Number(b.revisionId===current.headRevisionId)-Number(a.revisionId===current.headRevisionId)||(b.cabinet?.savedAt??"").localeCompare(a.cabinet?.savedAt??"")||a.revisionId.localeCompare(b.revisionId)):[];
 const count=Math.ceil(rows.length/12),at=Math.max(0,Math.min(page,count-1));
 const nameOf=c=>c.headRevisionId?cloudSnapshotTitle(heads.get(c.headRevisionId)):"Awaiting first accepted snapshot";
 return <section className="ef-cabinet-cloud" aria-label="Private cloud saves">
  <div className="ef-community-actions"><button type="button" className="ef-button" data-variant="primary" disabled={!!state.busy} onClick={()=>void controller.refreshCloud()}>Refresh private saves</button>{state.uploadRecoveryEnabled&&<button type="button" className="ef-button" disabled={!!state.busy||!!state.intent} onClick={()=>void controller.recoverUpload()}>Recover interrupted upload</button>}</div>
  {state.cloudRecoveryNotice&&!state.privateBlocked&&<p role="status">{communityMessage(state.cloudRecoveryNotice)}</p>}
  {state.cloudError&&<p role="alert">{communityMessage(state.cloudError)}</p>}
  {state.busy==="cloud"?<p role="status">Reading private revisions...</p>:cloud===null?<p className="ef-caption">Load your current cloud history. Local campaigns are not uploaded automatically.</p>:<>
   <section className="ef-panel ef-community-quota" aria-label="Cloud storage allowance"><h3 className="ef-heading">Storage allowance</h3><div className="ef-cabinet-quota-values"><strong>{formatCommunityBytes(cloud.chargedBytes)} used</strong><span>{formatCommunityBytes(cloud.quotaBytes-cloud.chargedBytes)} available</span></div><progress value={cloud.chargedBytes} max={cloud.quotaBytes} aria-label="Charged cloud storage"/><p className="ef-caption">{formatCommunityBytes(cloud.quotaBytes)} total. Pending or retained storage may count toward this allowance.</p></section>
   <UploadCandidates state={state} controller={controller} initialGameId={initialGameId}/>
   <header className="ef-discovery-shelf-heading"><h3 className="ef-heading">Your cloud campaigns</h3><span className="ef-caption">{cloud.campaigns.length} {cloud.campaigns.length===1?"campaign":"campaigns"}</span></header>
   {cloud.campaigns.length===0?<div className="ef-panel ef-community-section"><p>No private cloud campaigns are listed.</p><p className="ef-caption">Your local campaigns remain on this device.</p></div>:<label className="ef-community-copy">Cloud campaign<select className="ef-community-input" value={current?.campaignId??""} onChange={e=>{setCampaign(e.target.value);setPage(0);}} disabled={!!state.busy}>
    <option value="">Choose a campaign</option>{cloud.campaigns.map(x=><option value={x.campaignId} key={x.campaignId}>{nameOf(x)}{cloud.campaigns.filter(y=>nameOf(y)===nameOf(x)).length>1?" ("+short(x.campaignId)+")":""}</option>)}</select></label>}
   {current&&<><div className="ef-cabinet-history-heading"><h3 className="ef-heading">{nameOf(current)}</h3><p className="ef-caption">{rows.length} retained revision{rows.length===1?"":"s"}. Selecting a current revision never overwrites a local campaign.</p><details className="ef-cabinet-details"><summary>Campaign identity</summary><p className="ef-caption ef-community-identity">{current.campaignId}</p></details></div><div className="ef-cabinet-history">{rows.slice(at*12,(at+1)*12).map(row=><Revision key={row.revisionId} row={row} head={current.headRevisionId} cloud={cloud} controller={controller} locked={locked}/>)}</div>
    {count>1&&<div className="ef-community-actions"><button type="button" className="ef-button" disabled={at===0} onClick={()=>setPage(at-1)}>Previous</button><span>Page {at+1} of {count}</span><button type="button" className="ef-button" disabled={at===count-1} onClick={()=>setPage(at+1)}>Next</button></div>}</>}
  </>}
  <p className="ef-caption">{state.uploadEnabled?"Manual private snapshot uploads only. Automatic synchronization is not enabled.":"Upload and automatic synchronization are not enabled in this QA service."}</p>
 </section>;
}
// Only explicitly composed QA code supplies this state owner. The normal
// private Community menu can import this view but never constructs a controller.
export default function ErafieldCommunityWorkbench({controller:owner,onOpenScenarios,onOpenGames,initialTab="workshop",cabinetOnly=false,initialUploadGameId=null,shellHosted=false,headingProvided=false,localScenarios=[]}){
 const state=useSyncExternalStore(owner.subscribe,owner.getSnapshot,owner.getSnapshot);
 const [tab,setTab]=useState(cabinetOnly?"cloud":["cloud","publish"].includes(initialTab)?initialTab:"workshop");
 const [actionError,setActionError]=useState(null);
 // Only the explicit shell composition opts into automatic read operations.
 // Never create a transport, retry a failed read, or replay a mutation here.
 useEffect(()=>{
  if(!shellHosted||cabinetOnly||tab==="publish"&&owner.ordinaryPublication)return;
  const action=nextCommunityRead(owner.getSnapshot(),tab);
  if(!action)return;
  void owner[action.method](...action.args).catch(()=>setActionError("The service could not complete this read."));
 },[owner,shellHosted,cabinetOnly,tab,state]);
 // The controller is authoritative even between React renders. Ignore duplicate
 // clicks while busy and surface rejected stale actions instead of leaking a promise.
 const controller={getSnapshot:owner.getSnapshot};
 for(const name of ["listWrittenReviews","loadOwnReview","submitWrittenReview","withdrawWrittenReview","submitReviewReport","retryReview","stopReviewRetry","loadCreator","loadSocial","rateScenario","bookmarkScenario","loadBookmarks","connect","search","refreshCloud","recoverUpload","proposeInstall","proposeRestore","proposeHead","proposeUpload","refreshReviewed","proposePublication","refreshCreatorSources","chooseCreatorSource","proposeSubmission","recoverSubmission","cancel","confirm","retry","stopRetrying","clearResult"]){
  controller[name]=(...args)=>{if(owner.getSnapshot().busy)return;setActionError(null);try{const result=owner[name](...args);if(result?.catch)result.catch(()=>setActionError("The selection is no longer available. Review the current state."));}catch{setActionError("The selection is no longer available. Review the current state.");}};
 }
 return <section className="ef-community" data-shell-hosted={shellHosted&&!cabinetOnly?"true":undefined} aria-label={cabinetOnly?"Cabinet cloud saves":"erafield isolated Community workbench"}>
  <header className="ef-community-intro">{(cabinetOnly||!headingProvided)&&<h2 className="ef-heading">{cabinetOnly?"Private cloud saves":"Community"}</h2>}<p className="ef-caption" role="status">Private QA preview · synthetic service · not production</p></header>
  {cabinetOnly?<div className="ef-community-actions"><button type="button" className="ef-button" onClick={onOpenGames}>Back to local campaigns</button></div>:shellHosted?<nav className="ef-hub-nav" aria-label="Community"><button type="button" aria-pressed={tab==="workshop"} onClick={()=>setTab("workshop")}>Discover</button>{state.socialEnabled&&<button type="button" aria-pressed={tab==="bookmarks"} disabled={!!state.busy||!!state.intent} onClick={()=>setTab("bookmarks")}>Saved scenarios</button>}{state.publishEnabled&&<button type="button" className="ef-button ef-hub-creator" aria-pressed={tab==="publish"} onClick={()=>setTab("publish")}>Creator Studio</button>}</nav>:<div className="ef-community-actions ef-community-nav"><button type="button" className="ef-button" aria-pressed={tab==="workshop"} onClick={()=>setTab("workshop")}>Workshop</button>{state.publishEnabled&&<button type="button" className="ef-button" aria-pressed={tab==="publish"} onClick={()=>setTab("publish")}>Publish</button>}{!shellHosted&&<><button type="button" className="ef-button" aria-pressed={tab==="cloud"} onClick={()=>setTab("cloud")}>Cloud saves</button><button type="button" className="ef-button" onClick={onOpenScenarios}>Scenario Atlas</button><button type="button" className="ef-button" onClick={onOpenGames}>The Cabinet</button></>}</div>}
  {actionError&&<p role="alert">{actionError}</p>}
  {state.reviewPending&&!state.privateBlocked&&state.busy!=="review-mutation"&&<section className="ef-panel ef-community-section" aria-label="Review operation recovery"><p role="status">A review operation could not be verified. Retry the exact earlier operation or stop without assuming it was cancelled.</p><div className="ef-community-actions"><button className="ef-button" type="button" disabled={!!state.busy||!!state.intent} onClick={()=>void controller.retryReview()}>Retry review operation</button><button className="ef-button" type="button" disabled={!!state.busy} onClick={()=>controller.stopReviewRetry()}>Stop retrying review operation</button></div></section>}
  {state.phase!=="ready"?<section className="ef-panel ef-community-section"><p role="status">{state.phase==="connecting"?"Checking service capability...":state.capabilityError?communityMessage(state.capabilityError):"Connect the explicitly composed QA service."}</p><button type="button" className="ef-button" disabled={!!state.busy} onClick={()=>void controller.connect()}>{shellHosted?"Retry connection":"Connect QA service"}</button></section>:<>
   {tab==="publish"&&state.publishEnabled?<>
    {state.intent&&!["publication","submission"].includes(state.intent.kind)||state.result&&!["publication","submission"].includes(state.result.kind)?<ActionResult state={state} controller={controller}/>:null}
    {owner.ordinaryPublication?(state.ordinaryPublication?<OrdinaryWorkshopPublication model={state.ordinaryPublication} actions={owner.ordinaryPublication} localScenarios={localScenarios}/>:<p role="status">Loading your Workshop collection...</p>):<WorkshopPublication shellHosted={shellHosted} localScenarios={localScenarios} state={state} controller={controller} dossier={["publication","submission"].includes(state.intent?.kind)||["publication","submission"].includes(state.result?.kind)?<ActionResult state={state} controller={controller}/>:null}/>}
   </>:<><ActionResult state={state} controller={controller}/>{tab==="cloud"?<Cloud state={state} controller={controller} initialGameId={initialUploadGameId}/>:<ErafieldCommunityDiscovery key={tab} state={state} controller={controller} shellHosted={shellHosted} initialMode={tab==="bookmarks"?"bookmarks":"browse"} onDiscover={()=>setTab("workshop")} onOpenScenarios={onOpenScenarios}/>}</>}
  </>}
 </section>;
}
