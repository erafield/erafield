// CP68G: isolated review operations, never a production auth or moderation mount.
import {isQaScenarioPublicationHarness} from './qaScenarioPublication.mjs';
import {authorize} from '../contracts/authorization.mjs';
const uuid=v=>typeof v==='string'&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const check=(v,code)=>{if(!v)throw Object.assign(Error(code),{code});};
const clean=(v,max,multiline=false)=>typeof v==='string'&&v.trim()!==''&&[...v].length<=max&&![...v].some(c=>{const n=c.codePointAt(0);return n<32&&!(multiline&&n===10)||n>=127&&n<=159||n>=0xd800&&n<=0xdfff||n===0xfffd||n>=0x202a&&n<=0x202e||n>=0x2066&&n<=0x2069;});
const pair=['scenarioId','versionId'];
const own=['requestId',...pair,'expectedRevisionId','body'];
const match=(v,fields)=>exact(v,fields)&&fields.filter(k=>k.endsWith('Id')&&k!=='expectedRevisionId').every(k=>uuid(v[k]));
const rows=async(tx,sql,args=[])=>(await tx.query(sql,args)).rows;
const one=async(...args)=>(await rows(...args))[0];
const textRow='revision_id AS "revisionId",reviewed_version_id AS "reviewedVersionId",reviewed_version_ordinal AS "reviewedVersionOrdinal",author_username AS "authorUsername",body,created_at AS "createdAt"';
const date=v=>new Date(v).toISOString();
const project=r=>({...r,createdAt:date(r.createdAt)});
const known=new Set(['REVIEW_VERSION_UNAVAILABLE','INVALID_REVIEW_REQUEST','IDEMPOTENCY_CONFLICT','SELF_REVIEW_DENIED','STALE_REVIEW_HEAD','INVALID_REVIEW_WITHDRAWAL','INVALID_REVIEW_BODY','REVIEW_MODERATION_HOLD','REVIEW_RATE_LIMIT','REVIEW_NOT_PUBLIC','SELF_REPORT_DENIED','REVIEW_ALREADY_REPORTED','REPORT_RATE_LIMIT','REPORT_NOT_FOUND','REPORT_ALREADY_DECIDED','MODERATION_CONFLICT_OF_INTEREST','STAFF_REQUIRED','STAFF_DISCORD_REQUIRED','ACCOUNT_INACTIVE']);
export function createQaWorkshopReviews(publication){
 check(isQaScenarioPublicationHarness(publication),'INVALID_QA_PUBLICATION_HARNESS');
 const {db,sessions}=publication;
 const current=(token,s)=>check(sessions.resolve(token)===s,'SESSION_INVALID');
 async function account(tx,token,s,action,resource=null){
  current(token,s);
  const a=await one(tx,'SELECT account_id AS "accountId",role,status,governance_revision::text AS "governanceRevision",coalesce(publishing_restricted_until>clock_timestamp(),false) AS "publishingRestricted",erafield_private.staff_discord_current(account_id) AS "discordMembershipCurrent" FROM erafield_private.accounts WHERE account_id=$1 FOR UPDATE',[s.accountId]);
  check(a&&a.governanceRevision===s.governanceRevision,'SESSION_INVALID');
  const decision=authorize({...a,emailVerified:s.emailVerified,profileComplete:s.profileComplete,mfaSatisfied:s.mfaSatisfied,sessionCurrent:true},action,resource??{kind:'account',ownerId:s.accountId,accountId:s.accountId});check(decision.allowed,decision.code);
 }
 async function publicList(m){
  check(match(m,pair),'INVALID_REVIEW_METADATA');
  return db.transaction(async tx=>{
   // Same current version and dependency fence as writes. No auth, no private fields.
   await tx.query('SELECT erafield_private.lock_workshop_review_target($1,$2)',[m.scenarioId,m.versionId]);
   const list=await rows(tx,'SELECT '+textRow+',count(*) OVER()::text AS total FROM erafield_private.workshop_visible_reviews WHERE scenario_id=$1 ORDER BY created_at DESC,revision_id LIMIT 24',[m.scenarioId]);
   const total=Number(list[0]?.total??0);check(Number.isSafeInteger(total)&&total>=list.length,'INVALID_REVIEW_RESPONSE');
   return {simulation:true,...m,total,items:list.map(({total,...r})=>project(r))};
  });
 }
 async function ownHead(tx,s,scenarioId){
  const r=await one(tx,'SELECT h.revision_id AS "revisionId",h.reviewed_version_id AS "reviewedVersionId",v.ordinal AS "reviewedVersionOrdinal",h.body,h.created_at AS "createdAt" FROM erafield_private.workshop_review_heads h JOIN erafield_private.scenario_versions v ON v.version_id=h.reviewed_version_id WHERE h.scenario_id=$1 AND h.author_id=$2',[scenarioId,s.accountId]);
  const {held}=await one(tx,"SELECT EXISTS(SELECT 1 FROM erafield_private.workshop_review_revisions x JOIN erafield_private.workshop_review_reports r USING(revision_id) JOIN erafield_private.workshop_review_decisions d USING(report_id) WHERE x.scenario_id=$1 AND x.author_id=$2 AND d.outcome='hide') AS held",[scenarioId,s.accountId]);
  const {canWrite}=await one(tx,'SELECT EXISTS(SELECT 1 FROM erafield_private.workshop_distributable_publications WHERE scenario_id=$1 AND owner_id<>$2) AS "canWrite"',[scenarioId,s.accountId]);
  return {head:r?project(r):null,held,canWrite:canWrite&&!held};
 }
 async function run(op,m,token){
  try{
   if(op==='reviewList')return await publicList(m);
   const s=sessions.resolve(token);check(s,'SESSION_INVALID');
   if(op==='reviewOwn')check(match(m,['scenarioId']),'INVALID_REVIEW_METADATA');
   else if(op==='reviewWrite')check(match(m,own)&&(m.expectedRevisionId===null||uuid(m.expectedRevisionId))&&(m.body===null||clean(m.body,2000,true)),'INVALID_REVIEW_METADATA');
   else if(op==='reviewReport')check(match(m,['requestId',...pair,'revisionId','category','explanation'])&&['harassment','spam','content','other'].includes(m.category)&&clean(m.explanation,1000),'INVALID_REVIEW_METADATA');
   else if(op==='reviewModerationList')check(exact(m,[]),'INVALID_REVIEW_METADATA');
   else if(op==='reviewModerationDecide')check(match(m,['requestId','reportId','outcome','reason'])&&['dismiss','hide'].includes(m.outcome)&&clean(m.reason,1000),'INVALID_REVIEW_METADATA');
   else check(false,'INVALID_REVIEW_METADATA');
   return await db.transaction(async tx=>{
    if(op==='reviewModerationList'||op==='reviewModerationDecide'){
     await account(tx,token,s,op==='reviewModerationList'?'moderation.review.read':'moderation.review.decide');
     current(token,s);
     if(op==='reviewModerationDecide'){
      const r=await one(tx,'SELECT erafield_private.decide_workshop_review_report($1,$2,$3,$4,$5) AS "decisionId"',[s.accountId,m.requestId,m.reportId,m.outcome,m.reason]);
      current(token,s);return {simulation:true,...r};
     }
     const items=await rows(tx,'SELECT r.report_id AS "reportId",r.revision_id AS "revisionId",r.category,r.explanation,x.scenario_id AS "scenarioId",x.reviewed_version_id AS "reviewedVersionId",x.body,r.created_at AS "createdAt" FROM erafield_private.workshop_review_reports r JOIN erafield_private.workshop_review_revisions x USING(revision_id) WHERE NOT EXISTS(SELECT 1 FROM erafield_private.workshop_review_decisions d WHERE d.report_id=r.report_id) ORDER BY r.created_at,r.report_id LIMIT 24');
     current(token,s);return {simulation:true,items:items.map(project)};
    }
    await account(tx,token,s,op==='reviewReport'?'workshop.review.report':op==='reviewWrite'&&m.body===null?'workshop.review.withdraw':'workshop.review.own');
    if(op==='reviewOwn'){
     const v=await ownHead(tx,s,m.scenarioId);current(token,s);return {simulation:true,scenarioId:m.scenarioId,...v};
    }
    if(op==='reviewWrite'){
     if(m.body!==null){
      // SQL performs current-version, author, exact replay and moderation checks.
      // Resolve resource from canonical scenario (including historic replays).
      const prior=await one(tx,'SELECT revision_id FROM erafield_private.workshop_review_revisions WHERE revision_id=$1 AND author_id=$2',[m.requestId,s.accountId]);
      if(!prior){
       const r=await one(tx,'SELECT owner_id AS "ownerId",visibility FROM erafield_private.scenarios WHERE scenario_id=$1 FOR UPDATE',[m.scenarioId]);
       check(r?.visibility==='published','REVIEW_VERSION_UNAVAILABLE');
       await account(tx,token,s,'workshop.review.write',{kind:'scenario',scenarioId:m.scenarioId,ownerId:r.ownerId,visibility:r.visibility});
      }
     }
     current(token,s);
     const r=await one(tx,'SELECT erafield_private.write_workshop_review($1,$2,$3,$4,$5,$6) AS "revisionId"',[s.accountId,m.requestId,m.scenarioId,m.versionId,m.expectedRevisionId,m.body]);
     const v=await ownHead(tx,s,m.scenarioId);current(token,s);return {simulation:true,scenarioId:m.scenarioId,...r,...v};
    }
    current(token,s);
    const r=await one(tx,'SELECT erafield_private.report_workshop_review($1,$2,$3,$4,$5,$6,$7) AS "reportId"',[s.accountId,m.requestId,m.scenarioId,m.versionId,m.revisionId,m.category,m.explanation]);
    current(token,s);return {simulation:true,revisionId:m.revisionId,...r};
   });
  }catch(e){if(e?.code==='23514'&&known.has(e.message))throw Object.assign(Error(e.message),{code:e.message});throw e;}
 }
 return Object.freeze({run});
}
