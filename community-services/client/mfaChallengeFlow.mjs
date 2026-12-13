// Trusted password-session TOTP challenge state machine. Provider verification
// is not canonical application authorization; the runtime must independently
// verify the upgraded bearer. No raw tokens, factor IDs, user data or codes
// cross the presentation boundary. No enrollment/removal/recovery fallback.
import {randomUUID} from 'node:crypto';
import {uuid} from '../api/contentWriterContracts.mjs';
import {mfaCode} from './mfaChallengeAdmission.mjs';
const phase=p=>Object.freeze({phase:p}),token=v=>typeof v==='string'&&v.length<=8192&&/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v);
const fail=()=>Error('MFA_CHALLENGE_UNAVAILABLE');
export function createMfaChallengeFlow({auth,admission,clock=()=>Math.floor(Date.now()/1000)}={}){
 if(!['getSession','getUser'].every(k=>typeof auth?.[k]==='function')||!['challenge','verify'].every(k=>typeof auth?.mfa?.[k]==='function')||!['arm','clear','wasAccepted'].every(k=>typeof admission?.[k]==='function')||typeof clock!=='function')throw fail();
 let mode='idle',busy=false,closed=false,access=null,subject=null,handles=new Map(),challenge=null,expectedUpgrade=null;
 function clear(){access=null;subject=null;handles.clear();challenge=null;expectedUpgrade=null;admission.clear();}
 function terminal(p){clear();mode=p;return phase(p);}
 function check(v){if(closed||!v)throw fail();}
 async function session(){const r=await auth.getSession();check(!r?.error&&token(r?.data?.session?.access_token));return r.data.session.access_token;}
 async function permitted(op,parameters,run){
  admission.arm(op,parameters);
  try{const r=await run();check(admission.wasAccepted()===true);return r;}
  finally{admission.clear();}
 }
 async function user(bearer){
  const r=await permitted('user',{authorization:'Bearer '+bearer},()=>auth.getUser(bearer)),u=r?.data?.user;
  check(!r?.error&&uuid(u?.id)&&(u.factors===undefined||Array.isArray(u.factors))&&(u.factors?.length??0)<=100);
  const factors=u.factors??[],seen=new Set(),verified=[];
  for(const f of factors){check(uuid(f?.id)&&!seen.has(f.id)&&['verified','unverified'].includes(f.status)&&typeof f.factor_type==='string'&&f.factor_type.length<=32);seen.add(f.id);if(f.status==='verified')verified.push({id:f.id,type:f.factor_type});}
  return {subject:u.id,verified};
 }
 async function discover(){
  if(closed||mode!=='idle')return phase('unavailable');if(busy)return phase('busy');busy=true;
  try{
   access=await session();const u=await user(access);check(await session()===access);subject=u.subject;
   const totp=u.verified.filter(f=>f.type==='totp');
   if(!totp.length)return terminal(u.verified.length?'unsupported_factor':'not_required');
   const options=totp.map((f,i)=>{const handle=randomUUID();handles.set(handle,f.id);return Object.freeze({handle,ordinal:i+1});});
   mode='factor_required';return Object.freeze({phase:mode,factors:Object.freeze(options)});
  }catch{return terminal('discovery_unavailable');}finally{busy=false;}
 }
 async function start(handle){
  if(closed||mode!=='factor_required')return phase('unavailable');if(busy)return phase('busy');if(!uuid(handle)||!handles.has(handle))return phase('invalid_input');busy=true;
  try{
   check(await session()===access);const factorId=handles.get(handle);handles.clear();
   const r=await permitted('challenge',{authorization:'Bearer '+access,factorId},()=>auth.mfa.challenge({factorId})),v=r?.data,now=clock();
   check(!r?.error&&uuid(v?.id)&&v.type==='totp'&&Number.isSafeInteger(v.expires_at)&&v.expires_at>now&&v.expires_at<=now+600&&await session()===access);
   challenge={factorId,id:v.id,expiresAt:Math.min(v.expires_at,now+300)};mode='challenge_ready';return Object.freeze({phase:mode,expiresEpoch:challenge.expiresAt});
  }catch{return terminal('challenge_unconfirmed');}finally{busy=false;}
 }
 async function verify(code){
  if(closed||mode!=='challenge_ready')return phase('unavailable');if(busy)return phase('busy');if(!mfaCode(code))return phase('invalid_input');
  if(clock()>=challenge.expiresAt)return terminal('challenge_expired');
  busy=true;const c=challenge;challenge=null;mode='verifying';
  try{
   check(await session()===access&&clock()<c.expiresAt);
   const r=await permitted('verify',{authorization:'Bearer '+access,factorId:c.factorId,challengeId:c.id,code},()=>auth.mfa.verify({factorId:c.factorId,challengeId:c.id,code})),v=r?.data;
   // A negative or ambiguous provider operation is never replayed; a new
   // ordinary sign-in is required before another challenge. SDK response is
   // not trusted as identity without independent current user retrieval.
   check(!r?.error&&token(v?.access_token)&&v.access_token!==access&&v.token_type==='bearer'&&v.user?.id===subject&&await session()===v.access_token);
   const u=await user(v.access_token);check(u.subject===subject&&u.verified.some(f=>f.id===c.factorId&&f.type==='totp')&&await session()===v.access_token);
   expectedUpgrade=v.access_token;access=null;subject=null;mode='provider_verified';return phase(mode);
  }catch{return terminal('verification_unconfirmed');}finally{busy=false;}
 }
 return Object.freeze({discover,start,verify,
  acceptsUpgrade(bearer){return !closed&&mode==='provider_verified'&&token(bearer)&&bearer===expectedUpgrade;},
  dispose(){closed=true;clear();mode='closed';}
 });
}
