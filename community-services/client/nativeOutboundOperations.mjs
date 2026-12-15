// Trusted native queue composition. No renderer-supplied policy, lineage,
// owner, request identity, bytes or review receipt. A host must provide real
// source/rights/lineage resolution and exact dispatch authorization.
import {randomUUID,createHash} from 'node:crypto';
import {exact,uuid,digest} from '../api/contentWriterContracts.mjs';
const result=(phase,extra={})=>Object.freeze({phase,...extra});
const local=v=>typeof v==='string'&&v.length>0&&v.length<=256&&/^[a-z0-9][a-z0-9-]*$/.test(v)&&!/[^a-z0-9-]/.test(v);
const text=v=>typeof v==='string'&&v.length>=1&&v.length<=512&&v.trim()===v&&!/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(v);
const categories=['historical','alternate-history','fictional','modern-day'];
const categoryList=v=>Array.isArray(v)&&v.length>=1&&v.length<=4&&new Set(v).size===v.length&&v.every(x=>categories.includes(x));
const tags=v=>Array.isArray(v)&&v.length<=10&&new Set(v).size===v.length&&v.every(x=>typeof x==='string'&&x.length>=2&&x.length<=32&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(x)&&!/[^a-z0-9-]/.test(x));
const nullable=v=>v===null||uuid(v);
const sha=b=>createHash('sha256').update(b).digest('hex');
function draftInput(v){
 if(v?.kind==='cloud'&&exact(v,['kind','localId'])&&local(v.localId))return Object.freeze({...v});
 if(v?.kind==='workshop'&&exact(v,['kind','localId','title','categories','tags'])&&local(v.localId)&&text(v.title)&&categoryList(v.categories)&&tags(v.tags))return Object.freeze({...v,categories:Object.freeze([...v.categories]),tags:Object.freeze([...v.tags])});
 return null;
}
export function createNativeOutboundOperations({content,nativeOperations,profileId,getAccountState,resolveDraft,authorizeDispatch,workshopOnly=false}={}){
 if(typeof workshopOnly!=='boolean'||!uuid(profileId)||!['listPrepared','dispatchReviewed'].every(k=>typeof content?.[k]==='function')||!['stagePublication',...(workshopOnly?[]:['stageCloudUpload'])].every(k=>typeof nativeOperations?.[k]==='function')||![getAccountState,resolveDraft,authorizeDispatch].every(v=>typeof v==='function'))throw Error('INVALID_NATIVE_OUTBOUND_CONFIG');
 let busy=false,closed=false;
 const account=()=>{try{const x=getAccountState();return x?.phase==='verified'&&uuid(x.account?.accountId)&&x.account.emailVerified===true&&x.account.profileComplete===true?x:null;}catch{return null;}};
 const live=(selected,current)=>!closed&&account()===selected&&current();
 async function run(fn){
  if(closed)return result('unavailable');if(busy)return result('busy');busy=true;
  try{return await fn();}catch{return result('unavailable');}finally{busy=false;}
 }
 async function own(selected,current){
  const r=await content.listPrepared();
  if(!live(selected,current))return result('selection_changed');
  if(r.phase!=='available')return result(r.phase);
  return result('available',{operations:Object.freeze(r.operations.filter(o=>o.localSource.profileId===profileId&&(!workshopOnly||o.kind==='workshop'))),unlinkedPending:r.unlinkedPending});
 }
 function projection(o){
  const m=o.metadata,w=o.kind==='workshop';
  return Object.freeze({requestId:o.requestId,kind:o.kind,localId:o.localSource.localId,title:w?m.title:null,bytes:w?m.bytes:m.saveBytes,sha256:w?m.sha256:m.saveSha256,phase:o.phase,nextAction:o.nextAction,fingerprint:o.fingerprint,terminal:o.terminal,conflict:!w&&o.receipt?.outcome==='conflict',targetId:w?o.receipt?.scenarioId??m.scenarioId:m.campaignId,versionId:w?o.receipt?.versionId??null:o.receipt?.revisionId??null});
 }
 function list(current=()=>true){
  return run(async()=>{const selected=account();if(!selected)return result('sign_in_required');
   const r=await own(selected,current);
   return r.phase==='available'?result('available',{operations:Object.freeze(r.operations.map(projection))}):r;
  });
 }
 function prepare(raw,current=()=>true){
  const input=draftInput(raw);if(!input||typeof current!=='function'||workshopOnly&&input.kind!=='workshop')return Promise.resolve(result('invalid_input'));
  return run(async()=>{
   const selected=account();if(!selected)return result('sign_in_required');
   const history=await own(selected,current);if(history.phase!=='available')return history;
   if(history.unlinkedPending!==0)return result('legacy_recovery_required');
   // No recapture until the previous immutable operation for this local
   // source is terminal. Account/profile/source history is not proof of
   // campaign lineage or ownership: the host must resolve that explicitly.
   const prior=history.operations.filter(o=>o.kind===input.kind&&o.localSource.localId===input.localId);
   if(prior.some(o=>!o.terminal))return result('existing_operation');
   const requestId=randomUUID();
   const query=Object.freeze({profileId,accountId:selected.account.accountId,requestId,input,history:Object.freeze(prior)});
   const m=await resolveDraft(query);
   if(!m)return result('review_required');
   if(!live(selected,current))return result('selection_changed');
   const stillCurrent=()=>live(selected,current);
   if(input.kind==='cloud'){
    if(!exact(m,['campaignId','baseRevisionId','gameVersion'])||!uuid(m.campaignId)||!nullable(m.baseRevisionId)||!text(m.gameVersion)||m.gameVersion.length>128)return result('review_required');
    return await nativeOperations.stageCloudUpload(input.localId,{requestId,...m},stillCurrent);
   }
   if(!exact(m,['scenarioId','expectedVersionId','license','notice','reviewId','submissionEvidenceSha256'])||!nullable(m.scenarioId)||!nullable(m.expectedVersionId)||(m.scenarioId===null)!==(m.expectedVersionId===null)||!uuid(m.reviewId)||!digest(m.submissionEvidenceSha256)||!m.license||typeof m.notice!=='string')return result('review_required');
   return await nativeOperations.stagePublication(input.localId,{requestId,title:input.title,categories:input.categories,tags:input.tags,...m},stillCurrent);
  });
 }
 function act(requestId,action,fingerprint,current=()=>true){
  if(!uuid(requestId)||!['reserve','upload','reconcile'].includes(action)||!digest(fingerprint)||typeof current!=='function')return Promise.resolve(result('invalid_input'));
  return run(async()=>{
   const selected=account();if(!selected)return result('sign_in_required');
   const stillCurrent=()=>live(selected,current);
   if(!stillCurrent())return result('selection_changed');
   return content.dispatchReviewed(requestId,action,fingerprint,(o,bytes)=>{
    if(!stillCurrent()||workshopOnly&&o.kind!=='workshop'||o.localSource.profileId!==profileId||o.fingerprint!==fingerprint||o.nextAction!==action)return false;
    const p=projection(o);
    if(bytes.length!==p.bytes||sha(bytes)!==p.sha256)return false;
    // The policy gets the exact journal descriptor and detached original
    // archive, not a recapture. Consent to a digest is not a rights grant.
    const query=Object.freeze({profileId,accountId:selected.account.accountId,requestId,action,fingerprint,packageSha256:p.sha256,packageBytes:p.bytes});
    const approval=authorizeDispatch(query,o,bytes);
    return exact(approval,[...Object.keys(query),'reviewSha256'])&&Object.keys(query).every(k=>approval[k]===query[k])&&digest(approval.reviewSha256)&&stillCurrent();
   },stillCurrent);
  });
 }
 return Object.freeze({list,prepare,act,dispose(){closed=true;}});
}
