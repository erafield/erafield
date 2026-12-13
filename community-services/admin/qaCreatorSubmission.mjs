// CP68D: creator declaration, not independent review or rights determination.
// Explicitly disposable trusted composition; no public route or provider.
import {createHash} from 'node:crypto';
import {isQaScenarioPublicationHarness} from './qaScenarioPublication.mjs';
import {openQaCreatorJournal} from './qaCreatorJournal.mjs';
const hash=v=>createHash('sha256').update(v).digest('hex');
const digest=v=>typeof v==='string'&&v.length===64&&/^[a-f0-9]+$/.test(v);
const uuid=v=>typeof v==='string'&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const local=v=>typeof v==='string'&&v.length<=256&&/^[a-z0-9][a-z0-9-]*$/.test(v)&&!['default','modern-day-classic'].includes(v)&&!v.startsWith('workshop-');
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const check=(v,code)=>{if(!v)throw Object.assign(Error(code),{code});};
const text=(v,max)=>typeof v==='string'&&v.trim()===v&&v.length>0&&[...v].length<=max&&![...v].some(c=>{const n=c.codePointAt(0);return n<32||n>=127&&n<=159||n>=0xd800&&n<=0xdfff;});
const freeze=v=>{if(v&&typeof v==='object'){for(const x of Object.values(v))freeze(x);Object.freeze(v);}return v;};
const license=Object.freeze({id:'CC-BY-4.0',name:'Creative Commons Attribution 4.0 International',url:'https://creativecommons.org/licenses/by/4.0/',notice:'The creator licenses only contributions they have authority to license under CC BY 4.0. Third-party content retains its own terms.'});
const categoryKeys=['historical','alternate-history','fictional','modern-day'];
const requiredCredits=b=>['seed',...Object.entries(b.assets).filter(([,v])=>v.mode==='embedded').map(([k])=>k).sort()];
const creditKeys=['slot','rights','attribution','source','terms'];
const previewKeys=['requestId','localScenarioId','sourceSnapshotSha256','title','categories','tags','author','credits','acknowledge'];
function inputSnapshot(v){
 check(exact(v,previewKeys)&&uuid(v.requestId)&&local(v.localScenarioId)&&digest(v.sourceSnapshotSha256)&&text(v.title,512)&&text(v.author,256)&&v.acknowledge==='author-rights-declaration','QA_CREATOR_DECLARATION_REQUIRED');
 check(Array.isArray(v.categories)&&v.categories.length>=1&&v.categories.length<=4&&new Set(v.categories).size===v.categories.length&&v.categories.every(k=>categoryKeys.includes(k))&&Array.isArray(v.tags)&&v.tags.length<=10&&new Set(v.tags).size===v.tags.length&&v.tags.every(x=>text(x,32)&&x.length>=2&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(x)),'INVALID_QA_PUBLICATION_CLASSIFICATION');
 check(Array.isArray(v.credits)&&v.credits.length>=1&&v.credits.length<=14&&new Set(v.credits.map(x=>x?.slot)).size===v.credits.length&&v.credits.every(x=>exact(x,creditKeys)&&text(x.slot,32)&&['own','third-party','unresolved'].includes(x.rights)&&text(x.attribution,256)&&text(x.source,512)&&(x.rights==='own'?x.slot!=='seed'&&x.terms===null:x.rights==='third-party'?text(x.terms,256):x.terms===null)),'QA_CREATOR_CREDITS_INVALID');
 return freeze({...Object.fromEntries(previewKeys.map(k=>[k,v[k]])),categories:[...v.categories].sort(),tags:[...v.tags].sort(),credits:v.credits.map(x=>({...x})).sort((a,b)=>a.slot<b.slot?-1:a.slot>b.slot?1:0)});
}
function noticeOf(m,source){
 return ['LICENCE','',license.name,license.url,'',license.notice,'Creator attribution: '+m.author,'','Native origin: '+source.origin,'Seed reference: '+source.seedScenarioId,'Creator-provided credits (claims, not verified permissions):',...m.credits.flatMap(x=>['','Slot: '+x.slot,'Attribution: '+x.attribution,'Source: '+x.source,'Declared rights: '+x.rights,'Terms: '+(x.rights==='own'?license.name:x.terms??'Unresolved; publication held')]),'','Default runtime dependencies and underlying third-party material remain subject to independent review. This declaration is not a rights clearance.',''].join('\n');
}
// Only exact journal records created by this disposable service are accepted.
// Checksum is accidental-corruption detection, not a local attacker trust root.
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const evidenceKeys=['schema','accountId','profileId','nativeSourceId','request','scenarioId','expectedVersionId','sha256','bytes','localProjectionSha256','licenseDeclarationSha256','licenseNoticeSha256'];
const pointer=v=>v.scenarioId===null?v.expectedVersionId===null:uuid(v.scenarioId)&&uuid(v.expectedVersionId);
const cancelOf=id=>({simulation:true,requestId:id,cancelled:true});
function resultOf(r,a){return {simulation:true,productionAdmissionAllowed:false,requestId:r.preview.requestId,scenarioId:a.scenarioId,versionId:a.versionId,sha256:r.preview.sha256,bytes:r.preview.bytes,submissionEvidenceSha256:r.preview.submissionEvidenceSha256};}
function stopOf(id,a){const accepted=a?.finalized===true;return {simulation:true,requestId:id,retriesStopped:true,publicQaAccepted:accepted?true:null,scenarioId:accepted?a.scenarioId:null,versionId:accepted?a.versionId:null,rollbackPerformed:false};}
function matchAttempt(r,a){
 const p=r.preview,e=r.evidence;
 return a&&a.requestId===p.requestId&&a.ownerId===e.accountId&&a.profileId===e.profileId&&a.localScenarioId===p.localScenarioId&&a.nativeSourceId===e.nativeSourceId&&a.reviewId===p.requestId&&a.reviewEvidenceSha256===null&&a.submissionEvidenceSha256===p.submissionEvidenceSha256&&a.localProjectionSha256===e.localProjectionSha256&&a.licenseDeclarationSha256===e.licenseDeclarationSha256&&a.licenseNoticeSha256===e.licenseNoticeSha256&&a.sha256===p.sha256&&a.bytes===p.bytes&&a.title===p.title&&same(a.categories,p.categories)&&same(a.tags,p.tags)&&a.expectedVersionId===p.expectedVersionId&&(p.scenarioId===null?a.kind==='new':a.kind==='update'&&a.scenarioId===p.scenarioId)&&uuid(a.scenarioId)&&uuid(a.versionId);
}
function validateJournal(state,bytes,scope){
 const invalid=()=>check(false,'QA_CREATOR_JOURNAL_INVALID');
 check(exact(state,['pending','records'])&&(state.pending===null||uuid(state.pending))&&Array.isArray(state.records)&&state.records.length<=32,'QA_CREATOR_JOURNAL_INVALID');
 const ids=new Set();
 for(const entry of state.records){
  if(!Array.isArray(entry)||entry.length!==2||!uuid(entry[0])||ids.has(entry[0]))invalid();
  const [id,r]=entry;ids.add(id);
  if(exact(r,['cancelled','cancelReceipt'])&&r.cancelled===true&&same(r.cancelReceipt,cancelOf(id))){if(id===state.pending)invalid();continue;}
  const keys=['key','preview','evidence','attempted'];
  if(r?.cancelled===true)keys.push('cancelled','cancelReceipt');
  if(r?.stopped===true)keys.push('stopped','stopReceipt');
  if(r?.result)keys.push('result');
  if(!exact(r,keys)||typeof r.attempted!=='boolean'||[!!r.cancelled,!!r.stopped,!!r.result].filter(Boolean).length>1)invalid();
  const e=r.evidence,p=r.preview;
  if(!exact(e,evidenceKeys)||e.schema!=='erafield-qa-creator-submission/1'||e.accountId!==scope.accountId||e.profileId!==scope.profileId||!uuid(e.nativeSourceId)||!pointer(e)||!['sha256','localProjectionSha256','licenseDeclarationSha256','licenseNoticeSha256'].every(k=>digest(e[k]))||!Number.isSafeInteger(e.bytes)||e.bytes<1||e.bytes>50_000_000)invalid();
  let m;try{m=inputSnapshot(e.request);}catch{invalid();}
  if(m.requestId!==id||!same(m,e.request)||r.key!==JSON.stringify(m))invalid();
  if(!exact(p,['schema','simulation','productionAdmissionAllowed','rightsVerified','requestId','localScenarioId','title','categories','tags','scenarioId','expectedVersionId','sha256','bytes','license','notice','submissionEvidenceSha256','held','creditSlots'])||p.schema!=='erafield-qa-creator-submission-preview/1'||p.simulation!==true||p.productionAdmissionAllowed!==false||p.rightsVerified!==false||p.requestId!==id||!['localScenarioId','title','categories','tags'].every(k=>same(p[k],m[k]))||!['scenarioId','expectedVersionId','sha256','bytes'].every(k=>p[k]===e[k])||!same(p.license,license)||hash(JSON.stringify(p.license))!==e.licenseDeclarationSha256||typeof p.notice!=='string'||Buffer.byteLength(p.notice)>65536||hash(p.notice)!==e.licenseNoticeSha256||p.submissionEvidenceSha256!==hash(JSON.stringify(e))||p.held!==m.credits.some(x=>x.rights==='unresolved')||!Array.isArray(p.creditSlots)||!same([...p.creditSlots].sort(),m.credits.map(x=>x.slot)))invalid();
  if(p.held&&r.attempted)invalid();
  if(r.cancelled&&(r.attempted||!same(r.cancelReceipt,cancelOf(id))))invalid();
  if(r.stopped&&(!r.attempted||!exact(r.stopReceipt,['simulation','requestId','retriesStopped','publicQaAccepted','scenarioId','versionId','rollbackPerformed'])||!same(r.stopReceipt,stopOf(id,r.stopReceipt.publicQaAccepted===true?{finalized:true,scenarioId:r.stopReceipt.scenarioId,versionId:r.stopReceipt.versionId}:null))||(r.stopReceipt.publicQaAccepted===true&&(!uuid(r.stopReceipt.scenarioId)||!uuid(r.stopReceipt.versionId)))))invalid();
  if(r.result&&(!r.attempted||!uuid(r.result.scenarioId)||!uuid(r.result.versionId)||!same(r.result,resultOf(r,r.result))||(p.scenarioId!==null&&(r.result.scenarioId!==p.scenarioId||r.result.versionId===p.expectedVersionId))))invalid();
  const terminal=r.cancelled||r.stopped||r.result;
  if(terminal?id===state.pending:id!==state.pending)invalid();
  if(id===state.pending&&(bytes.length!==p.bytes||hash(bytes)!==p.sha256))invalid();
 }
 if(state.pending===null?bytes.length!==0:!ids.has(state.pending))invalid();
}
export async function createQaCreatorSubmission({publication,store,bridge,registry,token}={}){
 check(isQaScenarioPublicationHarness(publication)&&typeof store?.captureQaCreatorScenario==='function'&&typeof store.inspectQaCreatorSource==='function'&&typeof store.assertQaCommunityStorageAvailable==='function'&&typeof bridge?.buildWorkshopPackage==='function'&&typeof bridge.inspectReviewedWorkshopPackage==='function'&&typeof bridge.describeCreatorProjection==='function','QA_CREATOR_SUBMISSION_CONFIG');
 const scope=(await registry.snapshot()).scope,session=publication.sessions.resolve(token);
 check(session&&session.accountId===scope.accountId,'QA_PORTAL_SCOPE');
 function guard(){store.assertQaCommunityStorageAvailable();check(publication.sessions.resolve(token)===session,'SESSION_INVALID');}
 async function current(id=null){
  guard();const state=await registry.snapshot();check(state.scope.accountId===scope.accountId&&state.scope.profileId===scope.profileId,'QA_PORTAL_SCOPE');
  if(id!==null)check(!state.scenarios.some(x=>x.localScenarioId===id),'QA_CREATOR_PROVENANCE_HELD');
  // Existing authenticated creator read checks account status and governance.
  const source=id===null?(await publication.creatorCollection(token,scope.profileId),null):await publication.creatorState(token,scope.profileId,id);
  guard();return source;
 }
 const journal=await openQaCreatorJournal(registry,scope,(state,bytes)=>validateJournal(state,bytes,scope));
 let records,pending,persist,busy=false;
 async function exclusive(run){
  check(!busy,'QA_TRANSFER_BUSY');busy=true;
  try{return await journal.locked(async(state,bytes,save)=>{
   records=new Map(state.records);pending=state.pending;
   if(pending!==null)records.get(pending).package=bytes;
   persist=async()=>{guard();await save({pending,records:[...records].map(([id,{package:_bytes,...r}])=>[id,r])},pending===null?Buffer.alloc(0):records.get(pending).package);guard();};
   return run();
  });}finally{records=null;pending=null;persist=null;busy=false;}
 }
 const sourceSnapshot=(capture,bound)=>hash(JSON.stringify({schema:'erafield-qa-creator-source-snapshot/1',scope,nativeSourceId:capture.source.sourceId,localScenarioId:capture.source.localScenarioId,projection:bridge.describeCreatorProjection(capture.bundle),scenarioId:bound?.currentVersionId?bound.scenarioId:null,expectedVersionId:bound?.currentVersionId??null}));
 function stateAllows(source,id){
  check(!source||source.nativeSourceId===id&&source.currentVersionId===source.acceptedVersionId&&['draft','published'].includes(source.visibility)&&!(source.latest.live&&!source.latest.finalized),'QA_CREATOR_SOURCE_CONFLICT');
 }
 async function listSources(){
  return exclusive(async()=>{
   await current();const rows=store.getScenarioCatalog().scenarios;
   check(Array.isArray(rows)&&rows.length<=4096,'QA_PORTAL_CATALOGUE');
   const sources=[];
   for(const row of rows){
    if(!local(row.id)||row.missing||!text(row.name,512))continue;
    check(sources.length<256,'QA_CREATOR_COLLECTION_LIMIT');
    let status;
    try{const source=store.inspectQaCreatorSource(row.id);status=source.status;
     if(status==='candidate'){const linked=await current(row.id);try{stateAllows(linked,source.sourceId);}catch{status='binding-held';}}
    }catch(e){if(['SESSION_INVALID','QA_PORTAL_SCOPE','EMAIL_VERIFICATION_REQUIRED','PUBLISHING_RESTRICTED','ACCOUNT_INACTIVE','PROFILE_REQUIRED'].includes(e?.code))throw e;status='source-held';}
    sources.push({localScenarioId:row.id,title:row.name,status});
   }
   await current();guard();return {simulation:true,rightsVerified:false,sources};
  });
 }
 async function describe(input){
  check(exact(input,['localScenarioId'])&&local(input.localScenarioId),'QA_CREATOR_SOURCE_REQUIRED');
  const id=input.localScenarioId;
  return exclusive(async()=>{
   const bound=await current(id),capture=store.captureQaCreatorScenario(id);stateAllows(bound,capture.source.sourceId);
   const description=capture.bundle.scenario.description;
   guard();return freeze({simulation:true,rightsVerified:false,localScenarioId:id,sourceSnapshotSha256:sourceSnapshot(capture,bound),title:capture.bundle.scenario.name,description:typeof description==='string'&&description.trim()&&[...description].length<=4000&&![...description].some(c=>{const n=c.codePointAt(0);return n<32&&![9,10,13].includes(n)||n>=127&&n<=159||n>=0xd800&&n<=0xdfff;})?description:null,creditSlots:requiredCredits(capture.bundle),scenarioId:bound?.currentVersionId?bound.scenarioId:null,expectedVersionId:bound?.currentVersionId??null});
  });
 }
 async function prepare(input){
  const m=inputSnapshot(input),key=JSON.stringify(m);
  return exclusive(async()=>{
   await current();const prior=records.get(m.requestId);
   if(prior){check(prior.key===key&&!prior.cancelled&&!prior.stopped,'QA_TRANSFER_REQUEST_CONFLICT');return prior.preview;}
   check(!pending&&records.size<32,'QA_TRANSFER_PENDING');
   check(!await publication.creatorAttempt(token,scope.profileId,m.requestId),'QA_CREATOR_RECOVERY_REQUIRED');
   const bound=await current(m.localScenarioId);
   const capture=store.captureQaCreatorScenario(m.localScenarioId);
   stateAllows(bound,capture.source.sourceId);
   check(sourceSnapshot(capture,bound)===m.sourceSnapshotSha256,'QA_CREATOR_SOURCE_STALE');
   check(JSON.stringify(m.credits.map(x=>x.slot).sort())===JSON.stringify(requiredCredits(capture.bundle).sort()),'QA_CREATOR_CREDITS_INCOMPLETE');
   const notice=noticeOf(m,capture.source),bundle={...capture.bundle,license:{...license}};
   const pkg=await bridge.buildWorkshopPackage(bundle,notice);
   const proof=await bridge.inspectReviewedWorkshopPackage(pkg.bytes,{sha256:pkg.sha256,bytes:pkg.packageBytes,localScenarioId:m.localScenarioId,licenseDeclarationSha256:hash(JSON.stringify(license)),licenseNoticeSha256:hash(notice)},capture.bundle);
   // No renderer identity, review or approval evidence is accepted.
   const evidence={schema:'erafield-qa-creator-submission/1',accountId:scope.accountId,profileId:scope.profileId,nativeSourceId:capture.source.sourceId,request:m,scenarioId:bound?.currentVersionId?bound.scenarioId:null,expectedVersionId:bound?.currentVersionId??null,sha256:pkg.sha256,bytes:pkg.packageBytes,localProjectionSha256:proof.localProjectionSha256,licenseDeclarationSha256:proof.licenseDeclarationSha256,licenseNoticeSha256:proof.licenseNoticeSha256};
   const submissionEvidenceSha256=hash(JSON.stringify(evidence)),held=m.credits.some(x=>x.rights==='unresolved');
   const preview=freeze({schema:'erafield-qa-creator-submission-preview/1',simulation:true,productionAdmissionAllowed:false,rightsVerified:false,requestId:m.requestId,localScenarioId:m.localScenarioId,title:m.title,categories:m.categories,tags:m.tags,scenarioId:evidence.scenarioId,expectedVersionId:evidence.expectedVersionId,sha256:pkg.sha256,bytes:pkg.packageBytes,license:proof.license,notice:proof.notice,submissionEvidenceSha256,held,creditSlots:requiredCredits(capture.bundle)});
   guard();
   const fresh=store.inspectQaCreatorSource(m.localScenarioId);check(fresh.status==='candidate'&&fresh.sourceId===capture.source.sourceId,'QA_CREATOR_SOURCE_CONFLICT');
   records.set(m.requestId,{key,preview,evidence,package:Buffer.from(pkg.bytes),attempted:false});pending=m.requestId;await persist();return preview;
  });
 }
 async function confirm(input){
  check(exact(input,['requestId','sha256','submissionEvidenceSha256','acknowledge'])&&uuid(input.requestId)&&digest(input.sha256)&&digest(input.submissionEvidenceSha256)&&input.acknowledge==='public-workshop','QA_CREATOR_SUBMISSION_CONSENT');
  const m={...input};
  return exclusive(async()=>{
   await current();const r=records.get(m.requestId);check(r&&!r.cancelled&&!r.stopped&&r.preview.sha256===m.sha256&&r.preview.submissionEvidenceSha256===m.submissionEvidenceSha256,'QA_CREATOR_SUBMISSION_CONSENT');
   const p=r.preview,e=r.evidence,attempt=await publication.creatorAttempt(token,scope.profileId,p.requestId);
   if(attempt)check(r.attempted&&matchAttempt(r,attempt),'QA_CREATOR_SOURCE_CONFLICT');
   if(r.result){check(attempt?.finalized===true&&same(r.result,resultOf(r,attempt)),'QA_CREATOR_RECOVERY_REQUIRED');return r.result;}
   check(pending===m.requestId&&!p.held,'QA_CREATOR_PROVENANCE_HELD');
   if(attempt?.finalized){r.result=freeze(resultOf(r,attempt));r.package=null;pending=null;await persist();return r.result;}
   if(!attempt){
    // After the write-ahead confirmation, absence of the authoritative row
    // is ambiguous. Never automatically create a replacement reservation.
    check(!r.attempted,'QA_CREATOR_RECOVERY_REQUIRED');
    const bound=await current(p.localScenarioId),now=store.inspectQaCreatorSource(p.localScenarioId);
    check(now.status==='candidate'&&now.sourceId===e.nativeSourceId,'QA_CREATOR_SOURCE_CONFLICT');stateAllows(bound,e.nativeSourceId);
    check((bound?.currentVersionId??null)===p.expectedVersionId&&(bound?.currentVersionId?bound.scenarioId:null)===p.scenarioId,'STALE_PUBLICATION_POINTER');
    r.attempted=true;await persist();
   }
   guard();
   const reservation=await publication.reserveCreator(token,{requestId:p.requestId,scenarioId:p.scenarioId,expectedVersionId:p.expectedVersionId,title:p.title,categories:p.categories,tags:p.tags,sha256:p.sha256,bytes:p.bytes},{profileId:scope.profileId,localScenarioId:p.localScenarioId,reviewId:p.requestId,nativeSourceId:e.nativeSourceId,submissionEvidenceSha256:p.submissionEvidenceSha256,localProjectionSha256:e.localProjectionSha256,licenseDeclarationSha256:e.licenseDeclarationSha256,licenseNoticeSha256:e.licenseNoticeSha256});
   guard();const result=await publication.finalize(token,reservation.reservationId,r.package);guard();
   check(result.simulation===true&&result.productionAdmissionAllowed===false&&result.sha256===p.sha256&&result.bytes===p.bytes&&result.scenarioId===reservation.scenarioId&&result.versionId===reservation.versionId,'QA_PUBLICATION_RECEIPT');
   r.result=freeze(resultOf(r,result));r.package=null;pending=null;await persist();return r.result;
  });
 }
 async function cancel(input){
  check(exact(input,['requestId'])&&uuid(input.requestId),'QA_CREATOR_SUBMISSION_CONSENT');const id=input.requestId;
  return exclusive(async()=>{await current();let r=records.get(id);
   if(r?.cancelled)return r.cancelReceipt;
   if(!r){check(records.size<32&&!await publication.creatorAttempt(token,scope.profileId,id),'QA_TRANSFER_CANNOT_CANCEL');r={};records.set(id,r);}
   else check(!r.attempted&&!r.stopped&&pending===id,'QA_TRANSFER_CANNOT_CANCEL');
   r.cancelled=true;r.package=null;if(pending===id)pending=null;r.cancelReceipt=freeze(cancelOf(id));await persist();return r.cancelReceipt;
  });
 }
 async function stop(input){
  check(exact(input,['requestId','acknowledge'])&&uuid(input.requestId)&&input.acknowledge==='no-rollback','QA_CREATOR_SUBMISSION_CONSENT');const id=input.requestId;
  return exclusive(async()=>{await current();const r=records.get(id);check(r&&!r.cancelled&&r.attempted,'QA_TRANSFER_CANNOT_STOP');if(r.stopReceipt){if(r.stopReceipt.publicQaAccepted===true){const a=await publication.creatorAttempt(token,scope.profileId,id);check(a?.finalized===true&&matchAttempt(r,a)&&same(r.stopReceipt,stopOf(id,a)),'QA_CREATOR_RECOVERY_REQUIRED');}return r.stopReceipt;}
   const attempt=await publication.creatorAttempt(token,scope.profileId,id);
   if(attempt)check(matchAttempt(r,attempt),'QA_CREATOR_SOURCE_CONFLICT');
   // A lost accepted response may be followed by stop. Confirm the ledger
   // and report the historical acceptance without changing the saved receipt.
   if(r.result){check(attempt?.finalized===true&&same(r.result,resultOf(r,attempt)),'QA_CREATOR_RECOVERY_REQUIRED');return freeze(stopOf(id,attempt));}
   r.stopped=true;r.package=null;if(pending===id)pending=null;
   r.stopReceipt=freeze(stopOf(id,attempt));await persist();return r.stopReceipt;
  });
 }
 async function recover(){
  return exclusive(async()=>{
   await current();
   if(pending===null){
    const last=[...records.values()].at(-1);
    if(!last?.result)return {simulation:true,pending:null};
    const a=await publication.creatorAttempt(token,scope.profileId,last.preview.requestId);
    check(a?.finalized===true&&matchAttempt(last,a)&&same(last.result,resultOf(last,a)),'QA_CREATOR_RECOVERY_REQUIRED');
    guard();return freeze({simulation:true,pending:{phase:'accepted',request:last.evidence.request,preview:last.preview,receipt:last.result}});
   }
   const r=records.get(pending),a=await publication.creatorAttempt(token,scope.profileId,pending);
   if(a)check(r.attempted&&matchAttempt(r,a),'QA_CREATOR_SOURCE_CONFLICT');
   guard();return freeze({simulation:true,pending:{phase:r.attempted?'confirmed':'prepared',request:r.evidence.request,preview:r.preview}});
  });
 }
 // Trusted in-process inspection only: no dispatcher or renderer binding.
 // Independent review receives the exact still-reserved package, not approval.
 async function reviewCandidate(input){
  check(exact(input,['requestId','sha256','submissionEvidenceSha256'])&&uuid(input.requestId)&&digest(input.sha256)&&digest(input.submissionEvidenceSha256),'QA_CREATOR_SUBMISSION_CONSENT');
  const m={...input};
  return exclusive(async()=>{
   await current();const r=records.get(m.requestId);
   check(pending===m.requestId&&r?.attempted&&!r.preview.held&&r.preview.sha256===m.sha256&&r.preview.submissionEvidenceSha256===m.submissionEvidenceSha256,'QA_CREATOR_RECOVERY_REQUIRED');
   const a=await publication.creatorAttempt(token,scope.profileId,m.requestId);
   check(a?.live&&!a.finalized&&matchAttempt(r,a),'QA_CREATOR_RECOVERY_REQUIRED');guard();
   return {simulation:true,rightsVerified:false,productionAdmissionAllowed:false,reservationId:a.reservationId,scenarioId:a.scenarioId,versionId:a.versionId,sha256:r.preview.sha256,packageBytes:r.preview.bytes,submissionEvidenceSha256:r.preview.submissionEvidenceSha256,evidence:structuredClone(r.evidence),package:Buffer.from(r.package)};
  });
 }
 return Object.freeze({listSources,describe,prepare,confirm,cancel,stop,recover,reviewCandidate});
}
