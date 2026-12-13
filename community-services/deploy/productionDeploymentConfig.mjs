// Public deployment configuration contains no passwords, tokens or TLS keys.
import path from 'node:path';
import {validAuthProviders} from '../api/issuerPolicyGuard.mjs';
import {exact,check,digest} from '../api/contentWriterContracts.mjs';
import {productionRoles} from '../api/productionCommunityRuntime.mjs';
const abs=v=>typeof v==='string'&&v.length<=1024&&path.isAbsolute(v)&&path.normalize(v)===v&&!v.includes('\0');
const cap=(v,max)=>Number.isSafeInteger(v)&&v>0&&v<=max;
export function parseProductionDeployment(v){
 const keys=['schema','origin','mode','publishableKey','storage','admission'];
 const v1=v?.schema==='erafield-production-deployment/1'&&exact(v,keys),v2=v?.schema==='erafield-production-deployment/2'&&exact(v,[...keys,'authProviders'])&&validAuthProviders(v.authProviders);
 check((v1||v2)&&v.origin==='https://api.erafield.net','INVALID_PRODUCTION_CONFIG');
 const authProviders=Object.freeze(v1?['email']:[...v.authProviders]);
 const roles=productionRoles(v.mode);
 check(typeof v.publishableKey==='string'&&v.publishableKey.length<=256&&/^sb_publishable_[A-Za-z0-9_-]+$/.test(v.publishableKey),'INVALID_PRODUCTION_CONFIG');
 if(v.mode==='accounts')check(v.storage===null,'INVALID_PRODUCTION_CONFIG');
 else{
  const s=v.storage;
  check(exact(s,['publicRoot','privateRoot','publicMaxBytes','privateMaxBytes','maxObjects'])&&abs(s.publicRoot)&&abs(s.privateRoot)&&s.publicRoot!==s.privateRoot&&cap(s.publicMaxBytes,10_000_000_000)&&cap(s.privateMaxBytes,10_000_000_000)&&cap(s.maxObjects,10000),'INVALID_PRODUCTION_CONFIG');
 }
 if(v.mode==='community-full')check(exact(v.admission,['module','sha256'])&&abs(v.admission.module)&&v.admission.module.endsWith('.mjs')&&digest(v.admission.sha256),'INVALID_PRODUCTION_CONFIG');
 else check(v.admission===null,'INVALID_PRODUCTION_CONFIG');
 return Object.freeze({mode:v.mode,authProviders,publishableKey:v.publishableKey,storage:v.storage===null?null:Object.freeze({...v.storage}),admission:v.admission===null?null:Object.freeze({...v.admission}),roles:Object.freeze(roles)});
}

