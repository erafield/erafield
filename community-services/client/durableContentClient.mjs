// Trusted native-host coordinator. The persistent journal is written before
// any mutation; a new process must reconcile the old identity before replay.
// No automatic sync, local campaign changes or renderer-facing authority.
import {createHash} from 'node:crypto';
import {uuid,digest} from '../api/contentWriterContracts.mjs';
const result=(phase,extra={})=>Object.freeze({phase,...extra});
const phases=new Set(['reserved','committed','unavailable','not_found','rejected','session_invalid','session_changed','sign_in_required','account_incomplete','invalid_input','reserve_required','reconciliation_required','outcome_unknown','busy']);
export function createDurableContentClient({journal,client,getAccountState,workshopOnly=false,ordinaryWorkshop=false}={}){
 if(!['stage','read','list','begin','finish'].every(k=>typeof journal?.[k]==='function')||
 !['restore','reserve','upload','reconcile'].every(k=>typeof client?.[k]==='function')||typeof getAccountState!=='function'||typeof workshopOnly!=='boolean'||typeof ordinaryWorkshop!=='boolean'||ordinaryWorkshop&&!workshopOnly)throw Error('INVALID_DURABLE_CONTENT_CLIENT');
 const allowed=(kind,m)=>kind==='workshop'?(Object.hasOwn(m??{},'mediaType')===ordinaryWorkshop):!workshopOnly&&kind==='cloud';
 let busy=false,closed=false;
 const intents=new Map(),grants=new Map();
 function account(){
  try{const s=getAccountState();return s?.phase==='verified'&&uuid(s.account?.accountId)&&s.account.emailVerified===true&&s.account.profileComplete===true?s:null;}catch{return null;}
 }
 const current=s=>!closed&&account()===s;
 function summary(x){
  const s=x.state;
  return Object.freeze({requestId:x.header.metadata.requestId,kind:x.header.kind,phase:s.pending?'reconciliation_required':s.last?.phase??'staged',receipt:s.receipt,terminal:s.terminal});
 }
 async function exclusive(run){
  if(closed)return result('unavailable');
  if(busy)return result('busy');busy=true;
  try{return await run();}catch{return result('journal_unavailable');}finally{busy=false;}
 }
 function stage(kind,metadata,bytes,localSource=null){
  if(!allowed(kind,metadata)||ordinaryWorkshop&&localSource!==null)return Promise.resolve(result('invalid_input'));
  return exclusive(async()=>{
   const selected=account();if(!selected)return result('sign_in_required');
   const x=await journal.stage({kind,ownerId:selected.account.accountId,metadata,localSource},bytes);
   return current(selected)?result('staged',{operation:summary(x)}):result('session_changed');
  });
 }
 function list(){
  return exclusive(async()=>{
   const selected=account();if(!selected)return result('sign_in_required');
   const out=[];
   for(const id of await journal.list()){
    const x=await journal.read(id);if(!current(selected))return result('session_changed');
    if(x.header.ownerId===selected.account.accountId&&allowed(x.header.kind,x.header.metadata))out.push(summary(x));
   }
   return current(selected)?result('available',{operations:Object.freeze(out)}):result('session_changed');
  });
 }
 function descriptor(x,selected){
  if(!x.header.localSource)return null;
  const s=x.state,id=x.header.metadata.requestId;
  const nextAction=s.terminal?null:s.pending?'reconcile':!s.last?'reserve':s.last.op==='reconcile'&&['reserved','not_found'].includes(s.last.phase)?'reserve':s.last.op==='reserve'&&s.last.phase==='reserved'&&grants.get(id)===selected&&intents.has(id)?'upload':'reconcile';
  const view={...summary(x),metadata:x.header.metadata,localSource:x.header.localSource,nextAction,sequence:s.sequence};
  return Object.freeze({...view,fingerprint:createHash('sha256').update(JSON.stringify(view)).digest('hex')});
 }
 function listPrepared(){
  return exclusive(async()=>{
   const selected=account();if(!selected)return result('sign_in_required');
   const out=[];let unlinkedPending=0;
   for(const id of await journal.list()){
    const x=await journal.read(id);if(!current(selected))return result('session_changed');
    if(x.header.ownerId===selected.account.accountId&&allowed(x.header.kind,x.header.metadata)){if(x.header.localSource)out.push(descriptor(x,selected));else if(!x.state.terminal)unlinkedPending++;}
   }
   return current(selected)?result('available',{operations:Object.freeze(out),unlinkedPending}):result('session_changed');
  });
 }
 async function run(id,op,review=null){
  if(!uuid(id))return result('invalid_input');
  return exclusive(async()=>{
   const selected=account();if(!selected)return result('sign_in_required');
   const base={requestId:id},x=await journal.read(id),s=x.state;
   if(!current(selected)||x.header.ownerId!==selected.account.accountId||!allowed(x.header.kind,x.header.metadata))return result('sign_in_required');
   if(x.header.localSource&&!review)return result('review_required',base);
   let d=null;
   if(review){
    d=descriptor(x,selected);
    if(!d||d.fingerprint!==review.fingerprint||d.nextAction!==op||!review.isCurrent())return result('selection_changed',base);
    // Re-read and hash-check the actual durable bytes before dispatch. The
    // synchronous host policy gets a detached copy; it cannot change the send.
    if(review.authorize(d,Buffer.from(x.bytes))!==true)return result('review_required',base);
    if(!current(selected)||!review.isCurrent())return result('selection_changed',base);
   }
   if(op!=='reconcile'&&s.terminal)return result('terminal',base);
   if(op==='reserve'&&(s.pending||s.last&&!(s.last.op==='reconcile'&&['reserved','not_found'].includes(s.last.phase))))return result('reconciliation_required',base);
   if(op==='upload'&&(s.pending||s.last?.op!=='reserve'||s.last.phase!=='reserved'||grants.get(id)!==selected))return result('reconciliation_required',base);
   grants.delete(id);
   let intent=op==='upload'?intents.get(id):null;
   if(op==='upload'&&!intent)return result('reconciliation_required',base);
   if(!intent)intent=client.restore(x.header.kind,x.header.ownerId,x.header.metadata,{receipt:s.receipt,committed:s.committed});
   intents.delete(id);
   // A journal failure before dispatch cannot mutate remotely.
   await journal.begin(id,op);
   let response;
   try{
    const fence=()=>current(selected)&&(!review||review.isCurrent());
    if(!fence())response=result('session_changed',base);
    else if(review&&review.authorize(d,Buffer.from(x.bytes))!==true)response=result('rejected',base);
    else if(!fence())response=result('session_changed',base);
    else response=await (op==='upload'?client.upload(intent,x.bytes,fence):client[op](intent,fence));
   }
   catch{response=result('outcome_unknown',base);}
   const valid=response&&response.requestId===id&&phases.has(response.phase);
   const phase=valid?response.phase:'outcome_unknown';
   try{
    // Do not return an unpersisted remote success. A pending begin is the
    // restart recovery boundary if persistence of the outcome fails.
    const durable=await journal.finish(id,op,phase,valid?response.receipt??null:null);
    if(!current(selected))return result('session_changed',base);
    if(op==='reserve'&&phase==='reserved'&&durable.receipt){grants.set(id,selected);intents.set(id,intent);}
    return result(phase,{...base,...(valid&&response.receipt?{receipt:durable.receipt}:{})});
   }catch{return result(op==='reconcile'?'journal_unavailable':'outcome_unknown',base);}
  });
 }
 return Object.freeze({stage,list,listPrepared,reserve:id=>run(id,'reserve'),upload:id=>run(id,'upload'),reconcile:id=>run(id,'reconcile'),
  dispatchReviewed(id,op,fingerprint,authorize,isCurrent){
   if(!['reserve','upload','reconcile'].includes(op)||!digest(fingerprint)||typeof authorize!=='function'||typeof isCurrent!=='function')return Promise.resolve(result('invalid_input'));
   return run(id,op,{fingerprint,authorize,isCurrent});
  },
  dispose(){closed=true;grants.clear();intents.clear();}});
}
