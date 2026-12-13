// Isolated main-process recovery SDK composition; no ordinary account authority.
// Only a reviewed caller may construct this after native custody/network admission.
import {createLifecycleAdmission} from './authLifecycleAdmission.mjs';
import {createConnectedAuthTransport} from './connectedAuthTransport.mjs';
import {validNewAccountPassword} from './newAccountPasswordPolicy.mjs';
const issuer='https://dojiwnpjggufhpimpzmz.supabase.co';
const phase=p=>Object.freeze({phase:p});
const token=v=>typeof v==='string'&&v.length<=8192&&!/[^A-Za-z0-9_.-]/.test(v)&&/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v);
const emailValid=v=>typeof v==='string'&&Buffer.byteLength(v,'utf8')<=320&&v.includes('@')&&v===v.trim()&&!/[\x00-\x20\x7f]/.test(v);
const captchaValid=v=>typeof v==='string'&&v.length>0&&Buffer.byteLength(v,'utf8')<=8192&&!/[\x00-\x20\x7f]/.test(v);
const fail=()=>Error('RECOVERY_UNAVAILABLE');
export function createRecoveryRuntime({publishableKey,createClient,assertCustody,diagnosticSink=null,transportFactory=createConnectedAuthTransport,clock=()=>performance.now(),lifetimeMs=600000}={}){
 if((diagnosticSink!==null&&typeof diagnosticSink!=='function')||typeof createClient!=='function'||typeof assertCustody!=='function'||assertCustody()!==true||typeof transportFactory!=='function'||typeof clock!=='function'||!Number.isSafeInteger(lifetimeMs)||lifetimeMs<100||lifetimeMs>600000)throw fail();
 const admission=createLifecycleAdmission({mode:'recovery',publishableKey});
 const transport=transportFactory({publishableKey,lifecycleMode:'recovery',authorizeLifecycle:admission.consume,diagnosticSink});
 let auth,mode='idle',busy=false,email=null,access=null,possiblyIssued=false,ack=false,closed=false,ending=false,endingReason='cancelled',timer,deadline=0,last=-Infinity,active=null,activeAbort=null,cleanupPromise=null,wireStatus=null,sdkUnsettled=false;
 function custody(){try{return assertCustody()===true;}catch{return false;}}
 function time(){const n=clock();if(!Number.isFinite(n)||n<last)return false;last=n;return n<deadline;}
 function terminal(p){if(closed)return phase(mode);clearTimeout(timer);email=null;access=null;closed=true;mode=p;activeAbort?.abort();admission.close();transport.dispose();auth=null;return phase(p);}
 function check(){if(closed||!custody())throw fail();}
 // SDK fetch is scoped to an active, single-use permit. The transport retains
 // its original exact TLS/DNS/body/response limits and denies all other paths.
 const sdkFetch=async(input,init)=>{
  check();if(!activeAbort)throw fail();
  const raw=new Request(input,init);
  const r=new Request(raw,{redirect:'error',cache:'no-store',credentials:'omit',signal:AbortSignal.any([raw.signal,activeAbort.signal])});
  const response=await transport.request(r);
  if(closed||!custody()||r.signal.aborted){void response.body?.cancel().catch(()=>{});throw fail();}
  wireStatus=response.status;
  if(r.url===issuer+'/auth/v1/logout?scope=local'&&r.method==='POST'&&response.status===204)ack=true;
  return response;
 };
 try{
  auth=createClient(issuer,publishableKey,{auth:{flowType:'implicit',persistSession:false,autoRefreshToken:false,detectSessionInUrl:false,debug:false},global:{fetch:sdkFetch}})?.auth;
  if(!['resetPasswordForEmail','verifyOtp','updateUser','signOut'].every(k=>typeof auth?.[k]==='function'))throw fail();
 }catch{terminal('unavailable');throw fail();}
 async function call(op,v,fn){
  check();if(sdkUnsettled)throw fail();admission.arm(op,v);const ac=new AbortController();activeAbort=ac;wireStatus=null;
  const t=setTimeout(()=>ac.abort(),10000);
  try{
   // Do not race a pending SDK operation against a second one. A transport
   // deadline aborts its I/O; no new authority is granted on late completion.
   sdkUnsettled=true;const pending=Promise.resolve().then(()=>{if(ac.signal.aborted)throw fail();return fn();});
   void pending.then(()=>{sdkUnsettled=false;},()=>{sdkUnsettled=false;});
   let onAbort;const interrupted=new Promise((_,reject)=>{onAbort=()=>reject(fail());ac.signal.addEventListener('abort',onAbort,{once:true});if(ac.signal.aborted)onAbort();});
   try{const r=await Promise.race([pending,interrupted]);if(ac.signal.aborted||!custody()||closed||wireStatus===null)throw fail();return r;}
   finally{ac.signal.removeEventListener('abort',onAbort);}
  }finally{clearTimeout(t);admission.clear();activeAbort=null;}
 }
 async function cleanup(success){
  if(cleanupPromise)return cleanupPromise;
  clearTimeout(timer);email=null;mode='revoking';
  cleanupPromise=(async()=>{
   if(!possiblyIssued)return terminal(success);
   if(!access||!custody()||sdkUnsettled)return terminal('revocation_unconfirmed');
   try{
    ack=false;const r=await call('logout',{bearer:'Bearer '+access},()=>auth.signOut({scope:'local'}));
    if(r?.error||!r||!ack)return terminal('revocation_unconfirmed');
    return terminal(success);
   }catch{return terminal('revocation_unconfirmed');}
  })();return cleanupPromise;
 }
 function run(fn){
  if(closed||ending)return Promise.resolve(phase('unavailable'));if(!custody())return Promise.resolve(terminal(possiblyIssued?'revocation_unconfirmed':'unavailable'));
  if(busy)return Promise.resolve(phase('busy'));
  busy=true;
  const p=Promise.resolve().then(()=>ending?cleanup(endingReason):fn()).catch(()=>cleanup('unavailable')).finally(()=>{busy=false;if(active===p)active=null;});
  active=p;return p;
 }
 async function end(p){
  if(closed)return phase(mode);
  ending=true;endingReason=p;if(mode!=='revoking')activeAbort?.abort();if(active)await active;
  if(closed)return phase(mode);
  return cleanup(p);
 }
 function requestReset(address,captcha){
  if(mode!=='idle')return Promise.resolve(phase(busy?'busy':'unavailable'));
  if(!emailValid(address)||!captchaValid(captcha))return Promise.resolve(phase('invalid_input'));
  return run(async()=>{
   email=address;const start=clock();if(!Number.isFinite(start)||start<last)return terminal('unavailable');last=start;deadline=start+lifetimeMs;
   timer=setTimeout(()=>{void end('expired');},lifetimeMs);mode='requesting';
   try{await call('recover',{email:address,captcha},()=>auth.resetPasswordForEmail(address,{captchaToken:captcha}));}
   catch{if(ending)return cleanup(endingReason);return terminal('request_unconfirmed');}
   // The SDK result is not delivery evidence; use same presentation for any
   // provider-returned success/error, including an unknown account.
   if(ending||!time())return cleanup('expired');mode='check_email';return phase(mode);
  });
 }
 function verifyCode(otp,captcha){
  if(mode!=='check_email')return Promise.resolve(phase(busy?'busy':'unavailable'));
  if(typeof otp!=='string'||otp.length!==8||!/^[0-9]{8}$/.test(otp)||!captchaValid(captcha))return Promise.resolve(phase('invalid_input'));
  return run(async()=>{
   if(!time())return cleanup('expired');mode='verifying';possiblyIssued=true;
   try{
    const r=await call('verify',{email,otp,captcha},()=>auth.verifyOtp({email,token:otp,type:'recovery',options:{captchaToken:captcha}}));
    if(wireStatus>=400&&wireStatus<500&&r?.error&&r?.data?.session===null&&['otp_expired','otp_disabled','captcha_failed','over_request_rate_limit'].includes(r.error.code)){
     possiblyIssued=false;if(ending||!time())return cleanup('expired');mode='check_email';return phase('verification_denied');
    }
    const a=r?.data?.session?.access_token;
    if(!r?.error&&wireStatus===200&&token(a))access=a;else return cleanup('verification_unconfirmed');
    if(ending||!time())return cleanup('expired');mode='recovery_ready';return phase(mode);
   }catch{return cleanup('verification_unconfirmed');}
  });
 }
 function setPassword(password){
  if(mode!=='recovery_ready')return Promise.resolve(phase(busy?'busy':'unavailable'));
  if(!validNewAccountPassword(password))return Promise.resolve(phase('invalid_input'));
  return run(async()=>{
   if(!time())return cleanup('expired');mode='updating';
   try{const r=await call('update',{password,bearer:'Bearer '+access},()=>auth.updateUser({password}));
    return cleanup(wireStatus===200&&!r?.error&&r?.data?.user?'password_reset_sign_in_required':'reset_unconfirmed');
   }catch{return cleanup('reset_unconfirmed');}
  });
 }
 return Object.freeze({requestReset,verifyCode,setPassword,cancel:()=>end('cancelled'),dispose:()=>end('cancelled'),status:()=>!closed&&!custody()?terminal(possiblyIssued?'revocation_unconfirmed':'unavailable'):phase(mode)});
}
