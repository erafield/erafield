// Trusted local QA writer. Never expose these methods to client-supplied
// profile/path/actor/receipt input. No publication or admission operation.
import {normalizeRuntimeDefaultProfile,inspectRuntimeDependencyPlan} from './runtimeDefaultProfile.mjs';
const uuid=v=>typeof v==='string'&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
function requireDb(db){if(typeof db?.transaction!=='function')throw Error('INVALID_DEPENDENCY_REPOSITORY');}
export async function registerRuntimeDefaultProfile(db,input){
 requireDb(db);
 const {profile,profileSha256}=normalizeRuntimeDefaultProfile(input),json=JSON.stringify(profile);
 return db.transaction(async tx=>{
  await tx.query('INSERT INTO erafield_private.runtime_default_profiles(profile_sha256,profile_json) VALUES($1,$2) ON CONFLICT(profile_sha256) DO NOTHING',[profileSha256,json]);
  const rows=(await tx.query('SELECT profile_json FROM erafield_private.runtime_default_profiles WHERE profile_sha256=$1',[profileSha256])).rows;
  if(rows.length!==1||rows[0].profile_json!==json)throw Error('RUNTIME_PROFILE_BINDING_CONFLICT');
  return profileSha256;
 });
}
export async function recordScenarioDependencyBinding(db,{actorId,scenarioId,versionId,archive,profile:input,paths,options}){
 requireDb(db);
 if(![actorId,scenarioId,versionId].every(uuid))throw Error('INVALID_DEPENDENCY_BINDING_SCOPE');
 const {profile,profileSha256}=normalizeRuntimeDefaultProfile(input);
 // Reinspect actual archive, actual current registry, and actual local bytes.
 // No API accepts a previously fabricated plan as a binding.
 const plan=await inspectRuntimeDependencyPlan(archive,db,profile,paths,options);
 if(!plan.declaredReferencesByteChecked)throw Error('DEPENDENCY_BYTE_CHECK_INCOMPLETE');
 const {planSha256,...body}=plan;
 const bindingId=await db.transaction(async tx=>{
  const registered=(await tx.query('SELECT profile_json FROM erafield_private.runtime_default_profiles WHERE profile_sha256=$1',[profileSha256])).rows;
  if(registered.length!==1||registered[0].profile_json!==JSON.stringify(profile))throw Error('DEPENDENCY_PROFILE_NOT_REGISTERED');
  const r=(await tx.query('SELECT erafield_private.record_scenario_dependency_binding($1,$2,$3,$4,$5,$6) AS id',[actorId,scenarioId,versionId,profileSha256,planSha256,JSON.stringify(body)])).rows[0];
  if(!uuid(r?.id))throw Error('INVALID_DEPENDENCY_BINDING_RECEIPT');
  return r.id;
 });
 return Object.freeze({bindingId,scenarioId,versionId,profileSha256,planSha256,packageSha256:plan.packageSha256,packageBytes:plan.packageBytes,declaredReferencesByteChecked:true,dependenciesVerified:false,admissionAllowed:false});
}
