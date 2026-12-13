// Executes only explicitly hashed, reviewed native modules supplied by the
// trusted adapter. VM context is defense in depth, NOT an untrusted-code sandbox.
import vm from 'node:vm';
import path from 'node:path';
import {parentPort,workerData} from 'node:worker_threads';
const entrySource=String.raw`
import {buildPolityIdentityIndex,resolvePolityIdentity,resolveScriptedPolityIdentity,isStockPolityName} from './src/runtime/polityIdentity.js';
import {buildOwnerAliasMap,canonicalOwnerName} from './src/runtime/ownerNames.js';
const {world,groups}=JSON.parse(globalThis.projectionJson);
const registry=world.polityOverrides;
const own=value=>typeof value==='string'&&Object.hasOwn(registry,value);
const aliases=buildOwnerAliasMap(registry),index=buildPolityIdentityIndex(world);
const cache=new Map();
const evaluate=(policy,token)=>{
 const key=JSON.stringify([policy,token]);if(cache.has(key))return cache.get(key);
 let status;
 try{
  if(policy==='owner-canonicalization'){
   const output=canonicalOwnerName(token,aliases);
   if(typeof output!=='string'||!output)status='invalid-native-output';
   else if(own(output))status=output===token?'declared-key-unchanged':'declared-key-canonicalized';
   else if(isStockPolityName(output))status=output===token?'stock-name-unchanged':'stock-name-canonicalized';
   else status=output===token?'undeclared-passthrough':'undeclared-transformed';
  }else if(policy==='strict-institution-polity-probe'){
   if(own(token))status='exact-authored-key';
   else {
    const r=resolvePolityIdentity(token,world,{allowUnknown:false,requireActive:false,allowStockBase:true,allowMapRefs:true,identityIndex:index});
    status=r.status;
    if(['exact-declared','explicit-declared-key','map-ref'].includes(status)&&!own(r.resolved))status='invalid-native-output';
    else if(status==='stock-base'&&(typeof r.resolved!=='string'||!r.resolved))status='invalid-native-output';
    else if(!['exact-declared','explicit-declared-key','map-ref','ambiguous-exact','ambiguous-map-ref','stock-base','unresolved','empty','invalid-native-output'].includes(status))status='invalid-native-output';
   }
  }else if(policy==='scripted-seat-probe'){
   const output=resolveScriptedPolityIdentity(world,token);
   status=typeof output!=='string'?'invalid-native-output':!output?'unresolved':own(output)?'declared-actor':'stock-or-legacy-actor';
  }else throw Error('UNKNOWN_POLICY');
 }catch{status='native-probe-error';}
 cache.set(key,status);return status;
};
const domains=groups.map(g=>{
 const counts=Object.create(null),add=(k,n)=>{if(n)counts[k]=(counts[k]??0)+n;};
 add('explicit-empty',g.empty);add('invalid-authored-token',g.invalid);
 for(const [token,n] of g.tokens)add(evaluate(g.policy,token),n);
 return {domain:g.domain,policy:g.policy,occurrences:g.empty+g.invalid+g.tokens.reduce((n,[,c])=>n+c,0),distinctTokens:g.tokens.length,counts};
});
export const result=JSON.stringify({domains,uniquePolicyEvaluations:cache.size});
`;
try{
 const context=vm.createContext({projectionJson:workerData.projectionJson},{codeGeneration:{strings:false,wasm:false}});
 const modules=new Map(),entry='__erafield_probe_entry__.mjs';
 const source=new Map(Object.entries(workerData.sources));source.set(entry,entrySource);
 const get=id=>{
  if(!source.has(id))throw Error('UNREVIEWED_NATIVE_IMPORT');
  if(!modules.has(id))modules.set(id,new vm.SourceTextModule(source.get(id),{context,identifier:id}));
  return modules.get(id);
 };
 const root=get(entry);
 await root.link((specifier,ref)=>{
  if(!specifier.startsWith('./')&&!specifier.startsWith('../'))throw Error('UNREVIEWED_NATIVE_IMPORT');
  const id=path.posix.normalize(path.posix.join(path.posix.dirname(ref.identifier),specifier));
  if(id===entry)throw Error('UNREVIEWED_NATIVE_IMPORT');return get(id);
 });
 await root.evaluate({timeout:3000});
 if(modules.size!==source.size)throw Error('UNUSED_NATIVE_SOURCE');
 const output=root.namespace.result;
 if(typeof output!=='string'||Buffer.byteLength(output)>64_000)throw Error('INVALID_NATIVE_PROBE_RESULT');
 parentPort.postMessage({ok:true,result:JSON.parse(output)});
}catch(e){parentPort.postMessage({ok:false,code:e?.message==='UNREVIEWED_NATIVE_IMPORT'?'UNREVIEWED_NATIVE_IMPORT':e?.message==='UNUSED_NATIVE_SOURCE'?'UNUSED_NATIVE_SOURCE':e?.code==='ERR_SCRIPT_EXECUTION_TIMEOUT'?'NATIVE_PROBE_TIMEOUT':'NATIVE_PROBE_EXECUTION_FAILED'});}
