// Production native policy for the independently reviewed Beta scope.
// A verified service archive and native user consent are necessary but are
// not a rights grant. All distribution/source decisions are independently
// reviewed, immutable and bound to the exact admitted geography.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {regularConnectedPath} from "./erafieldConnectedRuntimeVerification.mjs";
const hash=b=>createHash("sha256").update(b).digest("hex");
const canonical=v=>JSON.stringify(v,(_k,x)=>x&&typeof x==="object"&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
const digest=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const uuid=v=>typeof v==="string"&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v)&&v!=="00000000-0000-0000-0000-000000000000";
const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const equal=(a,b)=>canonical(a)===canonical(b);
const size=v=>Number.isSafeInteger(v)&&v>0&&v<=50_000_000;
const text=(v,max)=>typeof v==="string"&&v.length>0&&v.length<=max&&v.trim()===v&&!/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(v);
const local=v=>typeof v==="string"&&/^[a-z0-9][a-z0-9-]{0,255}$/.test(v);
const categories=["historical","alternate-history","fictional","modern-day"];
const list=(v,min,max,valid)=>Array.isArray(v)&&v.length>=min&&v.length<=max&&new Set(v).size===v.length&&v.every(valid);
const notice=v=>typeof v==="string"&&v.trim()&&Buffer.byteLength(v)<=65536&&!v.includes("\0");
const license=v=>exact(v,["id","name","url"])&&text(v.id,128)&&text(v.name,512)&&text(v.url,2048);
const demand=(v,m="Incomplete reviewed native content policy.")=>{if(!v)throw Error(m);};
const reviewedInstallKeys=["scenarioId","versionId","packageSha256","packageBytes","noticeSha256","reviewSha256"];
const creatorKeys=["profileId","accountId","localScenarioId","nativeSourceId","projectionSha256","title","categories","tags","scenarioId","expectedVersionId","license","notice","reviewId","submissionEvidenceSha256","reviewSha256"];
const draftKeys=["kind","localId","title","categories","tags"];
const project=b=>({schema:b.schema,version:b.version,mode:b.mode,scenario:b.scenario,data:b.data,assets:b.assets});
const selector=r=>({kind:"workshop",localId:r.localScenarioId,title:r.title,categories:r.categories,tags:r.tags});
const selectorHash=(profileId,accountId,input)=>hash(canonical({profileId,accountId,input:{...input,categories:[...input.categories].sort(),tags:[...input.tags].sort()}}));
function metadata(r,requestId,packageSha256,packageBytes){
 return {requestId,scenarioId:r.scenarioId,expectedVersionId:r.expectedVersionId,title:r.title,sha256:packageSha256,bytes:packageBytes,categories:[...r.categories].sort(),tags:[...r.tags].sort(),profileId:r.profileId,localScenarioId:r.localScenarioId,nativeSourceId:r.nativeSourceId,reviewId:r.reviewId,localProjectionSha256:r.projectionSha256,licenseDeclarationSha256:hash(JSON.stringify(r.license)),licenseNoticeSha256:hash(Buffer.from(r.notice)),submissionEvidenceSha256:r.submissionEvidenceSha256};
}
export function createProductionContentPolicy({admission,appData,paths,reviewFile,assertCustody}={}){
 demand(admission?.schema==="erafield-connected-desktop-admission/9"&&admission.mode==="production-full"&&admission.communityLifecycle?.cloudEnabled===false&&digest(admission.contentPolicyReviewSha256)&&digest(admission.geographyEvidenceSha256)&&typeof assertCustody==="function");
 demand(typeof appData==="string"&&path.isAbsolute(appData)&&paths?.root===path.join(appData,"erafield-private-desktop")&&paths.data===path.join(paths.root,"server","data"));
 const st=regularConnectedPath(reviewFile);demand(st.size>0&&st.size<=2_000_000);
 const bytes=fs.readFileSync(reviewFile);demand(hash(bytes)===admission.contentPolicyReviewSha256);
 const r=JSON.parse(bytes);
 demand(exact(r,["schema","origin","reviewedBy","geographyEvidenceSha256","installations","publications"])&&r.schema==="erafield-native-content-review/1"&&r.origin===admission.origin&&text(r.reviewedBy,128)&&r.geographyEvidenceSha256===admission.geographyEvidenceSha256&&Array.isArray(r.installations)&&r.installations.length<=2048&&Array.isArray(r.publications)&&r.publications.length<=256);
 const installs=new Map(),creators=new Map(),drafts=new Map();
 for(const x of r.installations){
  demand(exact(x,reviewedInstallKeys)&&uuid(x.scenarioId)&&uuid(x.versionId)&&size(x.packageBytes)&&[x.packageSha256,x.noticeSha256,x.reviewSha256].every(digest));
  const k=x.scenarioId+"/"+x.versionId;demand(!installs.has(k));installs.set(k,x);
 }
 for(const x of r.publications){
  demand(exact(x,creatorKeys)&&[x.profileId,x.accountId,x.nativeSourceId,x.reviewId].every(uuid)&&local(x.localScenarioId)&&!["default","modern-day-classic"].includes(x.localScenarioId)&&!x.localScenarioId.startsWith("workshop-")&&[x.projectionSha256,x.submissionEvidenceSha256,x.reviewSha256].every(digest)&&text(x.title,512)&&list(x.categories,1,4,v=>categories.includes(v))&&list(x.tags,0,10,v=>typeof v==="string"&&v.length>=2&&v.length<=32&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(v))&&license(x.license)&&notice(x.notice)&&((x.scenarioId===null&&x.expectedVersionId===null)||uuid(x.scenarioId)&&uuid(x.expectedVersionId)));
  const k=selectorHash(x.profileId,x.accountId,selector(x)),ck=x.profileId+"/"+x.accountId+"/"+x.localScenarioId;demand(!drafts.has(k)&&!creators.has(ck));drafts.set(k,x);creators.set(ck,x);
 }
 let pending=null,lost=false;
 function current(){
  if(lost)return false;
  try{const s=regularConnectedPath(reviewFile);if(assertCustody()===true&&s.size===bytes.length&&hash(fs.readFileSync(reviewFile))===admission.contentPolicyReviewSha256)return true;}catch{}
  lost=true;pending=null;return false;
 }
 function reviewWorkshopSelection(input){
  if(!current()||!exact(input,["scenarioId","versionId","packageBytes"]))return false;
  const x=installs.get(input.scenarioId+"/"+input.versionId);return !!x&&x.packageBytes===input.packageBytes;
 }
 function reviewWorkshopArchive(entry){
  const rec=entry?.receipt,x=installs.get(rec?.scenarioId+"/"+rec?.versionId);
  return current()&&!!x&&rec.packageBytes===x.packageBytes&&rec.sha256===x.packageSha256&&Buffer.isBuffer(entry.bytes)&&entry.bytes.length===x.packageBytes&&hash(entry.bytes)===x.packageSha256&&entry.inspection?.sha256===x.packageSha256&&entry.inspection?.bytes===x.packageBytes&&entry.inspection?.dependencies?.tiled?.length===0&&entry.inspection?.dependencies?.unsupported?.length===0;
 }
 function authorize(query,input){
  if(!current()||!exact(query,["operation","profileId","inputSha256"])||!uuid(query.profileId)||!digest(query.inputSha256)||hash(canonical(input))!==query.inputSha256)return null;
  let approval=null;
  if(query.operation==="install-scenario"){
   const rec=input?.receipt;
   if(!exact(input,["bundle","notice","receipt"])||!rec||rec.profileId!==query.profileId||rec.accountId!==null||!uuid(rec.requestId)||!notice(input.notice))return null;
   const x=installs.get(rec.scenarioId+"/"+rec.versionId);
   if(x&&rec.packageSha256===x.packageSha256&&rec.packageBytes===x.packageBytes&&rec.noticeSha256===x.noticeSha256&&hash(Buffer.from(input.notice))===x.noticeSha256)approval=x.reviewSha256;
  }else if(query.operation==="capture-creator"&&pending){
   const x=pending.review;
   if(query.profileId===x.profileId&&input?.source?.status==="candidate"&&input.source.sourceId===x.nativeSourceId&&input.source.localScenarioId===x.localScenarioId&&input?.bundle?.scenario?.id===x.localScenarioId&&hash(canonical(project(input.bundle)))===x.projectionSha256){
    pending.captured=true;approval=x.reviewSha256;
   }
  }
  return approval&&current()?Object.freeze({...query,reviewSha256:approval}):null;
 }
 function resolveDraft(q){
  pending=null;
  if(!current()||!exact(q,["profileId","accountId","requestId","input","history"])||![q.profileId,q.accountId,q.requestId].every(uuid)||!exact(q.input,draftKeys)||q.input.kind!=="workshop"||!Array.isArray(q.history)||q.history.length>128||!q.history.every(o=>o.terminal===true))return null;
  let x;try{x=drafts.get(selectorHash(q.profileId,q.accountId,q.input));}catch{return null;}
  if(!x)return null;
  // A prior committed publication is not permission to mint another new one.
  // An update must match the independently reviewed remote version.
  const committed=q.history.filter(o=>o.kind==="workshop"&&o.phase==="committed"&&o.receipt);
  if(x.scenarioId===null&&committed.length||committed.length&& !committed.some(o=>o.receipt.scenarioId===x.scenarioId&&o.receipt.versionId===x.expectedVersionId))return null;
  pending={review:x,requestId:q.requestId,captured:false};
  return structuredClone({scenarioId:x.scenarioId,expectedVersionId:x.expectedVersionId,license:x.license,notice:x.notice,reviewId:x.reviewId,submissionEvidenceSha256:x.submissionEvidenceSha256});
 }
 function reviewOutbound(q,inspection){
  const selected=pending;pending=null;
  if(!current()||!selected?.captured||!exact(q,["kind","profileId","accountId","metadataSha256","packageSha256","packageBytes","captureReviewSha256"])||q.kind!=="workshop")return null;
  const x=selected.review;
  if(q.profileId!==x.profileId||q.accountId!==x.accountId||q.captureReviewSha256!==x.reviewSha256||!digest(q.packageSha256)||!size(q.packageBytes)||inspection?.sha256!==q.packageSha256||inspection?.bytes!==q.packageBytes||inspection?.dependencies?.tiled?.length!==0||inspection?.dependencies?.unsupported?.length!==0)return null;
  if(q.metadataSha256!==hash(canonical(metadata(x,selected.requestId,q.packageSha256,q.packageBytes))))return null;
  return current()?Object.freeze({...q,reviewSha256:x.reviewSha256}):null;
 }
 function authorizeDispatch(q,o,archive){
  if(!current()||!exact(q,["profileId","accountId","requestId","action","fingerprint","packageSha256","packageBytes"])||![q.profileId,q.accountId,q.requestId].every(uuid)||!["reserve","upload","reconcile"].includes(q.action)||!digest(q.fingerprint)||!digest(q.packageSha256)||!size(q.packageBytes)||o?.kind!=="workshop"||o.requestId!==q.requestId||o.fingerprint!==q.fingerprint||o.nextAction!==q.action||o.localSource?.profileId!==q.profileId||o.metadata?.profileId!==q.profileId||o.metadata?.requestId!==q.requestId||o.metadata?.localScenarioId!==o.localSource.localId||o.metadata?.sha256!==q.packageSha256||o.metadata?.bytes!==q.packageBytes||!Buffer.isBuffer(archive)||archive.length!==q.packageBytes||hash(archive)!==q.packageSha256)return null;
  // The trusted journal already restricts descriptors to the verified account.
  // Read-only reconciliation is allowed even if a rights grant was withdrawn.
  if(q.action==="reconcile")return current()?Object.freeze({...q,reviewSha256:admission.contentPolicyReviewSha256}):null;
  const x=creators.get(q.profileId+"/"+q.accountId+"/"+o.localSource.localId);
  if(!x||o.localSource.captureReviewSha256!==x.reviewSha256||o.localSource.outboundReviewSha256!==x.reviewSha256||!equal(o.metadata,metadata(x,q.requestId,q.packageSha256,q.packageBytes)))return null;
  return current()?Object.freeze({...q,reviewSha256:x.reviewSha256}):null;
 }
 // Cloud is deliberately outside this admission. Never infer turn settlement.
 return Object.freeze({authorize,resolveDraft,reviewOutbound,authorizeDispatch,reviewWorkshopSelection,reviewWorkshopArchive,assertSettledCampaign:()=>false});
}
