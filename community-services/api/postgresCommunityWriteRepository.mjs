// A single trusted database transaction holds the authoritative account lock
// from principal derivation through the existing guarded SQL procedure.
import {createPostgresCommunityReadRepository} from './postgresCommunityReadRepository.mjs';
import {flagPackWriteOperations} from './postgresFlagPackRepository.mjs';
export function createPostgresCommunityWriteRepository(db){
 if(!db||typeof db.transaction!=='function')throw Error('INVALID_TRANSACTION_ADAPTER');
 return Object.freeze({
  withAccount(accountId,run){
   return db.transaction(async tx=>{
    const q=async(sql,args)=>(await tx.query(sql,args)).rows;
    const one=async(sql,args)=>(await q(sql,args))[0];
    const account=await one("SELECT account_id AS \"accountId\",role,status,governance_revision::text AS \"governanceRevision\",coalesce(publishing_restricted_until>clock_timestamp(),false) AS \"publishingRestricted\",erafield_private.staff_discord_current(account_id) AS \"discordMembershipCurrent\" FROM erafield_private.accounts WHERE account_id=$1 FOR UPDATE",[accountId]);
    if(!account)return run(null,null);
    const ops=Object.freeze({
     ...flagPackWriteOperations(tx,accountId),
     async scenario(target){
      const r=await one("SELECT scenario_id AS \"scenarioId\",owner_id AS \"ownerId\" FROM erafield_private.workshop_publications WHERE scenario_id=$1",[target]);
      return r?{kind:'scenario',visibility:'published',...r}:null;
     },
     async flag(target){
      const r=await one("SELECT flag_id AS \"flagId\",owner_id AS \"ownerId\" FROM erafield_private.flag_catalogue WHERE flag_id=$1",[target]);
      return r?{kind:'flag',visibility:'published',...r}:null;
     },
     async rate(target,stars){return (await one('SELECT erafield_private.set_workshop_rating($1,$2,$3) AS stars',[accountId,target,stars])).stars;},
     async bookmark(target,enabled){return (await one('SELECT erafield_private.set_workshop_bookmark($1,$2,$3) AS enabled',[accountId,target,enabled])).enabled;},
     async bookmarks(limit){return createPostgresCommunityReadRepository(tx).listBookmarks(accountId,limit);},
     async flagSubject(subjectId){return (await one('SELECT subject_id AS "subjectId",subject_kind AS "subjectKind" FROM erafield_private.flag_subjects WHERE subject_id=$1',[subjectId]))??null;},
     async reserveFlagUpload(v,t,revision,validationDigest,policyDigest){
      return (await one('SELECT erafield_private.reserve_flag_upload($1,$2,$3,$4::jsonb,$5,$6,$7,$8,$9,$10) AS id',[accountId,v.requestId,revision,JSON.stringify(v),t.sha256,t.bytes,t.widthPx,t.heightPx,validationDigest,policyDigest])).id;
     },
     async finalizeFlagUpload(reservationId,storageDigest){
      return (await one('SELECT erafield_private.finalize_flag_upload($1,$2,$3) AS id',[accountId,reservationId,storageDigest])).id;
     },
     // Flag publication is only reachable through a committed reservation.
     async hasOwnReport(requestId){return Boolean(await one('SELECT report_id FROM erafield_private.content_reports WHERE reporter_id=$1 AND request_id=$2',[accountId,requestId]));},
     async report({requestId,scenarioId,versionId,flagId,category,explanation}){
      return (await one('SELECT erafield_private.submit_content_report($1,$2,$3,$4,$5,$6,$7) AS id',[accountId,requestId,scenarioId,versionId,flagId,category,explanation])).id;
     }
    });
    return run(account,ops);
   });
  }
 });
}
