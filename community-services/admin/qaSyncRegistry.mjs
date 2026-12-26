// CP54 disposable persistent sync metadata. No native profile access,
// network, credentials, activation, automatic overwrite, or remote authority.
import {createHash,randomUUID} from 'node:crypto';
import {mkdtemp,mkdir,lstat,realpath,open,readFile,rename,unlink,rmdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {strictJson} from '../validation/scenarioManifest.mjs';
const schema='erafield-qa-sync-registry/1',limit=4_000_000,maxRows=4096;
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const digest=v=>typeof v==='string'&&v.length===64&&/^[a-f0-9]+$/.test(v);
const uuid=v=>typeof v==='string'&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const local=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&/^[a-z0-9][a-z0-9-]*$/.test(v)&&!['default','modern-day-classic'].includes(v);
const size=v=>Number.isSafeInteger(v)&&v>=1&&v<=50_000_000;
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const check=(v,code)=>{if(!v)throw Object.assign(Error(code),{code});};
const pick=(v,k)=>Object.fromEntries(k.map(x=>[x,v[x]]));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const scopeKeys=['accountId','profileId'];
const scenarioKeys=['localScenarioId','scenarioId','versionId','packageSha256','packageBytes','localProjectionSha256'];
const revisionKeys=['localGameId','localScenarioId','campaignId','revisionId','baseRevisionId','scenarioId','versionId','sha256','bytes','localContentSha256'];
const stateKeys=['schema','scope','generation','scenarios','revisions'];
const stateName='qa-sync-registry.json';
function normalizedScope(s){check(exact(s,scopeKeys)&&scopeKeys.every(k=>uuid(s[k])),'QA_SYNC_SCOPE');return pick(s,scopeKeys);}
function scenario(v){check(exact(v,scenarioKeys)&&local(v.localScenarioId)&&uuid(v.scenarioId)&&uuid(v.versionId)&&digest(v.packageSha256)&&size(v.packageBytes)&&digest(v.localProjectionSha256),'QA_SYNC_SCENARIO_RECORD');return pick(v,scenarioKeys);}
function revision(v){check(exact(v,revisionKeys)&&local(v.localGameId)&&local(v.localScenarioId)&&[v.campaignId,v.revisionId,v.scenarioId,v.versionId].every(uuid)&&(v.baseRevisionId===null||uuid(v.baseRevisionId))&&v.baseRevisionId!==v.revisionId&&digest(v.sha256)&&size(v.bytes)&&digest(v.localContentSha256),'QA_SYNC_REVISION_RECORD');return pick(v,revisionKeys);}
function validate(state,scope){
 check(exact(state,stateKeys)&&state.schema===schema&&same(normalizedScope(state.scope),scope)&&Number.isSafeInteger(state.generation)&&state.generation>=0&&Array.isArray(state.scenarios)&&Array.isArray(state.revisions)&&state.scenarios.length<=maxRows&&state.revisions.length<=maxRows,'QA_SYNC_STATE');
 const ss=new Map(),vv=new Map(),gg=new Set(),rr=new Map();
 for(const x of state.scenarios){const s=scenario(x);check(!ss.has(s.localScenarioId),'QA_SYNC_DUPLICATE_LOCAL');ss.set(s.localScenarioId,s);const k=pick(s,['scenarioId','packageSha256','packageBytes']);check(!vv.has(s.versionId)||same(vv.get(s.versionId),k),'QA_SYNC_VERSION_CONFLICT');vv.set(s.versionId,k);}
 for(const x of state.revisions){const r=revision(x),s=ss.get(r.localScenarioId);check(!gg.has(r.localGameId)&&s&&s.scenarioId===r.scenarioId&&s.versionId===r.versionId,'QA_SYNC_REVISION_DEPENDENCY');gg.add(r.localGameId);const k=pick(r,['campaignId','baseRevisionId','scenarioId','versionId','sha256','bytes']);check(!rr.has(r.revisionId)||same(rr.get(r.revisionId),k),'QA_SYNC_REVISION_CONFLICT');rr.set(r.revisionId,k);}
 return state;
}
async function writeState(root,state){
 const body=JSON.stringify({state,checksum:hash(state)});check(Buffer.byteLength(body)<=limit,'QA_SYNC_LIMIT');
 const tmp=path.join(root,'.pending-'+randomUUID()),dest=path.join(root,stateName);
 let h,created=false;
 try{h=await open(tmp,'wx',0o600);created=true;await h.writeFile(body,'utf8');await h.sync();await h.close();h=null;await rename(tmp,dest);created=false;}
 finally{if(h)await h.close();if(created)await unlink(tmp);}
}
async function safeRoot(root){
 // Only the specific temporary QA registry namespace, never a native root.
 const base=await realpath(tmpdir()),resolved=await realpath(root),stat=await lstat(root);
 check(stat.isDirectory()&&!stat.isSymbolicLink()&&path.dirname(resolved)===base&&/^erafield-qa-sync-[A-Za-z0-9]+$/.test(path.basename(resolved)),'QA_SYNC_ROOT');return resolved;
}
async function readState(root,scope){
 const p=path.join(root,stateName),st=await lstat(p);
 check(st.isFile()&&!st.isSymbolicLink()&&st.size<=limit,'QA_SYNC_STATE');
 const raw=await readFile(p);check(raw.length===st.size&&raw.length<=limit,'QA_SYNC_STATE');
 const envelope=strictJson(raw,limit,'QA_SYNC_LIMIT');
 check(exact(envelope,['state','checksum'])&&digest(envelope.checksum)&&hash(envelope.state)===envelope.checksum,'QA_SYNC_CHECKSUM');
 return validate(envelope.state,scope);
}
export async function createQaSyncRegistry(scope,bridge){
 const s=normalizedScope(scope),root=await mkdtemp(path.join(await realpath(tmpdir()),'erafield-qa-sync-'));
 await writeState(root,{schema,scope:s,generation:0,scenarios:[],revisions:[]});
 return openQaSyncRegistry(root,s,bridge);
}
export async function openQaSyncRegistry(root,scope,bridge){
 const s=normalizedScope(scope);root=await safeRoot(root);
 check(['describeScenarioBinding','verifyCloudLocalProjection','stageWorkshop','bindScenario','stageCloud'].every(k=>typeof bridge?.[k]==='function'),'QA_SYNC_BRIDGE');
 await readState(root,s);
 // Lock across independent handles/processes. Stale lock fails closed; no
 // automated lock removal, rollback guessing or destructive recovery.
 async function locked(fn){
  const lock=path.join(root,'.writer');
  try{await mkdir(lock);}catch(e){if(e.code==='EEXIST')throw Object.assign(Error('QA_SYNC_BUSY'),{code:'QA_SYNC_BUSY'});throw e;}
  try{return await fn(await readState(root,s));}finally{await rmdir(lock);}
 }
 async function mutate(fn){
  return locked(async state=>{
   const {value,changed}=fn(state);
   if(changed){check(state.generation<Number.MAX_SAFE_INTEGER,'QA_SYNC_LIMIT');state.generation++;validate(state,s);await writeState(root,state);}
   return structuredClone(value);
  });
 }
 async function snapshot(){return structuredClone(await readState(root,s));}
 async function recordScenario(binding,localExport){
  const row=scenario(pick(bridge.describeScenarioBinding(binding,localExport),scenarioKeys));
  return mutate(state=>{
   const old=state.scenarios.find(x=>x.localScenarioId===row.localScenarioId);
   if(old){check(same(old,row),'QA_SYNC_LOCAL_BINDING_CONFLICT');return {value:old,changed:false};}
   state.scenarios.push(row);return {value:row,changed:true};
  });
 }
 async function reopenScenario(localId,packageBytes,freshExport){
  check(local(localId),'QA_SYNC_LOCAL_ID');
  const row=(await snapshot()).scenarios.find(x=>x.localScenarioId===localId);check(row,'QA_SYNC_BINDING_NOT_FOUND');
  const stage=await bridge.stageWorkshop(packageBytes,{scenarioId:row.scenarioId,versionId:row.versionId,sha256:row.packageSha256,bytes:row.packageBytes});
  const binding=bridge.bindScenario(stage,freshExport);
  check(same(scenario(pick(bridge.describeScenarioBinding(binding,freshExport),scenarioKeys)),row),'QA_SYNC_LOCAL_BINDING_CONFLICT');
  return binding;
 }
 function localRevision(localGameId,stage,binding,localExport,game,snapshotsText){
  const b=scenario(pick(bridge.describeScenarioBinding(binding,localExport),scenarioKeys));
  const p=bridge.verifyCloudLocalProjection(stage,localExport,game,snapshotsText);
  check(p.localScenarioId===b.localScenarioId&&p.scenarioId===b.scenarioId&&p.versionId===b.versionId&&p.scenarioPackageSha256===b.packageSha256&&p.scenarioLocalProjectionSha256===b.localProjectionSha256,'QA_SYNC_REVISION_DEPENDENCY');
  return {binding:b,row:revision(pick({...p,localGameId},revisionKeys))};
 }
 async function recordRevision({localGameId,stage,binding,localExport,game,snapshotsText,expectedRevisionId}){
  check(expectedRevisionId===null||uuid(expectedRevisionId),'QA_SYNC_EXPECTED_REVISION');
  const {binding:b,row}=localRevision(localGameId,stage,binding,localExport,game,snapshotsText);
  return mutate(state=>{
   check(same(state.scenarios.find(x=>x.localScenarioId===b.localScenarioId),b),'QA_SYNC_BINDING_NOT_FOUND');
   const i=state.revisions.findIndex(x=>x.localGameId===row.localGameId),old=state.revisions[i];
   if(old&&old.revisionId===row.revisionId){check(same(old,row),'QA_SYNC_REVISION_CONFLICT');return {value:old,changed:false};}
   check((old?.revisionId??null)===expectedRevisionId,'QA_SYNC_STALE_CURSOR');
   if(old){check(row.baseRevisionId===old.revisionId&&['campaignId','localScenarioId','scenarioId','versionId'].every(k=>row[k]===old[k]),'QA_SYNC_BRANCH_MISMATCH');state.revisions[i]=row;}
   else state.revisions.push(row); // imported historical revision is a valid initial cursor
   return {value:row,changed:true};
  });
 }
 async function verifyRevision({localGameId,packageBytes,binding,localExport,game,snapshotsText}){
  check(local(localGameId),'QA_SYNC_LOCAL_ID');
  const state=await snapshot(),row=state.revisions.find(x=>x.localGameId===localGameId);check(row,'QA_SYNC_REVISION_NOT_FOUND');
  const stage=await bridge.stageCloud(packageBytes,row,binding,localExport);
  const proof=localRevision(localGameId,stage,binding,localExport,game,snapshotsText);
  check(same(state.scenarios.find(x=>x.localScenarioId===proof.binding.localScenarioId),proof.binding)&&same(proof.row,row),'QA_SYNC_REVISION_CONFLICT');
  return Object.freeze({...row,localDataProjectionMatched:true,simulation:true,productionSyncVerified:false});
 }
 return Object.freeze({root,snapshot,recordScenario,reopenScenario,recordRevision,verifyRevision});
}
