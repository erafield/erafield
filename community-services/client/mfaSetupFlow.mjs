// Trusted host-only first TOTP enrollment. No removal or recovery bypass.
// Host must exclusively fence ordinary access, clear remembered state and
// provide independent fresh sign-in eligibility and canonical AAL2 checks.
import {randomUUID} from 'node:crypto';
import {createAccountSessionClient} from './accountSessionClient.mjs';
import {createMfaSetupAdmission} from './mfaSetupAdmission.mjs';
import {uuid} from '../api/contentWriterContracts.mjs';
import {mfaCode} from './mfaChallengeAdmission.mjs';
const phase=p=>Object.freeze({phase:p}),token=v=>typeof v==='string'&&v.length<=8192&&/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v);
export function createMfaSetupFlow({auth,admission,assertExclusive,authorizeFreshSignIn,verifyCanonical,presentSetupKey,clock=()=>Math.floor(Date.now()/1000)}={}){
 if(!['getSession','getUser'].every(k=>typeof auth?.[k]==='function')||!['enroll','challenge','verify'].every(k=>typeof auth?.mfa?.[k]==='function')||!['arm','clear','wasAccepted','close'].every(k=>typeof admission?.[k]==='function')||![assertExclusive,authorizeFreshSignIn,verifyCanonical,presentSetupKey,clock].every(f=>typeof f==='function'))throw Error('INVALID_MFA_SETUP');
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
   const eligible=await authorizeFreshSignIn(access,subject);
   check(eligible?.phase==='verified'&&uuid(eligible.accountId)&&eligible.freshSignIn===true&&eligible.mfaSatisfied===false&&await session()===access);
   accountId=eligible.accountId;
   if(u.factors.length)return terminal('existing_factor_requires_review');
   const r=await permitted('enroll',{authorization:'Bearer '+access},()=>auth.mfa.enroll({factorType:'totp',friendlyName:'erafield',issuer:'erafield'})),v=r?.data;
   check(!r?.error&&uuid(v?.id)&&v.type==='totp'&&typeof v.totp?.secret==='string'&&/^[A-Z2-7]{16,128}$/.test(v.totp.secret)&&await session()===access);
   factor=v.id;
   const after=await user(access);check(after.subject===subject&&after.factors.length===1&&after.factors[0].id===factor&&after.factors[0].type==='totp'&&after.factors[0].status==='unverified'&&await session()===access);
   // Only the trusted host may present the key. Never render provider markup.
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

// A setup uses its own in-memory SDK and a single-use admission. The temporary
// session and the upgraded session are never available to normal gameplay.
export function createAuthenticatorSetupSession({origin,provider,publishableKey,createClient,fetchImpl,mfaTransportFactory,assertExclusive,presentSetupKey,oauth=null,expectedAccountId=null}){
 const admission=createMfaSetupAdmission();
 const transport=mfaTransportFactory({publishableKey,lifecycleMode:'mfa-setup',authorizeLifecycle:admission.consume});
 let mode='login',flow=null,auth=null,issued=false,logoutAck=false,cancelled=false,uncertain=false;
 const active=()=>!cancelled&&assertExclusive()===true;
 function check(ok){if(!ok)throw Error('MFA_SETUP_UNAVAILABLE');}
 async function fetch(input,init){
  const req=new Request(input,{...init,credentials:'omit',cache:'no-store',redirect:'error'});
  check(assertExclusive()===true&&!req.headers.has('cookie'));
  if(mode==='logout'&&req.method==='POST'&&req.url===provider+'/auth/v1/logout?scope=local'){
   mode='closing';
   const response=await fetchImpl(req);logoutAck=response.status===204;
   return response;
  }
  check(active());
  if(mode==='login'&&req.method==='POST'&&req.url===provider+'/auth/v1/token?grant_type=password'){
   mode='authenticating';
   const response=await fetchImpl(req);issued=response.status===200;
   return response;
  }
  check(mode==='pairing');
  // The trusted transport checks the exact route, bearer, method and body
  // against the flow's single-use permit. No refresh or recovery access.
  return transport.request(req);
 }
 async function canonical(access){
  check(active());
  const client=createAccountSessionClient({origin,getSession:async()=>({data:{session:{access_token:access}}}),request:fetchImpl});
  try{const state=await client.verifyFresh();check(active());return state;}
  finally{client.invalidate();}
 }
 async function startProvider(selected){
  check(active()&&mode==='login'&&oauth&&uuid(expectedAccountId)&&['discord','google'].includes(selected));
  mode='authorizing';
  uncertain=true;
  const result=await oauth.start(selected);
  uncertain=result?.phase==='revocation_unconfirmed';
  if(result?.phase!=='signed_in_unverified')return phase(['revocation_unconfirmed','cancelled','denied','expired'].includes(result?.phase)?result.phase:'sign_in_denied');
  issued=true;
  check(active());
  auth=oauth.factorClient(transport);
  const {data,error}=await auth.getSession();
  const user=data?.session?.user;
  check(!error&&Array.isArray(user?.identities)&&user.identities.some(i=>i?.provider===selected));
  return pair({...data,user},'oauth');
 }
 async function start(email,password,captchaToken){
  check(active()&&mode==='login');
  const sdk=createClient(provider,publishableKey,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false,debug:false,storageKey:randomUUID()},global:{fetch}});
  auth=sdk.auth;
  const {data,error}=await auth.signInWithPassword({email,password,options:{captchaToken}});
  password=null;captchaToken=null;
  if(error&&!issued){
   if(error.code==='email_not_confirmed')return phase('email_verification_required');
   return phase(['invalid_credentials','captcha_failed','over_request_rate_limit'].includes(error.code)?'sign_in_denied':'unavailable');
  }
  check(!error);
  return pair(data,'password');
 }
 async function pair(data,method){
  const access=data?.session?.access_token,subject=data?.user?.id;
  check(active()&&issued&&token(access)&&uuid(subject));
  if(method==='password'&&data.user.factors?.length)return phase('existing_factor_requires_review');
  const claims=JSON.parse(Buffer.from(access.split('.')[1],'base64url').toString('utf8'));
  const fresh=()=>claims.sub===subject&&claims.iss===provider+'/auth/v1'&&claims.aal==='aal1'&&
   Array.isArray(claims.amr)&&claims.amr.some(a=>a?.method===method&&Number.isSafeInteger(a.timestamp)&&Math.abs(Date.now()/1000-a.timestamp)<120);
  check(fresh());
  mode='pairing';
  let refusal=null;
  flow=createMfaSetupFlow({auth,admission,assertExclusive:active,presentSetupKey,verifyCanonical:canonical,
   async authorizeFreshSignIn(bearer,id){
    check(active()&&access===bearer&&subject===id);
    const v=await canonical(bearer);
    if(method==='oauth'&&(v.phase==='session_invalid'||v.phase==='verified'&&v.account?.accountId!==expectedAccountId))refusal='account_mismatch';
    check(!refusal&&v.phase==='verified'&&fresh());
    if(!v.account.emailVerified)refusal='email_verification_required';
    else if(!v.account.profileComplete)refusal='profile_required';
    check(!refusal);
    return {phase:v.phase,accountId:v.account.accountId,freshSignIn:true,mfaSatisfied:v.account.mfaSatisfied};
   }
  });
  const result=await flow.start();
  return refusal?phase(refusal):result;
 }
 function cancel(){if(cancelled)return;cancelled=true;if(oauth&&!issued)void oauth.cancel();flow?.dispose();admission.close();transport.dispose();}
 async function close(){
  cancel();
  if(oauth){
   try{return issued?(await oauth.signOut()).phase==='signed_out':!uncertain;}
   finally{oauth.dispose();mode='closed';auth=null;flow=null;}
  }
  if(!issued)return true;
  mode='logout';
  try{const result=await auth.signOut({scope:'local'});return !result?.error&&logoutAck;}
  catch{return false;}
  finally{mode='closed';auth=null;flow=null;}
 }
 return Object.freeze({start,startProvider,verify:code=>flow.verify(code),cancel,close});
}
