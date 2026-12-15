import {useEffect,useRef,useState,useSyncExternalStore} from "react";
import OrdinaryWorkshopPublication from "./ErafieldOrdinaryWorkshopPublication.jsx";
import {ordinaryWorkshopBridge} from "../../runtime/erafieldOrdinaryWorkshop.js";
import {getNativeWorkshopPresentation,getWorkshopAccountScope} from "../../runtime/erafieldNativeWorkshopPresentation.js";
const none=()=>null,subscribeNone=()=>()=>{},emptyPublications=Object.freeze({revision:0,pages:Object.freeze([]),error:null}),noPublications=()=>emptyPublications;
const labels={committed:"Published successfully. Your listing has been updated.",outcome_unknown:"We could not confirm whether your publication was saved. Check its status before trying again.",reconciliation_required:"A previous publication needs attention. Resume that request first.",rejected:"The service rejected this publication. Check its current status before retrying.",unavailable:"The Workshop could not confirm the request. Try checking its status again.",session_changed:"Your account changed.",sign_in_required:"Sign in to publish.",cancelled:"Publication cancelled.",not_found:"No publication was found for this request. Resume the same upload to try again.",reserved:"Your upload is reserved. Resume it to finish publishing.",terminal:"This request is closed. Refresh your publications.",busy:"Another operation is in progress.",wait_expired:"The active Workshop read did not finish in time. Check or resume the same upload again.",invalid_input:"Check the file and listing details."};
// Unmount the private form synchronously on actual authority invalidation.
const studioScopes=new WeakMap();let studioScopeSequence=0;
export function OrdinaryWorkshopStudio(props){
 const {controller}=props;
 const account=useSyncExternalStore(controller?.subscribe??subscribeNone,controller?()=>getWorkshopAccountScope(controller):none,controller?()=>getWorkshopAccountScope(controller):none);
 if(account&&!studioScopes.has(account))studioScopes.set(account,++studioScopeSequence);
 return <OrdinaryWorkshopStudioView key={account?studioScopes.get(account):"unavailable"} {...props} account={account}/>;
}
function OrdinaryWorkshopStudioView({controller,account,localScenarios=[]}){
 const api=ordinaryWorkshopBridge(),lifecycle=getNativeWorkshopPresentation(controller);
 const verified=account?.phase==="verified"&&account.assurance?.emailVerified===true&&account.assurance?.profileComplete===true;
 const epoch=controller?.getPresentationEpoch?.()??null;
 const publications=useSyncExternalStore(lifecycle?.subscribePublications??subscribeNone,lifecycle?.getPublicationSnapshot??noPublications,lifecycle?.getPublicationSnapshot??noPublications);
 const creations=[...new Map(publications.pages.flatMap(x=>x.page.items).filter(x=>x.visibility==="published").map(x=>[x.scenarioId,x])).values()];
 const [source,setSource]=useState(null),[pending,setPending]=useState(null),[message,setMessage]=useState(""),[diagnostic,setDiagnostic]=useState(null),[busy,setBusy]=useState(false),[loaded,setLoaded]=useState(false);
 const guard=useRef({seq:0,busy:false});
 const current=(seq)=>guard.current.seq===seq&&getWorkshopAccountScope(controller)===account&&controller?.getPresentationEpoch?.()===epoch;
 async function refreshPending(seq){const list=await api.pending();if(!current(seq))return;if(list.phase==="available"){setPending(list.operations[0]??null);setLoaded(true);if(list.resolved==="committed"){setSource(null);setMessage(labels.committed);}else if(list.resolved)setMessage(labels[list.resolved]??labels.unavailable);}else{setLoaded(false);setMessage(list.phase==="busy"?"Could not load pending uploads while another operation is active. Refresh upload and listings to check again.":labels[list.phase]??labels.unavailable);return;}
  return list;
 }
 // Listing reads do not hold local pending discovery or disable confirmed recovery.
 // Stop pagination as soon as foreground work starts; the worker arbitrates an already active read.
 async function loadListings(seq,force=false){
  if(!lifecycle||!current(seq))return;
  let afterId=null;
  for(let i=0;i<5;i++){
   if(!current(seq)||guard.current.busy)return;
   const r=await lifecycle.readOwnPublications(afterId,force&&i===0);
   if(!current(seq)||r.phase!=="accepted"||!r.value.next)return;
   afterId=r.value.next;
  }
 }
 useEffect(()=>{const seq=++guard.current.seq;guard.current.busy=false;setSource(null);setPending(null);setMessage("");setDiagnostic(null);setBusy(false);setLoaded(false);if(api&&verified&&epoch!==null){setBusy(true);guard.current.busy=true;void refreshPending(seq).then(list=>{if(current(seq)){guard.current.busy=false;setBusy(false);if(list?.phase==="available")void loadListings(seq).catch(()=>{});}}).catch(()=>{if(current(seq)){guard.current.busy=false;setBusy(false);setMessage(labels.unavailable);}});}return()=>{guard.current.seq++;};},[controller,account,epoch,verified,api,lifecycle]);
 async function run(fn,kind){if(!verified||guard.current.busy)return {phase:"busy"};const seq=guard.current.seq;let reloadListings=false;guard.current.busy=true;setBusy(true);setMessage("");setDiagnostic(null);try{const r=await fn();if(!current(seq))return {phase:"session_changed"};if(r.phase==="selected")setSource(r);else if(kind==="publish"||kind==="retry"||kind==="check"){if(kind==="check")setDiagnostic(r.trace??[]);setMessage(labels[r.phase]??labels.unavailable);if(r.phase==="committed")setSource(null);setLoaded(false);const list=await refreshPending(seq);reloadListings=r.phase==="committed"||list?.resolved==="committed";if(reloadListings)lifecycle?.invalidatePublications();}else if(r.phase!=="cancelled"){if(kind==="choose")setSource(null);setMessage(labels[r.phase]??labels.unavailable);}return r;}catch{if(current(seq)){setLoaded(false);setMessage(labels.unavailable);}return {phase:"unavailable"};}finally{if(current(seq)){guard.current.busy=false;setBusy(false);if(reloadListings)void loadListings(seq).catch(()=>{});}}}
 if(!api)return null;
 return <><button type="button" className="ef-button" disabled={!verified||busy} onClick={()=>{const seq=guard.current.seq;void run(async()=>{const list=await refreshPending(seq);return {phase:list?.phase==="available"?"cancelled":list?.phase??"unavailable"};},"refresh").then(r=>{if(r.phase==="cancelled"&&current(seq))void loadListings(seq,true).catch(()=>{});});}}>Refresh upload and listings</button><OrdinaryWorkshopPublication key={account?.securityEpoch??epoch??"signed-out"} model={{source,creations,pending,message:message||(publications.error?"Could not load your published listings. Refresh to choose an update.":""),diagnostic,busy:busy||verified&&!loaded,privateBlocked:!verified}} localScenarios={localScenarios} actions={{chooseFile:()=>run(api.chooseFile,"choose"),chooseScenario:id=>run(()=>api.chooseScenario(id),"choose"),publish:v=>run(()=>api.publish(v),"publish"),retry:()=>run(()=>api.retry(pending.requestId),"retry"),check:()=>run(()=>api.check(pending.requestId),"check")}}/></>;
}
