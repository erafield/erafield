// CP47: isolated synthetic publication orchestration. No production DB,
// provider, network listener or externally injected admission writer.
import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createSyntheticSessions} from '../api/syntheticSessions.mjs';
import {authorize} from '../contracts/authorization.mjs';
import {createMemoryPublicObjectStore} from '../contracts/memoryPublicObjectStore.mjs';
import {normalizeRuntimeDefaultProfile,inspectRuntimeDependencyPlan} from '../contracts/runtimeDefaultProfile.mjs';
import {normalizePublicationPolicyProfile,inspectScenarioPublicationPolicyReadiness} from '../contracts/scenarioPublicationPolicyReadiness.mjs';
import {registerRuntimeDefaultProfile} from '../contracts/scenarioDependencyBinding.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const digest=v=>typeof v==='string'&&v.length===64&&/^[a-f0-9]+$/.test(v);
const uuid=v=>typeof v==='string'&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const check=(v,code)=>{if(!v)throw Object.assign(Error(code),{code});};
const jsonHash=v=>hash(JSON.stringify(v));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const one=async(tx,s,p=[])=>(await tx.query(s,p)).rows[0];
const metaKeys=['requestId','scenarioId','expectedVersionId','title','sha256','bytes','categories','tags'];

const legacyCreatorKeys=['profileId','localScenarioId','reviewId','reviewEvidenceSha256','localProjectionSha256','licenseDeclarationSha256','licenseNoticeSha256'];
const submissionCreatorKeys=legacyCreatorKeys.filter(k=>k!=='reviewEvidenceSha256').concat(['nativeSourceId','submissionEvidenceSha256']);
const creatorKeys=[...legacyCreatorKeys,'nativeSourceId','submissionEvidenceSha256'];
const localSource=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&/^[a-z0-9][a-z0-9-]*$/.test(v)&&!['default','modern-day-classic'].includes(v)&&!v.startsWith('workshop-');
function creatorProof(v){
 const legacy=exact(v,legacyCreatorKeys),submission=exact(v,submissionCreatorKeys);
 check((legacy||submission)&&uuid(v.profileId)&&localSource(v.localScenarioId)&&uuid(v.reviewId)&&['localProjectionSha256','licenseDeclarationSha256','licenseNoticeSha256'].every(k=>digest(v[k]))&&(legacy?digest(v.reviewEvidenceSha256):uuid(v.nativeSourceId)&&digest(v.submissionEvidenceSha256)),'INVALID_QA_CREATOR_PROOF');
 return Object.freeze(Object.fromEntries(creatorKeys.map(k=>[k,v[k]??null])));
}
const sourceSql='SELECT c.native_source_id AS "nativeSourceId",c.scenario_id AS "scenarioId",s.current_version_id AS "currentVersionId",s.visibility,(SELECT r.version_id FROM erafield_private.creator_source_attempts a JOIN erafield_private.publication_reservations r USING(reservation_id) JOIN erafield_private.scenario_versions v ON v.version_id=r.version_id WHERE a.scenario_id=c.scenario_id AND r.finalized_at IS NOT NULL ORDER BY v.ordinal DESC LIMIT 1) AS "acceptedVersionId" FROM erafield_private.creator_sources c JOIN erafield_private.scenarios s USING(scenario_id) WHERE c.owner_id=$1 AND c.profile_id=$2 AND c.local_scenario_id=$3';
const attemptSql='SELECT a.profile_id AS "profileId",a.local_scenario_id AS "localScenarioId",a.review_id AS "reviewId",a.review_evidence_sha256 AS "reviewEvidenceSha256",a.local_projection_sha256 AS "localProjectionSha256",a.license_declaration_sha256 AS "licenseDeclarationSha256",a.license_notice_sha256 AS "licenseNoticeSha256",c.native_source_id AS "nativeSourceId",a.submission_evidence_sha256 AS "submissionEvidenceSha256" FROM erafield_private.creator_source_attempts a JOIN erafield_private.creator_sources c USING(scenario_id) WHERE a.reservation_id=$1';
const sameProof=(a,b)=>a&&b&&creatorKeys.every(k=>a[k]===b[k]);
const attemptMatches=(r,m)=>r&&(m.scenarioId===null?r.kind==='new':r.kind==='update'&&r.scenarioId===m.scenarioId)&&r.expectedVersionId===m.expectedVersionId&&r.title===m.title&&r.sha256===m.sha256&&r.bytes===m.bytes&&same(r.categories,m.categories)&&same(r.tags,m.tags);
const qaHarnesses=new WeakSet();
export const isQaScenarioPublicationHarness=value=>qaHarnesses.has(value);
const heldProfileSha='f61de6e5e3e5821196a96a03094f044d625aaa3000f68f317cfca1e0961e0cf4';
function metadata(v){
 check(exact(v,metaKeys)&&uuid(v.requestId)&&(v.scenarioId===null||uuid(v.scenarioId))&&(v.expectedVersionId===null||uuid(v.expectedVersionId))&&((v.scenarioId===null)===(v.expectedVersionId===null))&&typeof v.title==='string'&&v.title.trim()===v.title&&v.title.length>=1&&[...v.title].length<=512&&!/[\x00-\x1f\x7f-\x9f\ud800-\udfff]/u.test(v.title)&&digest(v.sha256)&&Number.isSafeInteger(v.bytes)&&v.bytes>=1&&v.bytes<=50_000_000,'INVALID_QA_PUBLICATION_METADATA');
 check(Array.isArray(v.categories)&&v.categories.length>=1&&v.categories.length<=4&&v.categories.every(x=>['historical','alternate-history','fictional','modern-day'].includes(x))&&new Set(v.categories).size===v.categories.length&&Array.isArray(v.tags)&&v.tags.length<=10&&v.tags.every(x=>typeof x==='string'&&x.length>=2&&x.length<=32&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(x)&&! /[^a-z0-9-]/.test(x))&&new Set(v.tags).size===v.tags.length,'INVALID_QA_PUBLICATION_CLASSIFICATION');
 return Object.freeze({...Object.fromEntries(metaKeys.map(k=>[k,v[k]])),categories:Object.freeze([...v.categories].sort()),tags:Object.freeze([...v.tags].sort())});
}
const reservationSql='SELECT r.reservation_id AS "reservationId",r.scenario_id AS "scenarioId",r.version_id AS "versionId",r.expected_id AS "expectedVersionId",r.kind,r.request_id AS "requestId",r.finalized_at IS NOT NULL AS finalized,(r.cancelled_at IS NULL AND r.expires_at>clock_timestamp()) AS live,s.owner_id AS "ownerId",s.visibility,s.current_version_id AS "currentVersionId",v.title,v.package_sha256 AS sha256,v.package_bytes AS bytes,c.categories,c.tags FROM erafield_private.publication_reservations r JOIN erafield_private.scenarios s USING(scenario_id) JOIN erafield_private.scenario_versions v USING(scenario_id,version_id) JOIN erafield_private.workshop_classifications c USING(scenario_id,version_id)';
const reservation=(tx,actor,id)=>one(tx,reservationSql+' WHERE r.owner_id=$1 AND r.reservation_id=$2',[actor,id]);
const publicReservation=r=>Object.freeze({simulation:true,reservationId:r.reservationId,scenarioId:r.scenarioId,versionId:r.versionId,sha256:r.sha256,bytes:r.bytes,finalized:r.finalized});
function sameReservation(a,b){return a&&b&&['reservationId','scenarioId','versionId','expectedVersionId','kind','requestId','ownerId','sha256','bytes','title'].every(k=>a[k]===b[k])&&same(a.categories,b.categories)&&same(a.tags,b.tags);}
function checkLifecycle(r){check(r,'RESERVATION_NOT_FOUND');if(!r.finalized){check(r.live,'RESERVATION_INACTIVE');check(['draft','published'].includes(r.visibility)&&r.currentVersionId===r.expectedVersionId,'STALE_PUBLICATION_POINTER');}}
function sharedPlan(plan){
 return [...plan.defaults.filter(d=>d.rule!=='absent-override').map(d=>({scope:'runtime-default',slot:d.slot,sha256:d.asset.sha256,bytes:d.asset.bytes,registryPolicySha256:null})),...plan.tiled.map(t=>({scope:'registry-tiled',slot:null,sha256:t.registry.sha256,bytes:t.registry.bytes,registryPolicySha256:t.registry.policySha256,requirementSlot:t.requirement.slot}))];
}
export async function createQaScenarioPublicationHarness({runtimeProfile,paths,policyProfile,expectedPolicyProfileSha256,syntheticPackages=[],syntheticCoverCredits=[],storeLimits}={}){
 const {profile,profileSha256}=normalizeRuntimeDefaultProfile(runtimeProfile);
 const policy=normalizePublicationPolicyProfile(policyProfile);
 check(policy.policyProfileSha256===expectedPolicyProfileSha256&&policy.profile.runtimeProfileSha256===profileSha256,'QA_POLICY_PIN_MISMATCH');
 check(paths instanceof Map&&Array.isArray(syntheticPackages)&&syntheticPackages.length<=128&&syntheticPackages.every(digest)&&new Set(syntheticPackages).size===syntheticPackages.length,'INVALID_QA_PUBLICATION_CONFIG');
 const approved=new Set(syntheticPackages),localPaths=new Map(paths);
 // Explicit QA-only cover permission, keyed to an approved exact package AND
 // exact cover digest. Never derive rights from a creator-supplied claim.
 const creditText=v=>typeof v==='string'&&v.trim()===v&&v.length>0&&[...v].length<=256&&!/[\x00-\x1f\x7f-\x9f]/u.test(v);
 check(Array.isArray(syntheticCoverCredits)&&syntheticCoverCredits.length<=128,'INVALID_QA_COVER_CREDITS');
 const credits=new Map();
 for(const x of syntheticCoverCredits){
  check(exact(x,['packageSha256','coverSha256','attribution','source','license'])&&approved.has(x.packageSha256)&&digest(x.coverSha256)&&[x.attribution,x.source,x.license].every(creditText),'INVALID_QA_COVER_CREDITS');
  const k=x.packageSha256+'/'+x.coverSha256;check(!credits.has(k),'INVALID_QA_COVER_CREDITS');
  credits.set(k,Object.freeze({attribution:x.attribution,source:x.source,license:x.license}));
 }
 // Independent permanent hold fixture; not removable via caller QA policy.
 const held=normalizePublicationPolicyProfile(JSON.parse(await readFile(new URL('../qa-fixtures/cp46-publication-policy-blocked.json',import.meta.url),'utf8')));
 check(held.policyProfileSha256===heldProfileSha&&held.profile.status==='blocked','QA_REAL_ASSET_HOLD_PIN_MISMATCH');
 const heldDigests=new Set(held.profile.assetHolds.map(x=>x.sha256));
 const store=createMemoryPublicObjectStore({...storeLimits,capturePresentation:true}),sessions=createSyntheticSessions(),db=new PGlite();
 let busy=false;
 try{
  await db.exec('CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;');
  const dir=new URL('../database/',import.meta.url);
  for(const name of (await readdir(dir)).filter(n=>/^\d{3}_.*\.sql$/.test(n)).sort())await db.exec(await readFile(new URL(name,dir),'utf8'));
  await registerRuntimeDefaultProfile(db,profile);
 }catch(e){await db.close();throw e;}
 const current=(token,session)=>check(sessions.resolve(token)===session,'SESSION_INVALID');
 function sessionFor(token){const s=sessions.resolve(token);check(s,'SESSION_INVALID');return s;}
 async function lockAccount(tx,token,s,action,resource=null){
  current(token,s);
  const a=await one(tx,'SELECT account_id AS "accountId",role,status,governance_revision::text AS "governanceRevision",coalesce(publishing_restricted_until>clock_timestamp(),false) AS "publishingRestricted",erafield_private.staff_discord_current(account_id) AS "discordMembershipCurrent" FROM erafield_private.accounts WHERE account_id=$1 FOR UPDATE',[s.accountId]);
  check(a&&a.governanceRevision===s.governanceRevision,'SESSION_INVALID');
  const decision=authorize({...a,emailVerified:s.emailVerified,profileComplete:s.profileComplete,mfaSatisfied:s.mfaSatisfied,sessionCurrent:true},action,resource);
  check(decision.allowed,decision.code);
 }
 async function lockReservation(tx,token,s,id){
  // Account -> scenario -> reservation. SQL finalization and binding reuse
  // this lock order. Re-read state after acquiring all locks.
  await lockAccount(tx,token,s,'scenario.create');
  const r=await reservation(tx,s.accountId,id);check(r,'RESERVATION_NOT_FOUND');
  await tx.query('SELECT scenario_id FROM erafield_private.scenarios WHERE scenario_id=$1 FOR UPDATE',[r.scenarioId]);
  await tx.query('SELECT reservation_id FROM erafield_private.publication_reservations WHERE reservation_id=$1 FOR UPDATE',[id]);
  const fresh=await reservation(tx,s.accountId,id);
  check(sameReservation(r,fresh),'RESERVATION_CHANGED');
  checkLifecycle(fresh);
  if(fresh.kind==='update')await lockAccount(tx,token,s,'scenario.update',{kind:'scenario',scenarioId:fresh.scenarioId,ownerId:fresh.ownerId});
  current(token,s);return fresh;
 }
 async function reserve(token,input,creatorInput=null){
  const s=sessionFor(token),m=metadata(input),a=s.accountId,creator=creatorInput;
  return db.transaction(async tx=>{
   await lockAccount(tx,token,s,'scenario.create');
   const prior=await one(tx,reservationSql+' WHERE r.owner_id=$1 AND r.request_id=$2',[a,m.requestId]);
   if(prior){
    check(attemptMatches(prior,m),'IDEMPOTENCY_CONFLICT');
    const proof=await one(tx,attemptSql,[prior.reservationId]);
    check(creator?sameProof(proof,creator):!proof,'QA_CREATOR_SOURCE_CONFLICT');
    const r=await lockReservation(tx,token,s,prior.reservationId);return publicReservation(r);
   }
   let scenarioId=m.scenarioId,source=null;
   if(creator){
    source=await one(tx,sourceSql,[a,creator.profileId,creator.localScenarioId]);
    if(source){
     check(source.nativeSourceId===creator.nativeSourceId,'QA_CREATOR_SOURCE_CONFLICT');
     check(source.currentVersionId===source.acceptedVersionId,'QA_CREATOR_POINTER_UNTRACKED');
     check(source.currentVersionId===null?m.scenarioId===null&&source.visibility==='draft':m.scenarioId===source.scenarioId&&m.expectedVersionId===source.currentVersionId&&source.visibility==='published','QA_CREATOR_SOURCE_CONFLICT');
     scenarioId=source.scenarioId;
    }else{
     check(scenarioId===null,'QA_CREATOR_SOURCE_CONFLICT');
     if(creator.nativeSourceId!==null)check(!await one(tx,'SELECT 1 FROM erafield_private.creator_sources WHERE owner_id=$1 AND native_source_id=$2',[a,creator.nativeSourceId]),'QA_CREATOR_SOURCE_CONFLICT');
    }
   }else if(scenarioId!==null){
    check(!await one(tx,'SELECT 1 FROM erafield_private.creator_sources WHERE scenario_id=$1 AND owner_id=$2',[scenarioId,a]),'QA_CREATOR_SOURCE_CONFLICT');
   }
   if(scenarioId===null){
    scenarioId=(await one(tx,'INSERT INTO erafield_private.scenarios(owner_id) VALUES($1) RETURNING scenario_id',[a])).scenario_id;
    if(creator)await tx.query('INSERT INTO erafield_private.creator_sources(owner_id,profile_id,local_scenario_id,scenario_id,native_source_id) VALUES($1,$2,$3,$4,$5)',[a,creator.profileId,creator.localScenarioId,scenarioId,creator.nativeSourceId]);
   }else{
    const target=await one(tx,'SELECT owner_id,visibility,current_version_id FROM erafield_private.scenarios WHERE scenario_id=$1 FOR UPDATE',[scenarioId]);
    check(target&&target.owner_id===a,'NOT_OWNER');check(target.visibility===(m.expectedVersionId===null?'draft':'published')&&target.current_version_id===m.expectedVersionId,'STALE_PUBLICATION_POINTER');
    if(m.expectedVersionId!==null)await lockAccount(tx,token,s,'scenario.update',{kind:'scenario',scenarioId,ownerId:target.owner_id});
   }
   const n=(await one(tx,'SELECT coalesce(max(ordinal),0)+1 AS n FROM erafield_private.scenario_versions WHERE scenario_id=$1',[scenarioId])).n;
   const versionId=(await one(tx,'INSERT INTO erafield_private.scenario_versions(scenario_id,ordinal,title,package_sha256,package_bytes) VALUES($1,$2,$3,$4,$5) RETURNING version_id',[scenarioId,n,m.title,m.sha256,m.bytes])).version_id;
   await tx.query('SELECT erafield_private.stage_workshop_classification($1,$2,$3,$4::text[],$5::text[])',[a,scenarioId,versionId,m.categories,m.tags]);
   const id=(await one(tx,'SELECT erafield_private.reserve_publication($1,$2,$3,$4,$5) AS id',[a,m.requestId,scenarioId,versionId,m.expectedVersionId])).id;
   if(creator)await tx.query('INSERT INTO erafield_private.creator_source_attempts(reservation_id,owner_id,profile_id,local_scenario_id,scenario_id,review_id,review_evidence_sha256,local_projection_sha256,license_declaration_sha256,license_notice_sha256,submission_evidence_sha256) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',[id,a,creator.profileId,creator.localScenarioId,scenarioId,...legacyCreatorKeys.slice(2).map(k=>creator[k]),creator.submissionEvidenceSha256]);
   const r=await reservation(tx,a,id);current(token,s);return publicReservation(r);
  });
 }
 // Exact private source lookup. No renderer-provided profile ID and no
 // inference of identity from a title, file name or matching package digest.
 async function creatorState(token,profileId,localScenarioId){
  check(uuid(profileId)&&localSource(localScenarioId),'INVALID_QA_CREATOR_PROOF');
  const s=sessionFor(token),a=s.accountId;
  return db.transaction(async tx=>{
   await lockAccount(tx,token,s,'scenario.create');
   const source=await one(tx,sourceSql,[a,profileId,localScenarioId]);
   if(!source){current(token,s);return null;}
   const rows=(await tx.query(reservationSql+' JOIN erafield_private.creator_source_attempts a ON a.reservation_id=r.reservation_id WHERE a.owner_id=$1 AND a.profile_id=$2 AND a.local_scenario_id=$3 ORDER BY v.ordinal DESC LIMIT 1',[a,profileId,localScenarioId])).rows;
   const r=rows[0];check(r,'QA_CREATOR_SOURCE_CONFLICT');
   const proof=await one(tx,attemptSql,[r.reservationId]);current(token,s);
   return Object.freeze({...source,latest:Object.freeze({...r,...proof})});
  });
 }

 // Private bounded read; metrics exist only for currently distributable entries.
 async function creatorCollection(token,profileId){
  check(uuid(profileId),'INVALID_QA_CREATOR_PROOF');
  const s=sessionFor(token);
  return db.transaction(async tx=>{
   await lockAccount(tx,token,s,'scenario.create');
   const {rows}=await tx.query(
    'SELECT c.native_source_id AS "nativeSourceId",c.local_scenario_id AS "localScenarioId",c.scenario_id AS "scenarioId",s.current_version_id AS "currentVersionId",s.visibility,last.title AS "lastTitle",last.package_bytes AS "lastBytes",last.pending,accepted.version_id AS "versionId",accepted.ordinal,accepted.title,accepted.package_bytes AS "packageBytes",pub.version_id AS "publicVersionId",pub.rating_count AS "ratingCount",pub.average_rating AS "averageRating",pub.verified_download_accounts AS "verifiedDownloadAccounts" FROM erafield_private.creator_sources c JOIN erafield_private.scenarios s USING(scenario_id) JOIN LATERAL (SELECT v.title,v.package_bytes,(r.finalized_at IS NULL AND r.cancelled_at IS NULL AND r.expires_at>clock_timestamp()) AS pending FROM erafield_private.creator_source_attempts a JOIN erafield_private.publication_reservations r USING(reservation_id) JOIN erafield_private.scenario_versions v ON v.version_id=r.version_id WHERE a.scenario_id=c.scenario_id ORDER BY v.ordinal DESC LIMIT 1) last ON true LEFT JOIN LATERAL (SELECT v.version_id,v.ordinal,v.title,v.package_bytes FROM erafield_private.creator_source_attempts a JOIN erafield_private.publication_reservations r USING(reservation_id) JOIN erafield_private.scenario_versions v ON v.version_id=r.version_id WHERE a.scenario_id=c.scenario_id AND r.finalized_at IS NOT NULL ORDER BY v.ordinal DESC LIMIT 1) accepted ON true LEFT JOIN erafield_private.workshop_distributable_catalogue pub ON pub.scenario_id=c.scenario_id AND pub.version_id=accepted.version_id WHERE c.owner_id=$1 AND c.profile_id=$2 ORDER BY c.created_at DESC,c.scenario_id LIMIT 257',[s.accountId,profileId]);
   check(rows.length<=256,'QA_CREATOR_COLLECTION_LIMIT');
   const result=rows.map(r=>{
    const tracked=r.currentVersionId===r.versionId;
    const status=!tracked?'needs-reconciliation':r.versionId===null?'draft':r.visibility==='unlisted'?'unlisted':r.visibility==='withdrawn'?'withdrawn':r.publicVersionId===r.versionId?'published':'unavailable';
    let metrics=null;
    if(status==='published'){
     const ratingCount=Number(r.ratingCount),averageRating=r.averageRating===null?null:Number(r.averageRating),verifiedDownloadAccounts=Number(r.verifiedDownloadAccounts);
     check(Number.isSafeInteger(ratingCount)&&ratingCount>=0&&Number.isSafeInteger(verifiedDownloadAccounts)&&verifiedDownloadAccounts>=0&&(ratingCount===0?averageRating===null:Number.isFinite(averageRating)&&averageRating>=1&&averageRating<=5),'QA_CREATOR_COLLECTION_INVALID');
     metrics=Object.freeze({ratingCount,averageRating,verifiedDownloadAccounts});
    }
    return Object.freeze({localScenarioId:r.localScenarioId,scenarioId:r.scenarioId,versionId:r.versionId,title:r.title??r.lastTitle,ordinal:r.ordinal,packageBytes:r.packageBytes??r.lastBytes,status,pending:r.pending,metrics,...(r.nativeSourceId?{nativeSourceId:r.nativeSourceId}:{})});
   });
   current(token,s);return Object.freeze(result);
  });
 }
 async function creatorAttempt(token,profileId,requestId){
  check(uuid(profileId)&&uuid(requestId),'INVALID_QA_CREATOR_PROOF');
  const s=sessionFor(token);
  return db.transaction(async tx=>{
   await lockAccount(tx,token,s,'scenario.create');
   const r=await one(tx,reservationSql+' WHERE r.owner_id=$1 AND r.request_id=$2',[s.accountId,requestId]);
   if(!r){current(token,s);return null;}
   const proof=await one(tx,attemptSql,[r.reservationId]);
   check(proof&&proof.profileId===profileId,'QA_CREATOR_SOURCE_CONFLICT');current(token,s);
   return Object.freeze({...r,...proof});
  });
 }
 async function finalize(token,id,input){
  check(uuid(id),'INVALID_RESERVATION_ID');const s=sessionFor(token);
  check(input instanceof Uint8Array&&input.byteLength>=1&&input.byteLength<=50_000_000,'INVALID_QA_PACKAGE_BYTES');
  check(!busy,'QA_PUBLICATION_BUSY');busy=true;
  try{
   const bytes=Buffer.from(input),sha256=hash(bytes),a=s.accountId;
   const {initial,creator}=await db.transaction(async tx=>({initial:await lockReservation(tx,token,s,id),creator:await one(tx,attemptSql,[id])}));
   check(initial.sha256===sha256&&initial.bytes===bytes.length,'PACKAGE_IDENTITY_MISMATCH');
   const readiness=await inspectScenarioPublicationPolicyReadiness(bytes,db,profile,localPaths,{policyProfile:policy.profile,expectedPolicyProfileSha256});
   check(readiness.packageSha256===sha256&&readiness.packageBytes===bytes.length,'PACKAGE_IDENTITY_MISMATCH');
   if(creator)check(readiness.inventory.license.declarationSha256===creator.licenseDeclarationSha256&&readiness.inventory.license.noticeSha256===creator.licenseNoticeSha256,'QA_NATIVE_REVIEW_LICENSE_MISMATCH');
   check(![...readiness.shared,...readiness.inventory.assets,...readiness.inventory.containedMedia].some(x=>heldDigests.has(x.sha256)),'QA_REAL_ASSET_HELD');
   check(readiness.status==='creator-policy-assessment-required'&&readiness.policyPrerequisitesMatched&&readiness.narrowMapChecksPassed,'PUBLICATION_POLICY_BLOCKED');
   check(approved.has(sha256),'QA_SYNTHETIC_PACKAGE_NOT_APPROVED');
   const plan=await inspectRuntimeDependencyPlan(bytes,db,profile,localPaths);
   check(plan.declaredReferencesByteChecked&&plan.packageSha256===sha256&&plan.packageBytes===bytes.length&&plan.profileSha256===profileSha256,'DEPENDENCY_BYTE_CHECK_INCOMPLETE');
   const shared=readiness.shared.map(({status,reviewEvidenceSha256,...r})=>r);
   check(same(sharedPlan(plan),shared),'PUBLICATION_DEPENDENCY_CHANGED');
   const {planSha256,...planBody}=plan;
   const scope={scenarioId:initial.scenarioId,versionId:initial.versionId,sha256,bytes:bytes.length};
   // Initial reservation committed before any object write. No new admission
   // row is created until exact readback and transaction-local revocation check.
   current(token,s);
   const receipt=await store.stageScenario(scope,bytes),actual=store.readScenario(scope);
   check(receipt.simulation===true&&actual.bytes.equals(bytes)&&same(receipt,actual.receipt)&&receipt.sha256===sha256&&receipt.bytes===bytes.length,'STORAGE_BINDING_FAILED');
   const binding={schema:'erafield-qa-synthetic-publication-binding/1',simulation:true,actorId:a,reservationId:id,requestId:initial.requestId,expectedVersionId:initial.expectedVersionId,...scope,title:initial.title,categories:initial.categories,tags:initial.tags,profileSha256,planSha256,readinessSha256:readiness.readinessSha256,...(creator?{creator}: {})};
   // Explicit synthetic assessment, not promotion of CP46 partial receipt.
   const validationSha=jsonHash({binding,assessment:'synthetic-fixture-only',technicalEvidenceSha256:readiness.technicalEvidenceSha256});
   const policySha=jsonHash({binding,assessment:'synthetic-fixture-only',policyProfileSha256:expectedPolicyProfileSha256});
   const storageSha=jsonHash({binding,receipt});
   return await db.transaction(async tx=>{
    const fresh=await lockReservation(tx,token,s,id);
    check(sameReservation(initial,fresh),'RESERVATION_CHANGED');
    const freshCreator=await one(tx,attemptSql,[id]);check(creator?sameProof(creator,freshCreator):!freshCreator,'QA_CREATOR_SOURCE_CONFLICT');
    const bindingId=(await one(tx,'SELECT erafield_private.record_scenario_dependency_binding($1,$2,$3,$4,$5,$6) AS id',[a,scope.scenarioId,scope.versionId,profileSha256,planSha256,JSON.stringify(planBody)])).id;
    check(uuid(bindingId),'INVALID_DEPENDENCY_BINDING_RECEIPT');
    const finalRead=store.readScenario(scope);check(finalRead.bytes.equals(bytes)&&same(finalRead.receipt,receipt),'STORAGE_BINDING_FAILED');
    current(token,s);
    await tx.query('INSERT INTO erafield_private.scenario_admissions(scenario_id,version_id,validation_receipt_sha256,policy_receipt_sha256,storage_receipt_sha256) VALUES($1,$2,$3,$4,$5) ON CONFLICT(version_id) DO NOTHING',[scope.scenarioId,scope.versionId,validationSha,policySha,storageSha]);
    const old=await one(tx,'SELECT scenario_id,validation_receipt_sha256,policy_receipt_sha256,storage_receipt_sha256 FROM erafield_private.scenario_admissions WHERE version_id=$1',[scope.versionId]);
    check(old&&old.scenario_id===scope.scenarioId&&old.validation_receipt_sha256===validationSha&&old.policy_receipt_sha256===policySha&&old.storage_receipt_sha256===storageSha,'ADMISSION_RECEIPT_CONFLICT');
    const finalized=(await one(tx,'SELECT erafield_private.finalize_publication($1,$2) AS id',[a,id])).id;
    check(finalized===scope.versionId,'PUBLICATION_VERSION_MISMATCH');current(token,s);
    return Object.freeze({simulation:true,productionAdmissionAllowed:false,reservationId:id,scenarioId:scope.scenarioId,versionId:scope.versionId,sha256,bytes:bytes.length,bindingId,validationSha,policySha,storageSha});
   });
  }finally{busy=false;}
 }
 async function expect(token,id){
  check(uuid(id),'INVALID_RESERVATION_ID');const s=sessionFor(token);
  return db.transaction(async tx=>publicReservation(await lockReservation(tx,token,s,id)));
 }
 async function cancel(token,id){
  check(uuid(id),'INVALID_RESERVATION_ID');const s=sessionFor(token);
  return db.transaction(async tx=>{
   await lockAccount(tx,token,s,'scenario.create');
   const r=await reservation(tx,s.accountId,id);check(r,'RESERVATION_NOT_FOUND');
   await tx.query('SELECT erafield_private.cancel_publication($1,$2)',[s.accountId,id]);
   current(token,s);return Object.freeze({simulation:true,reservationId:id,cancelled:true});
  });
 }
 // Current distributable version only. The store projection is from exact
 // verified immutable bytes at ingestion, not caller JSON or a remote URL.
 async function listPresentation(rows){
  check(Array.isArray(rows)&&rows.length<=55&&rows.every(x=>uuid(x.scenarioId)&&uuid(x.versionId)&&Number.isSafeInteger(x.packageBytes)),'INVALID_QA_PRESENTATION');
  if(!rows.length)return [];
  return db.transaction(async tx=>{
   const ids=[...new Set(rows.map(x=>x.versionId))];
   const available=(await tx.query('SELECT p.scenario_id AS "scenarioId",p.version_id AS "versionId",v.package_sha256 AS sha256,p.package_bytes AS bytes FROM erafield_private.workshop_distributable_publications p JOIN erafield_private.scenario_versions v USING(scenario_id,version_id) WHERE p.version_id=ANY($1::uuid[])',[ids])).rows;
   const byVersion=new Map(available.map(x=>[x.versionId,x]));
   return rows.map(row=>{
    const current=byVersion.get(row.versionId);
    check(current&&current.scenarioId===row.scenarioId&&current.bytes===row.packageBytes,'COMMUNITY_UNAVAILABLE');
    const p=store.readScenarioPresentation(current),credit=p.cover&&credits.get(current.sha256+'/'+p.cover.sha256);
    return Object.freeze({description:p.description,startDate:p.startDate,cover:credit?Object.freeze({...p.cover,...credit}):null});
   });
  });
 }
 // QA-only privileged handles for assertions and synthetic fixture setup.
 // No production adapters or HTTP route accept these handles.
 const harness=Object.freeze({db,store,sessions,reserve:(token,input)=>reserve(token,input),reserveCreator:(token,input,proof)=>reserve(token,input,creatorProof(proof)),creatorState,creatorAttempt,creatorCollection,expect,finalize,cancel,listPresentation,close:()=>db.close()});qaHarnesses.add(harness);return harness;
}
