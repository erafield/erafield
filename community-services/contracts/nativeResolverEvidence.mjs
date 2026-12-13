// Local trusted diagnostic only; no client-supplied profile, path or source.
import {createHash} from 'node:crypto';
import {open,lstat} from 'node:fs/promises';
import path from 'node:path';
import {Worker} from 'node:worker_threads';
import {inspectScenarioPackageNativeResolverInput} from '../validation/zipEnvelope.mjs';
import {NATIVE_PROBE_LIMITS} from '../validation/scenarioNativeResolverInput.mjs';
const schema='erafield-native-resolver-profile/1',policy='raw-world-domain-probes/1';
export const NATIVE_RESOLVER_SOURCES=Object.freeze(['server/nameKey.js','src/runtime/generated/countryNames.js','src/runtime/generated/officialCountryAliases.js','src/runtime/ownerNames.js','src/runtime/polityIdentity.js','src/runtime/worldLookups.js']);
const hash=b=>createHash('sha256').update(b).digest('hex');
const digest=v=>typeof v==='string'&&v.length===64&&/^[a-f0-9]{64}$/.test(v);
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const check=(v,code)=>{if(!v)throw Object.assign(Error(code),{code});};
export function normalizeNativeResolverProfile(input){
 check(exact(input,['schema','policy','gitHead','sources'])&&input.schema===schema&&input.policy===policy&&typeof input.gitHead==='string'&&input.gitHead.length===40&&/^[a-f0-9]{40}$/.test(input.gitHead),'INVALID_NATIVE_RESOLVER_PROFILE');
 check(exact(input.sources,NATIVE_RESOLVER_SOURCES),'INVALID_NATIVE_RESOLVER_SOURCES');
 const sources={};let total=0;
 for(const p of NATIVE_RESOLVER_SOURCES){
  const s=input.sources[p];check(exact(s,['sha256','bytes'])&&digest(s.sha256)&&Number.isSafeInteger(s.bytes)&&s.bytes>0&&s.bytes<=NATIVE_PROBE_LIMITS.sourceBytes,'INVALID_NATIVE_RESOLVER_SOURCE');
  total+=s.bytes;check(total<=NATIVE_PROBE_LIMITS.sourceBytes,'NATIVE_PROBE_SOURCE_LIMIT');sources[p]=Object.freeze({sha256:s.sha256,bytes:s.bytes});
 }
 const profile=Object.freeze({schema,policy,gitHead:input.gitHead,sources:Object.freeze(sources)});
 return Object.freeze({profile,profileSha256:hash(JSON.stringify(profile))});
}
async function captureSources(root,profile){
 const sources={};
 for(const [p,id] of Object.entries(profile.sources)){
  let file;try{
   const location=path.join(root,...p.split('/')),entry=await lstat(location);
   check(entry.isFile()&&!entry.isSymbolicLink(),'INVALID_NATIVE_SOURCE_FILE');
   file=await open(location,'r');const before=await file.stat({bigint:true});
   check(before.isFile()&&before.size===BigInt(id.bytes),'NATIVE_SOURCE_SIZE_MISMATCH');
   const b=Buffer.alloc(id.bytes);let offset=0;
   while(offset<b.length){const {bytesRead}=await file.read(b,offset,b.length-offset,offset);check(bytesRead>0,'NATIVE_SOURCE_SIZE_MISMATCH');offset+=bytesRead;}
   const after=await file.stat({bigint:true});
   check(['size','mtimeNs','ctimeNs','ino','dev'].every(k=>before[k]===after[k]),'NATIVE_SOURCE_CHANGED');
   check(hash(b)===id.sha256,'NATIVE_SOURCE_HASH_MISMATCH');
   const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(b);
   check(Buffer.from(text,'utf8').equals(b),'INVALID_NATIVE_SOURCE_UTF8');
   sources[p]=text;
  }catch(e){if(e.code&&e.code.startsWith('NATIVE_')||e.code==='INVALID_NATIVE_SOURCE_FILE'||e.code==='INVALID_NATIVE_SOURCE_UTF8')throw e;throw Object.assign(Error('NATIVE_SOURCE_READ_FAILED'),{code:'NATIVE_SOURCE_READ_FAILED'});}
  finally{if(file)await file.close();}
 }
 return sources;
}
function execute(sources,projectionJson){
 return new Promise((resolve,reject)=>{
  const w=new Worker(new URL('./nativeResolverWorker.mjs',import.meta.url),{workerData:{sources,projectionJson},execArgv:['--experimental-vm-modules','--no-warnings'],resourceLimits:{maxOldGenerationSizeMb:96,maxYoungGenerationSizeMb:16,stackSizeMb:4}});
  let settled=false;
  const finish=(err,result)=>{if(settled)return;settled=true;clearTimeout(timer);void w.terminate().catch(()=>{});if(err)reject(Object.assign(Error(err),{code:err}));else resolve(result);};
  const timer=setTimeout(()=>finish('NATIVE_PROBE_TIMEOUT'),5000);
  w.once('message',m=>m?.ok===true?finish(null,m.result):finish(m?.code??'NATIVE_PROBE_EXECUTION_FAILED'));
  w.once('error',()=>finish('NATIVE_PROBE_EXECUTION_FAILED'));
  w.once('exit',()=>finish('NATIVE_PROBE_EXECUTION_FAILED'));
 });
}
export async function inspectNativeResolverEvidence(input,{sourceRoot,profile:profileInput,approvedProfileSha256}){
 check(typeof sourceRoot==='string'&&path.isAbsolute(sourceRoot),'INVALID_NATIVE_SOURCE_ROOT');
 const {profile,profileSha256}=normalizeNativeResolverProfile(profileInput);
 check(digest(approvedProfileSha256)&&approvedProfileSha256===profileSha256,'UNAPPROVED_NATIVE_RESOLVER_PROFILE');
 // The ZIP is copied synchronously by the envelope inspector before any await.
 const pending=inspectScenarioPackageNativeResolverInput(input);
 const {bytes,sha256,diagnostics,projectionJson}=await pending;
 const sources=await captureSources(sourceRoot,profile);
 const result=await execute(sources,projectionJson);
 const expected=JSON.parse(projectionJson).groups;
 check(result&&Array.isArray(result.domains)&&result.domains.length===expected.length&&Number.isSafeInteger(result.uniquePolicyEvaluations)&&result.uniquePolicyEvaluations>=0&&result.uniquePolicyEvaluations<=NATIVE_PROBE_LIMITS.uniqueDomainTokens,'INVALID_NATIVE_PROBE_RESULT');
 const domains=result.domains.map((d,i)=>{
  const g=expected[i],n=g.empty+g.invalid+g.tokens.reduce((sum,[,c])=>sum+c,0);
  check(d.domain===g.domain&&d.policy===g.policy&&d.occurrences===n&&d.distinctTokens===g.tokens.length&&d.counts&&Object.values(d.counts).every(c=>Number.isSafeInteger(c)&&c>0)&&Object.values(d.counts).reduce((a,b)=>a+b,0)===n,'INVALID_NATIVE_PROBE_RESULT');
  return Object.freeze({...d,counts:Object.freeze({...d.counts})});
 });
 const receipt=Object.freeze({schema:'erafield-native-resolver-evidence/1',packageSha256:sha256,packageBytes:bytes,profileSha256,
  sourceGitHead:profile.gitHead,policy:profile.policy,domains:Object.freeze(domains),uniquePolicyEvaluations:result.uniquePolicyEvaluations,
  authoredReferenceOccurrences:diagnostics.occurrences,polityReferenceOccurrences:domains.reduce((n,d)=>n+d.occurrences,0),nativeProbeExecuted:true,rawWorldOnly:true,stockCatalogInspected:false,
  nativeSemanticsVerified:false,admissionAllowed:false});
 return Object.freeze({...receipt,evidenceSha256:hash(JSON.stringify(receipt))});
}
