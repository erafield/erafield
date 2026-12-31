// Renderer presentation only. The native IPC and service remain authoritative.
// A pending write is never silently repeated with a new request identity.
import {isErafieldAccountController} from './erafieldAccountController.js';
import {communityBrowseCache} from './communityBrowseCache.js';
import {browserPublishedCoverStore} from './erafieldPublishedCoverStore.js';
const controllers=new WeakMap(),scopes=new WeakMap();
// Presentation scope only. Native authority remains independently checked.
// An opaque native security epoch permits ignoring activity/persistence-only updates.
export function getWorkshopAccountScope(controller){
 const snapshot=controller?.getSnapshot?.();if(!snapshot)return null;
 if(!snapshot.securityEpoch||snapshot.phase!=="verified"){scopes.delete(controller);return snapshot;}
 const prior=scopes.get(controller);
 if(prior?.securityEpoch===snapshot.securityEpoch&&prior.presentationEpoch===snapshot.presentationEpoch&&JSON.stringify(prior.assurance)===JSON.stringify(snapshot.assurance))return prior;
 const scope=Object.freeze({phase:snapshot.phase,assurance:snapshot.assurance,presentationEpoch:snapshot.presentationEpoch,securityEpoch:snapshot.securityEpoch});scopes.set(controller,scope);return scope;
}
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>typeof v[x]==='function');
const readActions=new Set(['community','state','ownReview','ownPublications','ownVersions','ownListing','savedScenarios']);
const writeActions=new Set(['rate','bookmark','removeBookmark','writeReview','reportReview','withdraw','editListing']);
const requestId=i=>i?.operation==='community'?i.payload?.requestId:i?.requestId;
const result=phase=>Object.freeze({phase});
const valid=s=>s?.phase==='verified'&&s.assurance?.emailVerified===true&&s.assurance?.profileComplete===true;
export const getNativeWorkshopPresentation=c=>isErafieldAccountController(c)?controllers.get(c)??null:null;
export function registerNativeWorkshopPresentation({controller,desktop=false,currentOrigin,workshop=null,staff=null}={}){
 if(!desktop||currentOrigin!=='http://127.0.0.1:4180'||!isErafieldAccountController(controller)||!(exact(workshop,['action','reviews'])||exact(workshop,['action','reviews','savedScenarios']))||staff!==null&&!exact(staff,['run'])||controllers.has(controller))return null;
 return bindWorkshop(controller,workshop,staff,currentOrigin);
}
export function registerBrowserWorkshopPresentation(controller,services) {
 if (!isErafieldAccountController(controller) || !services?.workshop || controllers.has(controller)) return null;
 return bindWorkshop(controller,services.workshop,null);
}
function bindWorkshop(controller,workshop,staff,currentOrigin=globalThis.location?.origin) {
 const savedScenariosEnabled=exact(workshop,['action','reviews','savedScenarios']);
 let disposed=false,busy=false,pending=null,notice=null,prior=getWorkshopAccountScope(controller),view=Object.freeze({busy:false,pending:null,notice:null,revision:0}),generation=0,revision=0;
 // The detail page automatically requests reviews, rating and own review.
 // Their POSTs and binary downloads share one large-transfer slot. Reserve
 // the next turn for this click, without queuing behind an account write.
 let readDone=null,transfer=false;
 async function withTransfer(start,current=()=>true){
  if(disposed||typeof start!=='function')return result('unavailable');
  if(transfer||busy&&!readDone)return result('busy');
  const mine=generation,scope=getWorkshopAccountScope(controller),priorRead=readDone;
  transfer=true;emit();
  try{
   if(priorRead)await priorRead;
   if(disposed||generation!==mine||getWorkshopAccountScope(controller)!==scope||!current())return result('selection_changed');
   return await start();
  }finally{transfer=false;if(!disposed)emit();}
 }
 const listeners=new Set(),publicationListeners=new Set();
 const emptyPublications=Object.freeze({revision:0,pages:Object.freeze([]),error:null});
 let publications=emptyPublications,publicationRevision=0;
 const pages=new Map(),flights=new Map();
 function emitPublications(error=publications.error){
  publications=Object.freeze({revision:publicationRevision,pages:Object.freeze([...pages.entries()].map(([afterId,page])=>Object.freeze({afterId,page}))),error});
  for(const f of [...publicationListeners])try{f();}catch{/* Notify remaining publication subscribers. */}
 }
 function invalidatePublications(){publicationRevision++;pages.clear();flights.clear();emitPublications(null);}
 // The cache belongs to this controller and authority scope, not either view.
 // The first page and every cursor have exactly one in-flight request.
 function readOwnPublications(afterId=null,refresh=false){
  if(disposed||!valid(getWorkshopAccountScope(controller))||getWorkshopAccountScope(controller)!==prior)return Promise.resolve(result('sign_in_required'));
  if(afterId!==null&&(typeof afterId!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(afterId)))return Promise.resolve(result('invalid_input'));
  if(flights.has(afterId))return flights.get(afterId);
  if(refresh&&afterId===null)invalidatePublications();
  if(pages.has(afterId)&&!pending)return Promise.resolve(Object.freeze({phase:'accepted',value:pages.get(afterId)}));
  const mine=publicationRevision,scope=prior;
  // Defer dispatch until the shared promise is visible to both subscribers.
  const p=Promise.resolve().then(()=>mine===publicationRevision&&scope===getWorkshopAccountScope(controller)&&!disposed?call('action',{operation:'ownPublications',afterId,limit:25}):result('session_changed')).then(r=>{
   if(disposed||mine!==publicationRevision||scope!==getWorkshopAccountScope(controller))return result('session_changed');
   if(r.phase==='accepted'&&Array.isArray(r.value?.items)){
    const page=Object.freeze({items:Object.freeze(r.value.items.map(x=>Object.freeze({...x}))),next:r.value.next??null});
    pages.set(afterId,page);emitPublications(null);return Object.freeze({phase:'accepted',value:page});
   }
   if(r.phase==='accepted')r=result('unavailable');
   emitPublications(r.phase);return r;
  }).finally(()=>{if(flights.get(afterId)===p)flights.delete(afterId);});
  flights.set(afterId,p);return p;
 }
 const emit=()=>{
  view=Object.freeze({busy:busy||transfer,pending:pending?Object.freeze({operation:pending.input?.operation??'previous session',requestId:requestId(pending.input)??null,canReplay:!!requestId(pending.input)&&pending.checked,canCheck:!!pending.input}):null,notice,revision});
  for(const f of [...listeners])try{f();}catch{/* Notify remaining activity subscribers. */}
 };
 // Short-lived presentation data only, scoped to this controller and
 // authority. Never serve a command, Staff read or reconciliation from it.
 const details=new Map();
 let detailEpoch=0;
 function clearDetails(){detailEpoch++;details.clear();}
 async function detail(kind,input,initial){
  const key=JSON.stringify([kind,input]),scope=getWorkshopAccountScope(controller);
  if(disposed||scope!==prior||pending||busy||transfer||!valid(scope))return call(kind,input);
  const known=details.get(key);
  if(initial&&known&&performance.now()<known.until)return structuredClone(known.reply);
  details.delete(key);
  const epoch=detailEpoch;
  const reply=await call(kind,input);
  if(!disposed&&epoch===detailEpoch&&scope===getWorkshopAccountScope(controller)&&reply.phase==='accepted'){
   details.set(key,{reply:structuredClone(reply),until:performance.now()+30000});
   while(details.size>36)details.delete(details.keys().next().value);
  }
  return reply;
 }
 const unsubscribe=controller.subscribe(()=>{
  const next=getWorkshopAccountScope(controller);if(next===prior)return;prior=next;generation++;clearDetails();invalidatePublications();
  if(pending){pending={input:null,kind:null,checked:false,snapshot:null};notice='An operation from the previous session remains unconfirmed. Verify the current account and load its current state before submitting a new change.';}
  emit();
 });
 const route=(kind,input)=>kind==='reviews'?workshop.reviews(input):kind==='staff'?staff.run(input):input.operation==='savedScenarios'?workshop.savedScenarios(input):workshop.action(input);
 const isMutation=(kind,i)=>kind==='action'?(i?.operation==='community'?!!requestId(i):writeActions.has(i?.operation)):kind==='staff'&&i?.operation==='decide';
 function checkedInput(kind,input){
  if(!input||typeof input!=='object'||Array.isArray(input))return null;
  if(kind==='action'&&!readActions.has(input.operation)&&!writeActions.has(input.operation)||kind==='staff'&&(!staff||!['page','decide'].includes(input.operation))||!['reviews','action','staff'].includes(kind))return null;
  if(kind==='action'&&input.operation==='savedScenarios'&&!savedScenariosEnabled)return null;
  try{return Object.freeze(structuredClone(input));}catch{return null;}
 }
 async function call(kind,raw,{replay=false,recheck=false}={}){
  const input=checkedInput(kind,raw);if(disposed||!input)return result('invalid_input');if(busy||transfer)return result('busy');
  const mut=isMutation(kind,input),guest=kind==='reviews',snapshot=getWorkshopAccountScope(controller),mine=generation;
  if(!guest&&!valid(snapshot))return result('sign_in_required');
  if(kind==='staff'&&snapshot.assurance.mfaSatisfied!==true)return result('mfa_required');
  if(mut&&pending&&!replay)return result('outcome_unknown');
  let release;
  if(!mut&&kind!=='staff')readDone=new Promise(resolve=>{release=resolve;});
  busy=true;emit();let r;
  try{
   r=await route(kind,input);
   if(disposed||generation!==mine||getWorkshopAccountScope(controller)!==snapshot)r=result(mut?'outcome_unknown':'session_changed');
   else if(!r||typeof r.phase!=='string')r=result(mut?'outcome_unknown':'unavailable');
  }catch{r=result(mut?'outcome_unknown':'unavailable');}
  finally{busy=false;readDone=null;release?.();}
  if(mut&&['accepted','outcome_unknown'].includes(r.phase)){clearDetails();communityBrowseCache.clear();}
  if(!disposed){
   if(mut&&['withdraw','editListing'].includes(input.operation)&&['accepted','outcome_unknown'].includes(r.phase)){
    // Metadata edits and withdrawal can change public artwork without changing the version.
    browserPublishedCoverStore(currentOrigin)?.invalidate(input);invalidatePublications();
   }
   if(mut&&r.phase==='outcome_unknown'){
    pending=generation===mine&&getWorkshopAccountScope(controller)===snapshot?{input,kind,snapshot,checked:false}:{input:null,kind:null,snapshot:null,checked:false};
    notice='The operation outcome is unknown. Do not submit a new request to repeat it.';
   }else if(mut&&replay&&r.phase==='accepted'){pending=null;revision++;notice='The exact original request was acknowledged. Reload the current state; the receipt may describe an earlier revision.';}
   else if(mut&&replay&&r.phase!=='accepted'){notice='The original operation remains unconfirmed; its retry was not acknowledged.';}
   else if(!mut&&r.phase==='accepted'&&!guest&&!recheck&&pending&&!pending.input){pending=null;notice='Current account state loaded. The previous session operation remains unconfirmed; no request was repeated.';}
   emit();
  }
  return r;
 }
 async function recheck(){
  if(!pending?.input||getWorkshopAccountScope(controller)!==pending.snapshot)return result('session_changed');
  const p=pending,i=p.input;let k='action',v;
  if(p.kind==='staff'){k='staff';v={operation:'page',kind:i.kind,afterId:null,limit:25};}
  else if(i.operation==='community')v={operation:'community',payload:{operation:'receipt',originalId:requestId(i)}};
  else if(i.operation==='writeReview')v={operation:'ownReview',scenarioId:i.scenarioId};
  else if(i.operation==='reportReview'){k='reviews';v={scenarioId:i.scenarioId,versionId:i.versionId,afterId:null,limit:24};}
  else if(i.operation==='editListing')v={operation:'ownListing',scenarioId:i.scenarioId,versionId:i.versionId};
  else if(i.operation==='withdraw')v={operation:'ownPublications',afterId:null,limit:25};
  else if(i.operation==='removeBookmark'){if(!savedScenariosEnabled){notice='Reload your saved worlds to reconcile this removal. No automatic retry is available.';emit();return result('unavailable');}v={operation:'savedScenarios',afterId:null,limit:25};}
  else v={operation:'state',scenarioId:i.scenarioId,versionId:i.versionId};
  const r=await call(k,v,{recheck:true});
  const targetUnavailable=r.phase==='rejected'&&['SCENARIO_VERSION_NOT_PUBLIC','SCENARIO_NOT_PUBLIC','REVIEW_VERSION_UNAVAILABLE','REVIEW_NOT_PUBLIC','OWN_PUBLICATION_NOT_FOUND'].includes(r.code);
  if(pending===p&&targetUnavailable&&!requestId(i)){pending=null;revision++;notice='The original version is no longer available. Its earlier operation remains unconfirmed; no change was applied to another version. Reload the current listing.';emit();}
  else if(pending===p&&(r.phase==='accepted'||targetUnavailable&&requestId(i))){
   if(i.operation==='community'&&r.value?.recorded===true){pending=null;revision++;notice='The original change was recorded. Refresh Community to see the current result.';}
   else if(!requestId(i)){pending=null;revision++;notice=i.operation==='removeBookmark'?'Current collection page read. The original removal outcome is not established; reload your collection before choosing another change.':'Current version state verified. Reload the displayed activity before choosing another change.';}
   else if(i.operation==='writeReview'&&r.value?.review?.revisionId===i.requestId){pending=null;revision++;notice='The original review revision was verified as the current head. Reload your review.';}
   else{p.checked=true;notice='Current state checked; the original outcome is not established. You may explicitly replay the identical request, without creating a new request ID.';}
   emit();
  }
  return r;
 }
 // Reads yield to an active Workshop transfer or foreground action. Queued
 // commands never follow a change of account, assurance or presentation.
 let communityTail=Promise.resolve();
 function community(payload){
  const scope=getWorkshopAccountScope(controller),mine=generation;
  if(!valid(scope)||disposed)return Promise.resolve({ok:false,code:'sign_in_required'});
  let input;
  try{input=structuredClone({operation:'community',payload});}catch{return Promise.resolve({ok:false,code:'invalid_input'});}
  const run=async()=>{
   // A passive detail read may take longer than the old five-second
   // deadline. Its own transport already has a deadline. Let the next
   // Community operation run before another automatic detail read starts.
   if(readDone&&!transfer)await readDone;
   if(busy||transfer)await new Promise(resolve=>{
    const finish=()=>{clearTimeout(timer);listeners.delete(check);resolve();};
    const check=()=>{if(!busy&&!transfer||mine!==generation)finish();};
    const timer=setTimeout(finish,5000);
    listeners.add(check);
   });
   if(disposed||scope!==getWorkshopAccountScope(controller)||mine!==generation)return {ok:false,code:'session_changed'};
   const r=await call('action',input);
   return r.phase==='accepted'?{ok:true,value:r.value}:{ok:false,code:r.code??r.phase};
  };
  const next=communityTail.then(run,run);
  communityTail=next.catch(()=>{});
  return next;
 }
 const api=Object.freeze({
  community,
  withTransfer,savedScenariosEnabled,staffEnabled:!!staff,getSnapshot:()=>view,subscribe(f){if(disposed||typeof f!=='function')return ()=>{};listeners.add(f);return()=>listeners.delete(f);},
  getPublicationSnapshot:()=>getWorkshopAccountScope(controller)===prior?publications:emptyPublications,subscribePublications(f){if(disposed||typeof f!=='function')return ()=>{};publicationListeners.add(f);return()=>publicationListeners.delete(f);},readOwnPublications,invalidatePublications(){communityBrowseCache.clear();invalidatePublications();},
  action:(v,initial=false)=>['state','ownReview'].includes(v?.operation)?detail('action',v,initial):call('action',v),
  reviews:(v,initial=false)=>detail('reviews',v,initial),staff:v=>call('staff',v),recheck,
  replay(){const p=pending;return requestId(p?.input)&&p.checked&&p.snapshot===getWorkshopAccountScope(controller)?call(p.kind,p.input,{replay:true}):Promise.resolve(result('unavailable'));},
  dispose(){if(disposed)return;disposed=true;generation++;pending=null;notice=null;unsubscribe();clearDetails();listeners.clear();invalidatePublications();publicationListeners.clear();controllers.delete(controller);}
 });
 controllers.set(controller,api);return api;
}
