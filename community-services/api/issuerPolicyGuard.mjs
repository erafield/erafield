// Public issuer policy observation. Not proof of a session's upstream provider.
import {strictJson} from '../validation/scenarioManifest.mjs';
const endpoint='https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1/settings';
const known=['email','google','discord'];
const fail=()=>Error('AUTH_ISSUER_POLICY_UNAVAILABLE');
const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
export const validAuthProviders=v=>Array.isArray(v)&&v.length>=1&&v.length<=3&&v[0]==='email'&&new Set(v).size===v.length&&v.every(x=>known.includes(x))&&known.filter(x=>v.includes(x)).every((x,i)=>v[i]===x);
export function matchesIssuerPolicy(settings,providers,socialOnboarding=false){
 if(typeof socialOnboarding!=='boolean'||!validAuthProviders(providers)||socialOnboarding&&providers.join(',')!=='email,google,discord'||!record(settings)||!record(settings.external))return false;
 const e=settings.external;
 if(!['email','google','discord','anonymous_users','phone'].every(k=>Object.hasOwn(e,k))||!Object.values(e).every(v=>typeof v==='boolean'))return false;
 return known.every(k=>e[k]===providers.includes(k))&&Object.entries(e).every(([k,v])=>!v||providers.includes(k))&&
 settings.mailer_autoconfirm===false&&settings.phone_autoconfirm===false&&settings.saml_enabled===false&&settings.passkeys_enabled===false&&typeof settings.disable_signup==='boolean'&&(socialOnboarding?settings.disable_signup===false:providers.length===1||settings.disable_signup===true);
}
export function createIssuerPolicyGuard({providers,publishableKey,fetchImpl,socialOnboarding=false,clock=()=>performance.now()}={}){
 if(typeof socialOnboarding!=='boolean'||!validAuthProviders(providers)||socialOnboarding&&providers.join(',')!=='email,google,discord'||typeof publishableKey!=='string'||publishableKey.length>256||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey)||typeof fetchImpl!=='function'||typeof clock!=='function')throw fail();
 const expected=Object.freeze([...providers]),lifetime=new AbortController();
 let until=-Infinity,pending=null,latched=false,closed=false,last=-Infinity;
 function now(){const t=clock();if(!Number.isFinite(t)||t<last){latched=true;throw fail();}last=t;return t;}
 async function probe(){
  const start=now(),signal=AbortSignal.any([lifetime.signal,AbortSignal.timeout(6000)]);
  try{
   const r=await fetchImpl(new Request(endpoint,{method:'GET',headers:{apikey:publishableKey,Accept:'application/json'},cache:'no-store',credentials:'omit',redirect:'error',signal}));
   if(signal.aborted||!(r instanceof Response)||r.status!==200||r.redirected||r.url&&r.url!==endpoint||r.headers.get('content-type')?.split(';')[0]!=='application/json'||!r.body)throw fail();
   const reader=r.body.getReader(),out=Buffer.alloc(16384);let n=0,complete=false;
   const abort=()=>{void reader.cancel().catch(()=>{});};signal.addEventListener('abort',abort,{once:true});
   try{
    for(;;){if(signal.aborted)throw fail();const x=await reader.read();if(signal.aborted)throw fail();if(x.done)break;if(!(x.value instanceof Uint8Array)||n+x.value.length>out.length)throw fail();out.set(x.value,n);n+=x.value.length;}
    complete=true;
   }finally{signal.removeEventListener('abort',abort);if(!complete)void reader.cancel().catch(()=>{});reader.releaseLock();}
   const settings=strictJson(out.subarray(0,n),16384,'ISSUER_SETTINGS_LIMIT');
   if(!matchesIssuerPolicy(settings,expected,socialOnboarding)){latched=true;throw fail();}
   if(signal.aborted||closed||now()>=start+5000)throw fail();
   // Short bounded observation, not an atomic provider-configuration invariant.
   until=start+5000;
  }catch{until=-Infinity;throw fail();}
 }
 async function check(){
  if(closed||latched)throw fail();
  if(now()<until)return;
  if(!pending){const p=probe();pending=p;void p.then(()=>{if(pending===p)pending=null;},()=>{if(pending===p)pending=null;});}
  await pending;
  if(closed||latched||now()>=until)throw fail();
 }
 return Object.freeze({check,close(){closed=true;until=-Infinity;lifetime.abort();}});
}
