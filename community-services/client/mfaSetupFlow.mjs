// Trusted host-only first TOTP enrollment. No removal or recovery bypass.
// Host must exclusively fence ordinary access, clear remembered state and
// provide independent fresh-password eligibility and canonical AAL2 checks.
import {uuid} from '../api/contentWriterContracts.mjs';
import {mfaCode} from './mfaChallengeAdmission.mjs';
const phase=p=>Object.freeze({phase:p}),token=v=>typeof v==='string'&&v.length<=8192&&/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v);
export function createMfaSetupFlow({auth,admission,assertExclusive,authorizeFreshPassword,verifyCanonical,presentSetupKey,clock=()=>Math.floor(Date.now()/1000)}={}){
 if(!['getSession','getUser'].every(k=>typeof auth?.[k]==='function')||!['enroll','challenge','verify'].every(k=>typeof auth?.mfa?.[k]==='function')||!['arm','clear','wasAccepted','close'].every(k=>typeof admission?.[k]==='function')||![assertExclusive,authorizeFreshPassword,verifyCanonical,presentSetupKey,clock].every(f=>typeof f==='function'))throw Error('INVALID_MFA_SETUP');
 let mode='idle',busy=false,closed=false,access=null,subject=null,accountId=null,factor=null,challenge=null;
 function check(v){if(closed||assertExclusive()!==true||!v)throw Error('MFA_SETUP_UNAVAILABLE');}
 function terminal(p){access=null;subject=null;accountId=null;factor=null;challenge=null;admission.clear();mode=p;return phase(p);}
 async function session(){const r=await auth.getSession();check(!r?.error&&token(r?.data?.session?.access_token));return r.data.session.access_token;}
 async function permitted(op,params,run){check(true);admission.arm(op,params);try{const r=await run();check(admission.wasAccepted()===true);return r;}finally{admission.clear();}}
 async function user(bearer){
  const r=await permitted('user',{authorization:'Bearer '+bearer},()=>auth.getUser(bearer)),u=r?.data?.user;
  check(!r?.error&&uuid(u?.id)&&(u.factors===undefined||Array.isArray(u.factors))&&(u.factors?.length??0)<=100);
  const seen=new Set(),factors=[];
  for(const f of u.factors??[]){check(uuid(f?.id)&&!seen.has(f.id)&&['verified','unverified'].includes(f.status)&&typeof f.factor_type==='string');seen.add(f.id);factors.push({id:f.id,type:f.factor_type,status:f.status});}
  return {subject:u.id,factors};
 }
 async function start(){
  if(closed||mode!=='idle')return phase('unavailable');if(busy)return phase('busy');busy=true;
  try{
   access=await session();const u=await user(access);subject=u.subject;
   const eligible=await authorizeFreshPassword(access,subject);
   check(eligible?.phase==='verified'&&uuid(eligible.accountId)&&eligible.freshPassword===true&&eligible.mfaSatisfied===false&&await session()===access);
   accountId=eligible.accountId;
   if(u.factors.length)return terminal('existing_factor_requires_review');
   const r=await permitted('enroll',{authorization:'Bearer '+access},()=>auth.mfa.enroll({factorType:'totp',friendlyName:'erafield',issuer:'erafield'})),v=r?.data;
   check(!r?.error&&uuid(v?.id)&&v.type==='totp'&&typeof v.totp?.secret==='string'&&/^[A-Z2-7]{16,128}$/.test(v.totp.secret)&&await session()===access);
   factor=v.id;
   const after=await user(access);check(after.subject===subject&&after.factors.length===1&&after.factors[0].id===factor&&after.factors[0].type==='totp'&&after.factors[0].status==='unverified'&&await session()===access);
   // Manual key only; never render provider SVG/URI or return the key in IPC.
   check(presentSetupKey(v.totp.secret)===true);
   const c=await permitted('challenge',{authorization:'Bearer '+access,factorId:factor},()=>auth.mfa.challenge({factorId:factor})),d=c?.data,now=clock();
   check(!c?.error&&uuid(d?.id)&&d.type==='totp'&&Number.isSafeInteger(d.expires_at)&&d.expires_at>now&&d.expires_at<=now+600&&await session()===access);
   challenge={id:d.id,expiresAt:Math.min(d.expires_at,now+300)};mode='challenge_ready';return Object.freeze({phase:mode,expiresEpoch:challenge.expiresAt});
  }catch{return terminal('setup_unconfirmed');}finally{busy=false;}
 }
 async function verify(code){
  if(closed||mode!=='challenge_ready')return phase('unavailable');if(busy)return phase('busy');if(!mfaCode(code))return phase('invalid_input');if(clock()>=challenge.expiresAt)return terminal('challenge_expired');
  busy=true;const c=challenge;challenge=null;mode='verifying';
  try{
   check(await session()===access&&clock()<c.expiresAt);
   const r=await permitted('verify',{authorization:'Bearer '+access,factorId:factor,challengeId:c.id,code},()=>auth.mfa.verify({factorId:factor,challengeId:c.id,code})),v=r?.data;
   check(!r?.error&&token(v?.access_token)&&v.access_token!==access&&v.token_type==='bearer'&&v.user?.id===subject&&await session()===v.access_token);
   const u=await user(v.access_token);check(u.subject===subject&&u.factors.length===1&&u.factors[0].id===factor&&u.factors[0].type==='totp'&&u.factors[0].status==='verified');
   const verified=await verifyCanonical(v.access_token);check(verified?.phase==='verified'&&verified.account?.accountId===accountId&&verified.account?.emailVerified===true&&verified.account?.profileComplete===true&&verified.account?.mfaSatisfied===true&&await session()===v.access_token);
   return terminal('verified');
  }catch{return terminal('verification_unconfirmed');}finally{busy=false;}
 }
 return Object.freeze({start,verify,dispose(){closed=true;terminal('closed');admission.close();}});
}
