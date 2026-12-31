import {useEffect,useRef,useState,useSyncExternalStore} from "react";
import ListingEditor from "./ErafieldWorkshopListingEditor.jsx";
import OrdinaryWorkshopPublication from "./ErafieldOrdinaryWorkshopPublication.jsx";
import {CreatorPublicationManager} from "./ErafieldWorkshopLifecycle.jsx";
import {ordinaryWorkshopBridge} from "../../runtime/erafieldOrdinaryWorkshop.js";
import {getNativeWorkshopPresentation,getWorkshopAccountScope} from "../../runtime/erafieldNativeWorkshopPresentation.js";
const none=()=>null,subscribeNone=()=>()=>{},emptyPublications=Object.freeze({revision:0,pages:Object.freeze([]),error:null}),noPublications=()=>emptyPublications;
const labels={committed:"Published successfully. Your listing has been updated.",outcome_unknown:"We could not confirm whether your publication was saved. Check its status before trying again.",reconciliation_required:"A previous publication needs attention. Resume that request first.",rejected:"Your world could not be published. Check its status before trying again.",unavailable:"The Workshop is unavailable right now. Please try again.",session_changed:"Your account changed.",sign_in_required:"Sign in to publish.",cancelled:"Publication cancelled.",not_found:"No publication was found for this request. Resume the same upload to try again.",reserved:"Your upload is reserved. Resume it to finish publishing.",terminal:"This request is closed. Refresh your publications.",busy:"Another operation is in progress.",wait_expired:"The Workshop is taking too long. Please try again.",invalid_input:"Check the file and listing details.",file_too_large:"This file is too large to share. Choose a ZIP or JSON file under 50 MB.",file_invalid:"This file could not be opened as a world. Check that it is a complete world export.",file_changed:"The file changed while it was being opened. Choose it again.",file_complex:"This world contains more data than the Workshop currently supports."};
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
 const guard=useRef({seq:0,busy:false}),[editor,setEditor]=useState(null);
 const openEditor=target=>{if(!verified||!loaded||guard.current.busy||pending)return;setSource(null);setMessage("");setDiagnostic(null);setEditor({target});};
 const closeEditor=()=>{if(guard.current.busy||pending)return;setSource(null);setMessage("");setDiagnostic(null);setEditor(null);};
 const current=(seq)=>guard.current.seq===seq&&getWorkshopAccountScope(controller)===account&&controller?.getPresentationEpoch?.()===epoch;
 async function refreshPending(seq){const list=await api.pending();if(!current(seq))return;if(list.phase==="available"){setPending(list.operations[0]??null);setLoaded(true);if(list.resolved==="committed"){setSource(null);setEditor(null);setMessage(labels.committed);}else if(list.resolved)setMessage(labels[list.resolved]??labels.unavailable);}else{setLoaded(false);setMessage(list.phase==="busy"?"Could not check unfinished uploads. Refresh to try again.":labels[list.phase]??labels.unavailable);return;}
  return list;
 }
 // The manager owns library reads. Only an explicit refresh in the editor
 // needs to recheck the selected version while the manager is unmounted.
 async function refreshEditorListings(seq){
  if(!lifecycle||!current(seq))return;
  let afterId=null;
  for(let i=0;i<5;i++){
   if(!current(seq)||guard.current.busy)return;
   const r=await lifecycle.readOwnPublications(afterId,i===0);
   if(!current(seq)||r.phase!=="accepted"||!r.value.next)return;
   afterId=r.value.next;
  }
 }
 // Discover unfinished uploads independently of the Community account check.
 useEffect(()=>{
  const seq=++guard.current.seq;
  guard.current.busy=false;
  setSource(null);setEditor(null);setPending(null);setMessage("");setDiagnostic(null);setBusy(false);setLoaded(false);
  if(api&&verified&&epoch!==null){
   setBusy(true);guard.current.busy=true;
   void refreshPending(seq).then(list=>{
    if(current(seq)&&list?.resolved==="committed")lifecycle?.invalidatePublications();
   }).catch(()=>{if(current(seq))setMessage(labels.unavailable);}).finally(()=>{
    if(current(seq)){guard.current.busy=false;setBusy(false);}
   });
  }
  return()=>{guard.current.seq++;};
 },[controller,account,epoch,verified,api,lifecycle]);
 async function run(fn,kind){
  if(!verified||guard.current.busy)return {phase:"busy"};
  const seq=guard.current.seq;
  guard.current.busy=true;setBusy(true);setMessage("");setDiagnostic(null);
  try{
   const r=await fn();
   if(!current(seq))return {phase:"session_changed"};
   if(r.phase==="selected")setSource(r);
   else if(kind==="publish"||kind==="retry"||kind==="check"){
    if(kind==="check")setDiagnostic(r.trace??[]);
    setMessage(labels[r.phase]??labels.unavailable);
    if(r.phase==="committed"){setSource(null);setEditor(null);}
    setLoaded(false);
    const list=await refreshPending(seq);
    if(current(seq)&&(r.phase==="committed"||list?.resolved==="committed"))lifecycle?.invalidatePublications();
   }else if(r.phase!=="cancelled"){
    if(kind==="choose")setSource(null);
    setMessage(kind==="choose"&&r.phase==="unavailable"?"Could not open this world. Choose the file again.":labels[r.phase]??labels.unavailable);
   }
   return r;
  }catch{
   if(current(seq)){setLoaded(false);setMessage(labels.unavailable);}
   return {phase:"unavailable"};
  }finally{
   if(current(seq)){guard.current.busy=false;setBusy(false);}
  }
 }
 async function refresh(){
  const seq=guard.current.seq;
  let resolved;
  const r=await run(async()=>{
   const list=await refreshPending(seq);
   resolved=list?.resolved;
   return {phase:list?.phase==="available"?"cancelled":list?.phase??"unavailable"};
  },"refresh");
  if(r.phase!=="cancelled"||!current(seq))return;
  if(editor?.target&&resolved!=="committed")await refreshEditorListings(seq).catch(()=>{});
  else lifecycle?.invalidatePublications();
 }
 if(!api)return null;
 const model={source,creations,pending,message:message||((editor||pending)&&publications.error?"Could not load your published worlds. Refresh to try again.":""),diagnostic,busy:busy||verified&&!loaded,canRefresh:!busy,privateBlocked:!verified};
 const actions={refresh,chooseFile:()=>run(api.chooseFile,"choose"),chooseScenario:id=>run(()=>api.chooseScenario(id),"choose"),publish:v=>run(()=>api.publish(v),"publish"),retry:()=>run(()=>api.retry(pending.requestId),"retry"),check:()=>run(()=>api.check(pending.requestId),"check")};
 return editor?.metadata&&!pending?<ListingEditor controller={controller} row={editor.target} onBack={closeEditor} onSaved={()=>{closeEditor();setMessage("Listing saved.");}}/>:editor||pending?<OrdinaryWorkshopPublication key={editor?.target?.scenarioId??"new"} model={model} actions={actions} localScenarios={localScenarios} target={editor?.target??null} onBack={closeEditor} recoveryOnly={!editor}/>:<div className="ef-workshop-library">
  <CreatorPublicationManager controller={controller} onUpdate={row=>openEditor(row)} onEdit={row=>{if(!verified||!loaded||guard.current.busy||pending)return;setEditor({target:row,metadata:true});setMessage("");}} onCreate={()=>openEditor(null)} creatorLocked={model.busy||model.privateBlocked}/>
  {model.message&&<p className="ef-workshop-feedback" role="status">{model.message}</p>}
  {verified&&!loaded&&<button type="button" className="ef-button" disabled={busy} onClick={actions.refresh}>Check unfinished uploads</button>}
 </div>;
}
