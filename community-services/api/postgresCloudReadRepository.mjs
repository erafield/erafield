// Trusted private cloud read repository. Requires a separate reviewed role
// with canonical account locking; never use the public catalogue reader.
const accountSql='SELECT account_id AS "accountId",role,status,governance_revision::text AS "governanceRevision",coalesce(publishing_restricted_until>clock_timestamp(),false) AS "publishingRestricted",erafield_private.staff_discord_current(account_id) AS "discordMembershipCurrent" FROM erafield_private.accounts WHERE account_id=$1 FOR UPDATE';
const revisionSql='SELECT r.owner_id AS "ownerId",r.campaign_id AS "campaignId",r.revision_id AS "revisionId",r.base_revision_id AS "baseRevisionId",r.save_sha256 AS "saveSha256",r.save_bytes AS "saveBytes",r.save_schema_version AS "saveSchemaVersion",r.game_version AS "gameVersion",r.scenario_id AS "scenarioId",r.scenario_version_id AS "scenarioVersionId",r.dependency_kind AS "dependencyKind" FROM erafield_private.cloud_revisions r JOIN erafield_private.cloud_revision_receipts a USING(owner_id,campaign_id,revision_id) WHERE r.owner_id=$1 AND r.revision_id=$2 AND NOT EXISTS(SELECT 1 FROM erafield_private.cloud_reclamations d WHERE d.revision_id=r.revision_id) AND NOT EXISTS(SELECT 1 FROM erafield_private.cloud_campaign_deletions c WHERE c.owner_id=r.owner_id AND c.campaign_id=r.campaign_id)';
const uuid=v=>typeof v==='string'&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
export function createPostgresCloudReadRepository(db){
 if(typeof db?.transaction!=='function')throw Error('INVALID_CLOUD_READ_REPOSITORY');
 return Object.freeze({withAccount(ownerId,run){
  if(!uuid(ownerId)||typeof run!=='function')throw Error('INVALID_CLOUD_READ_TARGET');
  return db.transaction(async tx=>{
   const a=(await tx.query(accountSql,[ownerId])).rows;
   if(a.length>1)throw Error('INVALID_CLOUD_ACCOUNT');
   let active=true;
   const guarded=async f=>{if(!active)throw Error('CLOUD_TRANSACTION_CLOSED');return f();};
   try{return await run(a[0]??null,Object.freeze({
    async revision(id){
     if(!uuid(id))throw Error('INVALID_CLOUD_READ_TARGET');
     return guarded(async()=>{const rows=(await tx.query(revisionSql,[ownerId,id])).rows;if(rows.length>1)throw Error('INVALID_CLOUD_REVISION');return rows[0]??null;});
    },
    snapshot(){return guarded(async()=>{
     const r=(await tx.query('SELECT erafield_private.cloud_retention_snapshot($1) AS snapshot',[ownerId])).rows;
     if(r.length!==1)throw Error('INVALID_CLOUD_SNAPSHOT');
     // Only committed, non-queued revisions on non-deleted campaigns. Limit
     // before materializing pin rows; snapshot function also enforces 10k.
     const pins=(await tx.query('SELECT r.revision_id AS "revisionId",r.scenario_id AS "scenarioId",r.scenario_version_id AS "scenarioVersionId",r.dependency_kind AS "dependencyKind" FROM erafield_private.cloud_revisions r WHERE owner_id=$1 LIMIT 10001',[ownerId])).rows;
     return {snapshot:r[0].snapshot,pins};
    });}
   }));}finally{active=false;}
  });
 }});
}
