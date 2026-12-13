// CP68F: isolated Workshop social reads and exact-current-version mutations.
// Reuse the canonical scenario-scoped ratings/bookmarks and distribution fence.
import {isQaScenarioPublicationHarness} from './qaScenarioPublication.mjs';
import {authorize} from '../contracts/authorization.mjs';
import {createPostgresCommunityReadRepository} from '../api/postgresCommunityReadRepository.mjs';
const uuid=v=>typeof v==='string'&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const check=(v,code)=>{if(!v)throw Object.assign(Error(code),{code});};
const count=v=>{const n=Number(v);check(typeof v==='string'&&/^(0|[1-9][0-9]*)$/.test(v)&&Number.isSafeInteger(n),'QA_SOCIAL_RESPONSE');return n;};
const rating=v=>{if(v===null)return null;const n=Number(v);check(typeof v==='string'&&/^\d+(\.\d+)?$/.test(v)&&Number.isFinite(n)&&n>=1&&n<=5,'QA_SOCIAL_RESPONSE');return n;};
const fields='scenario_id AS "scenarioId",version_id AS "versionId",owner_id AS "creatorId",creator_username AS "creatorUsername",title,ordinal,package_bytes AS "packageBytes",rating_count::text AS "ratingCount",average_rating::text AS "averageRating",verified_download_accounts::text AS "verifiedDownloadAccounts",categories,tags';
const catalogue=' FROM erafield_private.workshop_distributable_catalogue ';
const row=r=>({scenarioId:r.scenarioId,versionId:r.versionId,creatorUsername:r.creatorUsername,title:r.title,ordinal:r.ordinal,packageBytes:r.packageBytes,categories:r.categories,tags:r.tags,ratingCount:count(r.ratingCount),averageRating:rating(r.averageRating),verifiedDownloadAccounts:count(r.verifiedDownloadAccounts)});
const metrics=r=>({ratingCount:count(r.ratingCount),averageRating:rating(r.averageRating),verifiedDownloadAccounts:count(r.verifiedDownloadAccounts)});
const pair=['scenarioId','versionId'];
const input=(v,extra=[])=>check(exact(v,[...pair,...extra])&&pair.every(k=>uuid(v[k])),'INVALID_SOCIAL_METADATA');
export function createQaWorkshopSocial(publication){
 check(isQaScenarioPublicationHarness(publication),'INVALID_QA_PUBLICATION_HARNESS');
 const {db,sessions}=publication;
 const current=(token,s)=>check(sessions.resolve(token)===s,'SESSION_INVALID');
 const rows=async(tx,sql,args=[])=>(await tx.query(sql,args)).rows;
 const one=async(...args)=>(await rows(...args))[0];
 async function target(tx,m,lock=false){
  if(lock)await rows(tx,'SELECT scenario_id FROM erafield_private.scenarios WHERE scenario_id=$1 FOR UPDATE',[m.scenarioId]);
  let r=await one(tx,'SELECT '+fields+catalogue+' WHERE scenario_id=$1 AND version_id=$2',[m.scenarioId,m.versionId]);
  check(r,'QA_SOCIAL_VERSION_UNAVAILABLE');
  if(lock){
   const b=await one(tx,'SELECT asset_digests AS digests FROM erafield_private.scenario_dependency_bindings WHERE scenario_id=$1 AND version_id=$2',[m.scenarioId,m.versionId]);
   check(b,'QA_SOCIAL_VERSION_UNAVAILABLE');
   await rows(tx,'SELECT asset_sha256 FROM erafield_private.scenario_dependency_assets WHERE asset_sha256=ANY($1::text[]) ORDER BY asset_sha256 FOR UPDATE',[b.digests]);
   r=await one(tx,'SELECT '+fields+catalogue+' WHERE scenario_id=$1 AND version_id=$2',[m.scenarioId,m.versionId]);check(r,'QA_SOCIAL_VERSION_UNAVAILABLE');
  }
  return r;
 }
 async function account(tx,token,s,action,resource=null){
  current(token,s);
  const a=await one(tx,'SELECT account_id AS "accountId",role,status,governance_revision::text AS "governanceRevision",coalesce(publishing_restricted_until>clock_timestamp(),false) AS "publishingRestricted",erafield_private.staff_discord_current(account_id) AS "discordMembershipCurrent" FROM erafield_private.accounts WHERE account_id=$1 FOR UPDATE',[s.accountId]);
  check(a&&a.governanceRevision===s.governanceRevision,'SESSION_INVALID');
  const decision=authorize({...a,emailVerified:s.emailVerified,profileComplete:s.profileComplete,mfaSatisfied:s.mfaSatisfied,sessionCurrent:true},action,resource??{kind:'account',ownerId:s.accountId,accountId:s.accountId});
  check(decision.allowed,decision.code);
 }
 async function personal(tx,s,r){
  const v=await one(tx,'SELECT (SELECT stars FROM erafield_private.workshop_ratings WHERE scenario_id=$1 AND account_id=$2) AS stars, EXISTS(SELECT 1 FROM erafield_private.workshop_bookmarks WHERE scenario_id=$1 AND account_id=$2) AS bookmarked',[r.scenarioId,s.accountId]);
  return {simulation:true,scenarioId:r.scenarioId,versionId:r.versionId,ownRating:v.stars,bookmarked:v.bookmarked,canRate:r.creatorId!==s.accountId,metrics:metrics(r)};
 }
 async function creator(m){
  input(m);
  return db.transaction(async tx=>{
   // Public discovery only; no account record, email, roles, private bookmark
   // counts, provider IDs, draft titles or non-distributable versions.
   const r=await target(tx,m);
   const p=await one(tx,'SELECT count(*)::text AS "scenarioCount",coalesce(sum(rating_count),0)::text AS "ratingCount",coalesce(sum(verified_download_accounts),0)::text AS "scenarioDownloadSignals"'+catalogue+'WHERE owner_id=$1',[r.creatorId]);
   const list=await rows(tx,'SELECT '+fields+catalogue+'WHERE owner_id=$1 ORDER BY first_published_at DESC,scenario_id LIMIT 24',[r.creatorId]);
   return {simulation:true,scenarioId:m.scenarioId,versionId:m.versionId,creatorUsername:r.creatorUsername,scenarioCount:count(p.scenarioCount),ratingCount:count(p.ratingCount),scenarioDownloadSignals:count(p.scenarioDownloadSignals),items:list.map(row)};
  });
 }
 async function run(op,m,token){
  if(op==='socialCreator')return creator(m);
  const s=sessions.resolve(token);check(s,'SESSION_INVALID');
  if(op==='socialBookmarks')check(exact(m,[]),'INVALID_SOCIAL_METADATA');
  else if(op==='socialRate'){input(m,['stars']);check(Number.isInteger(m.stars)&&m.stars>=1&&m.stars<=5,'INVALID_SOCIAL_METADATA');}
  else if(op==='socialBookmark'){input(m,['enabled']);check(typeof m.enabled==='boolean','INVALID_SOCIAL_METADATA');}
  else{check(op==='socialState','INVALID_SOCIAL_METADATA');input(m);}
  return db.transaction(async tx=>{
   // Account -> scenario -> asset locks, same ordering as publication.
   await account(tx,token,s,'workshop.bookmarks.list');
   if(op==='socialBookmarks'){
    const list=await createPostgresCommunityReadRepository(tx,{requireDependencyBinding:true}).listBookmarks(s.accountId,24);
    current(token,s);return {simulation:true,items:list.map(r=>({scenarioId:r.scenarioId,versionId:r.versionId,creatorUsername:r.creatorUsername,title:r.title,ordinal:r.ordinal,packageBytes:r.packageBytes,categories:r.categories,tags:r.tags,ratingCount:r.ratingCount,averageRating:r.averageRating,verifiedDownloadAccounts:r.verifiedDownloadAccounts}))};
   }
   let r=await target(tx,m,true);const resource={kind:'scenario',scenarioId:r.scenarioId,ownerId:r.creatorId,visibility:'published'};
   if(op==='socialRate'){
    await account(tx,token,s,'workshop.rate',resource);check(r.creatorId!==s.accountId,'SELF_RATING_DENIED');
    current(token,s);await one(tx,'SELECT erafield_private.set_workshop_rating($1,$2,$3)',[s.accountId,r.scenarioId,m.stars]);
   }
   if(op==='socialBookmark'){
    await account(tx,token,s,'workshop.bookmark',resource);current(token,s);
    await one(tx,'SELECT erafield_private.set_workshop_bookmark($1,$2,$3)',[s.accountId,r.scenarioId,m.enabled]);
   }
   r=await target(tx,m);const result=await personal(tx,s,r);current(token,s);return result;
  });
 }
 return Object.freeze({run});
}
