// Renderer presentation only. The native IPC and service remain authoritative.
// A pending write is never silently repeated with a new request identity.
import {isErafieldAccountController} from './erafieldAccountController.js';
const controllers=new WeakMap();
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>typeof v[x]==='function');
const readActions=new Set(['state','ownReview','ownPublications','ownVersions','savedScenarios']);
const writeActions=new Set(['rate','bookmark','removeBookmark','writeReview','reportReview','withdraw']);
const result=phase=>Object.freeze({phase});
const valid=s=>s?.phase==='verified'&&s.assurance?.emailVerified===true&&s.assurance?.profileComplete===true;
export const getNativeWorkshopPresentation=c=>isErafieldAccountController(c)?controllers.get(c)??null:null;
export function registerNativeWorkshopPresentation({controller,desktop=false,currentOrigin,workshop=null,staff=null}={}){
 if(!desktop||currentOrigin!=='http://127.0.0.1:4180'||!isErafieldAccountController(controller)||!(exact(workshop,['action','reviews'])||exact(workshop,['action','reviews','savedScenarios']))||staff!==null&&!exact(staff,['run'])||controllers.has(controller))return null;
 const savedScenariosEnabled=exact(workshop,['action','reviews','savedScenarios']);
 let disposed=false,busy=false,pending=null,notice=null,prior=controller.getSnapshot(),view=Object.freeze({busy:false,pending:null,notice:null,revision:0}),generation=0,revision=0;
 const listeners=new Set();
 const emit=()=>{
  view=Object.freeze({busy,pending:pending?Object.freeze({operation:pending.input?.operation??'previous session',requestId:pending.input?.requestId??null,canReplay:!!pending.input?.requestId&&pending.checked,canCheck:!!pending.input}):null,notice,revision});
  for(const f of [...listeners])try{f();}catch{}
 };
 const unsubscribe=controller.subscribe(()=>{
  const next=controller.getSnapshot();if(next===prior)return;prior=next;generation++;
  if(pending){pending={input:null,kind:null,checked:false,snapshot:null};notice='An operation from the previous session remains unconfirmed. Verify the current account and load its current state before submitting a new change.';}
  emit();
 });
 const route=(kind,input)=>kind==='reviews'?workshop.reviews(input):kind==='staff'?staff.run(input):input.operation==='savedScenarios'?workshop.savedScenarios(input):workshop.action(input);
 const isMutation=(kind,i)=>kind==='action'?writeActions.has(i?.operation):kind==='staff'&&i?.operation==='decide';
 function checkedInput(kind,input){
  if(!input||typeof input!=='object'||Array.isArray(input))return null;
  if(kind==='action'&&!readActions.has(input.operation)&&!writeActions.has(input.operation)||kind==='staff'&&(!staff||!['page','decide'].includes(input.operation))||!['reviews','action','staff'].includes(kind))return null;
  if(kind==='action'&&input.operation==='savedScenarios'&&!savedScenariosEnabled)return null;
  try{return Object.freeze(structuredClone(input));}catch{return null;}
 }
 async function call(kind,raw,{replay=false,recheck=false}={}){
  const input=checkedInput(kind,raw);if(disposed||!input)return result('invalid_input');if(busy)return result('busy');
  const mut=isMutation(kind,input),guest=kind==='reviews',snapshot=controller.getSnapshot(),mine=generation;
  if(!guest&&!valid(snapshot))return result('sign_in_required');
  if(kind==='staff'&&snapshot.assurance.mfaSatisfied!==true)return result('mfa_required');
  if(mut&&pending&&!replay)return result('outcome_unknown');
  busy=true;emit();let r;
  try{
   r=await route(kind,input);
   if(disposed||generation!==mine||controller.getSnapshot()!==snapshot)r=result(mut?'outcome_unknown':'session_changed');
   else if(!r||typeof r.phase!=='string')r=result(mut?'outcome_unknown':'unavailable');
  }catch{r=result(mut?'outcome_unknown':'unavailable');}
  finally{busy=false;}
  if(!disposed){
   if(mut&&r.phase==='outcome_unknown'){
    pending=generation===mine&&controller.getSnapshot()===snapshot?{input,kind,snapshot,checked:false}:{input:null,kind:null,snapshot:null,checked:false};
    notice='The operation outcome is unknown. Do not submit a new request to repeat it.';
   }else if(mut&&replay&&r.phase==='accepted'){pending=null;revision++;notice='The exact original request was acknowledged. Reload the current state; the receipt may describe an earlier revision.';}
   else if(mut&&replay&&r.phase!=='accepted'){notice='The original operation remains unconfirmed; its retry was not acknowledged.';}
   else if(!mut&&r.phase==='accepted'&&!guest&&!recheck&&pending&&!pending.input){pending=null;notice='Current account state loaded. The previous session operation remains unconfirmed; no request was repeated.';}
   emit();
  }
  return r;
 }
 async function recheck(){
  if(!pending?.input||controller.getSnapshot()!==pending.snapshot)return result('session_changed');
  const p=pending,i=p.input;let k='action',v;
  if(p.kind==='staff'){k='staff';v={operation:'page',kind:i.kind,afterId:null,limit:25};}
  else if(i.operation==='writeReview')v={operation:'ownReview',scenarioId:i.scenarioId};
  else if(i.operation==='reportReview'){k='reviews';v={scenarioId:i.scenarioId,versionId:i.versionId,afterId:null,limit:24};}
  else if(i.operation==='withdraw')v={operation:'ownPublications',afterId:null,limit:25};
  else if(i.operation==='removeBookmark'){if(!savedScenariosEnabled){notice='Reload your saved scenarios to reconcile this removal. No automatic retry is available.';emit();return result('unavailable');}v={operation:'savedScenarios',afterId:null,limit:25};}
  else v={operation:'state',scenarioId:i.scenarioId,versionId:i.versionId};
  const r=await call(k,v,{recheck:true});
  const targetUnavailable=r.phase==='rejected'&&['SCENARIO_VERSION_NOT_PUBLIC','SCENARIO_NOT_PUBLIC','REVIEW_VERSION_UNAVAILABLE','REVIEW_NOT_PUBLIC','OWN_PUBLICATION_NOT_FOUND'].includes(r.code);
  if(pending===p&&targetUnavailable&&!i.requestId){pending=null;revision++;notice='The original version is no longer available. Its earlier operation remains unconfirmed; no change was applied to another version. Reload the current listing.';emit();}
  else if(pending===p&&(r.phase==='accepted'||targetUnavailable&&i.requestId)){
   if(!i.requestId){pending=null;revision++;notice=i.operation==='removeBookmark'?'Current collection page read. The original removal outcome is not established; reload your collection before choosing another change.':'Current version state verified. Reload the displayed activity before choosing another change.';}
   else if(i.operation==='writeReview'&&r.value?.review?.revisionId===i.requestId){pending=null;revision++;notice='The original review revision was verified as the current head. Reload your review.';}
   else{p.checked=true;notice='Current state checked; the original outcome is not established. You may explicitly replay the identical request, without creating a new request ID.';}
   emit();
  }
  return r;
 }
 const api=Object.freeze({
  savedScenariosEnabled,staffEnabled:!!staff,getSnapshot:()=>view,subscribe(f){if(disposed||typeof f!=='function')return ()=>{};listeners.add(f);return()=>listeners.delete(f);},
  action:v=>call('action',v),reviews:v=>call('reviews',v),staff:v=>call('staff',v),recheck,
  replay(){const p=pending;return p?.input?.requestId&&p.checked&&p.snapshot===controller.getSnapshot()?call(p.kind,p.input,{replay:true}):Promise.resolve(result('unavailable'));},
  dispose(){if(disposed)return;disposed=true;generation++;pending=null;notice=null;unsubscribe();listeners.clear();controllers.delete(controller);}
 });
 controllers.set(controller,api);return api;
}
