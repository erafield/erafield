// Trusted desktop-process OAuth session. Never mount in renderer or expose SDK context.
import {createDesktopOAuthCallback,validateDesktopOAuthStart} from './desktopOAuthCallback.mjs';
import {createLifecycleAdmission} from './authLifecycleAdmission.mjs';
import {createConnectedAuthTransport} from './connectedAuthTransport.mjs';
const issuer='https://dojiwnpjggufhpimpzmz.supabase.co';
const phase=p=>Object.freeze({phase:p});
const absent=()=>({data:{session:null}}),unavailable=()=>({error:true});
const fail=()=>Error('SOCIAL_AUTH_UNAVAILABLE');
const token=v=>typeof v==='string'&&v.length<=8192&&!/[^A-Za-z0-9_.-]/.test(v)&&/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v);
const refreshShape=v=>typeof v==='string'&&v.length>=1&&v.length<=8192&&!/[^\x21-\x7e]/.test(v);
export const validSocialProviders=v=>Array.isArray(v)&&v.length>=1&&v.length<=2&&new Set(v).size===v.length&&v.every(x=>x==='google'||x==='discord');
export function createDesktopOAuthRuntime({publishableKey,createClient,assertCustody,openBrowser,providers,diagnosticSink=null,beforeRefresh=null,transportFactory=createConnectedAuthTransport,callbackFactory=createDesktopOAuthCallback,timeoutMs=300000}={}){
 if((beforeRefresh!==null&&typeof beforeRefresh!=='function')||(diagnosticSink!==null&&typeof diagnosticSink!=='function')||typeof createClient!=='function'||typeof assertCustody!=='function'||assertCustody()!==true||typeof openBrowser!=='function'||!validSocialProviders(providers)||typeof transportFactory!=='function'||typeof callbackFactory!=='function'||!Number.isSafeInteger(timeoutMs)||timeoutMs<100||timeoutMs>300000)throw fail();
 const permitted=new Set(providers),admission=createLifecycleAdmission({mode:'oauth',publishableKey});
 const transport=transportFactory({publishableKey,lifecycleMode:'oauth',authorizeLifecycle:admission.consume,diagnosticSink});
 let mode='idle',closed=false,busy=false,auth,callback,attempt,operation,wireStatus=null,unsettled=false,access=null,refresh=null,expiresAt=null,possiblyIssued=false,active=null;
 const custody=()=>{try{return assertCustody()===true;}catch{return false;}};
 function check(){if(closed||!custody())throw fail();}
 function terminal(p){if(closed)return phase(mode);closed=true;mode=p;attempt?.abort();operation?.abort();callback?.cancel();admission.close();transport.dispose();auth=null;access=null;refresh=null;return phase(p);}
 // Route only one SDK factor call at a time through the caller's single-use
 // MFA admission. PKCE, refresh and logout keep their own transport.
 let factorTransport=null;
 async function sdkFetch(input,init){
  if(factorTransport){
   check();
   const request=new Request(input,{...init,credentials:'omit',cache:'no-store',redirect:'error'});
   const reply=await factorTransport.request(request);
   check();wireStatus=reply.status;return reply;
  }
  check();if(!operation)throw fail();
  const raw=new Request(input,init),r=new Request(raw,{redirect:'error',cache:'no-store',credentials:'omit',signal:AbortSignal.any([raw.signal,operation.signal])});
  if(new URL(r.url).pathname+new URL(r.url).search==='/auth/v1/token?grant_type=refresh_token'&&beforeRefresh&&await beforeRefresh()!==true)throw fail();
  check();if(r.signal.aborted)throw fail();
  const response=await transport.request(r);
  if(closed||!custody()||r.signal.aborted){void response.body?.cancel().catch(()=>{});throw fail();}
  wireStatus=response.status;return response;
 }
 try{
  auth=createClient(issuer,publishableKey,{auth:{flowType:'pkce',persistSession:false,autoRefreshToken:false,detectSessionInUrl:false,debug:false},global:{fetch:sdkFetch}})?.auth;
  if(!['signInWithOAuth','exchangeCodeForSession','getSession','signOut'].every(k=>typeof auth?.[k]==='function'))throw fail();
 }catch{terminal('unavailable');throw fail();}
 async function bounded(fn,signal){
  let onAbort;const interrupted=new Promise((_,reject)=>{onAbort=()=>reject(fail());signal.addEventListener('abort',onAbort,{once:true});if(signal.aborted)onAbort();});
  const pending=Promise.resolve().then(()=>{if(signal.aborted)throw fail();return fn();});
  try{return await Promise.race([pending,interrupted]);}finally{signal.removeEventListener('abort',onAbort);}
 }
 async function call(op,v,fn,outer=null){
  check();if(unsettled)throw fail();admission.arm(op,v);const ac=new AbortController();operation=ac;wireStatus=null;
  const signal=outer?AbortSignal.any([outer,ac.signal]):ac.signal;
  const stop=()=>ac.abort();outer?.addEventListener('abort',stop,{once:true});if(outer?.aborted)stop();
  const timer=setTimeout(()=>ac.abort(),10000);
  try{
   unsettled=true;
   const pending=Promise.resolve().then(()=>{if(signal.aborted)throw fail();return fn();});
   void pending.then(()=>{unsettled=false;},()=>{unsettled=false;});
   const r=await bounded(()=>pending,signal);check();if(signal.aborted)throw fail();return r;
  }finally{clearTimeout(timer);outer?.removeEventListener('abort',stop);admission.clear();operation=null;}
 }
 function adopt(r,allowCached=false){
  const s=r?.data?.session;
  if(r?.error||!token(s?.access_token)||!refreshShape(s?.refresh_token))throw fail();
  if(wireStatus!==200&&!(allowCached&&wireStatus===null&&s.access_token===access&&s.refresh_token===refresh))throw fail();
  access=s.access_token;refresh=s.refresh_token;expiresAt=Number.isSafeInteger(s.expires_at)&&s.expires_at>0?s.expires_at:null;
 }
 async function start(selected){
  if(closed||mode!=='idle')return phase(busy?'busy':'unavailable');
  if(!permitted.has(selected))return phase('invalid_input');if(!custody())return terminal('unavailable');
  busy=true;mode='waiting_browser';attempt=new AbortController();let expired=false;const timer=setTimeout(()=>{expired=true;attempt.abort();},timeoutMs);
  const p=(async()=>{
   try{
    // If a callback factory settles after cancellation, immediately close it.
    const allocated=Promise.resolve().then(()=>callbackFactory({signal:attempt.signal,timeoutMs}));
    void allocated.then(x=>{if(attempt.signal.aborted||closed)x?.cancel?.();},()=>{});
    callback=await bounded(()=>allocated,attempt.signal);check();
    const raw=await bounded(()=>auth.signInWithOAuth({provider:selected,options:{redirectTo:callback.redirectTo,skipBrowserRedirect:true}}),attempt.signal);check();
    const start=validateDesktopOAuthStart(raw,selected,callback.redirectTo);
    const challenge=new URL(start.url).searchParams.get('code_challenge');
    await bounded(()=>openBrowser(start.url),attempt.signal);check();
    const result=await bounded(()=>callback.result,attempt.signal);check();
    if(result?.phase!=='code')return terminal(['denied','cancelled','expired'].includes(result?.phase)?result.phase:'unavailable');
    mode='exchanging';possiblyIssued=true;
    const r=await call('exchange',{code:result.code,challenge},()=>auth.exchangeCodeForSession(result.code,{flowId:start.flowId}),attempt.signal);
    adopt(r);mode='ready';return phase('signed_in_unverified');
   }catch{return terminal(possiblyIssued?'revocation_unconfirmed':expired?'expired':attempt.signal.aborted?'cancelled':'unavailable');}
   finally{clearTimeout(timer);callback?.cancel();callback=null;busy=false;active=null;}
  })();
  active=p;return p;
 }
 // Private adapter for the trusted account runtime. Never cross IPC with it.
 function factorClient(channel){
  check();
  async function run(fn,upgrade=false){
   check();
   if(mode!=='ready'||busy||operation||unsettled||factorTransport)throw fail();
   busy=true;wireStatus=null;factorTransport=channel;
   try{
    const reply=await fn();check();
    if(upgrade&&!reply?.error){
     const current=await auth.getSession();check();
     if(!reply?.data?.access_token||current?.data?.session?.access_token!==reply.data.access_token)throw fail();
     adopt(current);
    }
    return reply;
   }finally{factorTransport=null;busy=false;}
  }
  return Object.freeze({
   getSession:()=>run(async()=>{
    const r=await auth.getSession();
    if(r?.error||r.data?.session?.access_token!==access)throw fail();
    return {data:{session:{access_token:access,user:r.data.session.user}}};
   }),
   getUser:bearer=>run(()=>{if(bearer!==access)throw fail();return auth.getUser(bearer);}),
   mfa:Object.freeze({enroll:v=>run(()=>auth.mfa.enroll(v)),challenge:v=>run(()=>auth.mfa.challenge(v)),verify:v=>run(()=>auth.mfa.verify(v),true)})
  });
 }
 async function readCurrent(){const r=await call('refresh',{refreshToken:refresh},()=>auth.getSession());adopt(r,true);return {data:{session:{access_token:access}}};}
 async function readSession(includeRefresh=false){
  if(closed||mode!=='ready'||busy)return unavailable();
  if(!custody()){terminal('revocation_unconfirmed');return unavailable();}
  busy=true;
  const p=(async()=>{try{const r=await readCurrent();return includeRefresh===true?{data:{session:{access_token:access,refresh_token:refresh,...(expiresAt===null?{}:{expires_at:expiresAt})}}}:r;}
   catch{terminal('revocation_unconfirmed');return unavailable();}finally{busy=false;active=null;}})();
  active=p;return p;
 }
 async function signOut(){
  if(closed)return phase(mode==='signed_out'?'signed_out':'revocation_unconfirmed');
  if(busy)return phase('busy');if(mode!=='ready')return phase('unavailable');
  // Refresh if the SDK requires it, before admitting the exact current bearer.
  busy=true;mode='revoking';
  const p=(async()=>{try{await readCurrent();const r=await call('logout',{bearer:'Bearer '+access},()=>auth.signOut({scope:'local'}));
    return terminal(r&&!r.error&&wireStatus===204?'signed_out':'revocation_unconfirmed');
   }catch{return terminal('revocation_unconfirmed');}finally{busy=false;active=null;}})();
  active=p;return p;
 }
 async function cancel(){if(closed)return phase(mode);if(mode!=='waiting_browser'&&mode!=='exchanging')return phase('unavailable');attempt?.abort();callback?.cancel();return active?await active:terminal(possiblyIssued?'revocation_unconfirmed':'cancelled');}
 return Object.freeze({start,factorClient,getSession:readSession,signOut,cancel,dispose(){terminal(possiblyIssued?'revocation_unconfirmed':'unavailable');}});
}
