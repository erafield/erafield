// Trusted current-public lookup under content lock. No raw object key,
// arbitrary SQL, private save read or download-telemetry assertion.
export function createPostgresPublicDeliveryRepository(db,{requireDependencyBinding=false}={}){
 if(typeof requireDependencyBinding!=='boolean'||!db||typeof db.transaction!=='function')throw Error('INVALID_TRANSACTION_ADAPTER');
 return Object.freeze({
  withScenario(scenarioId,versionId,run){
   return db.transaction(async tx=>{
    if(requireDependencyBinding){
     // Reuse the canonical scenario -> sorted dependency lock -> visibility
     // recheck. This requires a separately reviewed delivery database role.
     // The existing catalogue reader cannot run this locking function.
     try{await tx.query('SELECT erafield_private.lock_workshop_review_target($1,$2)',[scenarioId,versionId]);}
     catch(e){if(e?.code==='23514'&&e.message==='REVIEW_VERSION_UNAVAILABLE')throw Object.assign(Error('DELIVERY_NOT_PUBLIC'),{code:'DELIVERY_NOT_PUBLIC'});throw e;}
     const rows=(await tx.query('SELECT p.scenario_id AS "scenarioId",p.version_id AS "versionId",v.package_sha256 AS sha256,p.package_bytes AS bytes FROM erafield_private.workshop_distributable_publications p JOIN erafield_private.scenario_versions v USING(scenario_id,version_id) WHERE p.scenario_id=$1 AND p.version_id=$2',[scenarioId,versionId])).rows;
     if(rows.length!==1)throw Error('INVALID_DELIVERY_TARGET');
     return run(rows[0]);
    }
    await tx.query('SELECT scenario_id FROM erafield_private.scenarios WHERE scenario_id=$1 FOR SHARE',[scenarioId]);
    const r=(await tx.query('SELECT p.scenario_id AS "scenarioId",p.version_id AS "versionId",v.package_sha256 AS sha256,p.package_bytes AS bytes FROM erafield_private.workshop_publications p JOIN erafield_private.scenario_versions v USING(scenario_id,version_id) WHERE p.scenario_id=$1 AND p.version_id=$2',[scenarioId,versionId])).rows[0];
    return run(r??null);
   }).catch(e=>{if(requireDependencyBinding&&e?.code==="DELIVERY_NOT_PUBLIC")return run(null);throw e;});
  },
  withFlag(flagId,run){
   return db.transaction(async tx=>{
    await tx.query('SELECT flag_id FROM erafield_private.community_flags WHERE flag_id=$1 FOR SHARE',[flagId]);
    const r=(await tx.query('SELECT asset_sha256 AS sha256,image_bytes AS bytes,width_px AS "widthPx",height_px AS "heightPx",media_type AS "mediaType" FROM erafield_private.flag_catalogue WHERE flag_id=$1',[flagId])).rows[0];
    return run(r??null);
   });
  }
 });
}
