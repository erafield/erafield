// Narrow production repository adapters. No caller-supplied SQL.
import {contextArgs,uuid,exact,check} from './contentWriterContracts.mjs';
async function scalar(tx,sql,args){
 const {rows}=await tx.query(sql,args);
 check(rows.length===1&&exact(rows[0],['result']),'INVALID_CONTENT_RESULT');
 return rows[0].result;
}
export function createProductionDeliveryRepository(bridge){
 return Object.freeze({
  completedTransfer({scenarioId,versionId}){
   check(uuid(scenarioId)&&uuid(versionId),'INVALID_CONTENT_TARGET');
   return bridge.transaction(async tx=>check(await scalar(tx,'SELECT erafield_production_delivery.completed_workshop_transfer($1::uuid,$2::uuid) AS result',[scenarioId,versionId])===true,'INVALID_TRANSFER_RECEIPT'));
  },
  withScenario(s,v,run){check(uuid(s)&&uuid(v),'INVALID_CONTENT_TARGET');return bridge.transaction(async tx=>run(await scalar(tx,'SELECT erafield_production_delivery.scenario($1::uuid,$2::uuid) AS result',[s,v])));},
  withFlag(k,run){check(uuid(k),'INVALID_CONTENT_TARGET');return bridge.transaction(async tx=>run(await scalar(tx,'SELECT erafield_production_delivery.flag($1::uuid) AS result',[k])));}
 });
}
export function createProductionCloudRepository(bridge){
 return Object.freeze({withSession(c,run){
  const args=contextArgs(c);
  return bridge.transaction(async tx=>{
   let active=true;
   const call=(name,extra=[])=>{
    check(active,'CONTENT_TRANSACTION_CLOSED');
    const suffix=name==='revision'?',$8::uuid':'';
    return scalar(tx,'SELECT erafield_production_cloud.'+name+'($1::text,$2::uuid,$3::uuid,$4::uuid,$5::bigint,$6::boolean,$7::bigint'+suffix+') AS result',args.concat(extra));
   };
   try{return await run(await call('account'),Object.freeze({snapshot:()=>call('snapshot'),revision:k=>{check(uuid(k),'INVALID_CONTENT_TARGET');return call('revision',[k]);}}));}
   finally{active=false;}
  });
 }});
}
export function createProductionDependencyRepository(bridge){
 const isolation='SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY';
 const query='SELECT * FROM erafield_private.resolve_tiled_dependency($1,$2,$3)';
 const resolve=(tx,sql,args)=>{
  check(sql===query&&Array.isArray(args)&&args.length===3,'INVALID_DEPENDENCY_QUERY');
  return tx.query('SELECT * FROM erafield_production_dependency.resolve($1::text,$2::bigint,$3::text)',args);
 };
 return Object.freeze({
  query:(sql,args)=>bridge.transaction(tx=>resolve(tx,sql,args)),
  transaction:run=>bridge.transaction(tx=>run(Object.freeze({exec:async sql=>{check(sql===isolation,'INVALID_DEPENDENCY_QUERY');},query:(sql,args)=>resolve(tx,sql,args)})))
 });
}

