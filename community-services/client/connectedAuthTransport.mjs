// Trusted desktop-process Auth transport. Construct only after independent
// connected-entrypoint network/host admission. No ambient fetch, redirects,
// credential discovery, persistence, registration, recovery or arbitrary URLs.
import https from 'node:https';
import dns from 'node:dns';
import {publicIPv4} from './connectedContentTransport.mjs';
import {strictJson} from '../validation/scenarioManifest.mjs';
import {validNewAccountPassword} from './newAccountPasswordPolicy.mjs';
import {mfaSetupMethod} from './mfaSetupAdmission.mjs';
import {mfaChallengeMethod} from './mfaChallengeAdmission.mjs';
import {lifecyclePaths} from './authLifecycleAdmission.mjs';
const host='dojiwnpjggufhpimpzmz.supabase.co',origin='https://'+host;
const passwordPath='/auth/v1/token?grant_type=password',refreshPath='/auth/v1/token?grant_type=refresh_token',logoutPath='/auth/v1/logout?scope=local';
const failure=()=>Error('CONNECTED_AUTH_TRANSPORT_UNAVAILABLE');
const check=v=>{if(!v)throw failure();};
const keyShape=v=>typeof v==='string'&&v.length<=256&&/^sb_publishable_[A-Za-z0-9_-]+$/.test(v)&&!/[^A-Za-z0-9_-]/.test(v);
const tokenShape=v=>typeof v==='string'&&v.length<=8199&&/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v)&&!/[^A-Za-z0-9_. -]/.test(v);
const bounded=(v,max)=>typeof v==='string'&&v.length>0&&Buffer.byteLength(v,'utf8')<=max&&!v.includes('\0');
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const allowedHeaders=new Set(['apikey','authorization','content-type','x-client-info','x-supabase-api-version','accept']);
const mfaMode=mode=>mode==='mfa'||mode==='mfa-setup';
const lifecycleMethod=(mode,p)=>mode==='mfa-setup'?mfaSetupMethod(p):mode==='mfa'?mfaChallengeMethod(p):Object.hasOwn(lifecyclePaths,mode)&&Object.hasOwn(lifecyclePaths[mode],p)?lifecyclePaths[mode][p]:null;
const jsonType=v=>typeof v==='string'&&/^application\/json(?:;\s*charset=utf-8)?$/i.test(v);
// Exact pinned SDK metadata for the current trusted main-process runtime.
const authClientInfo=()=>'supabase-js/2.120.0; runtime=node; runtime-version='+process.versions.node+
 (process.versions.electron?'; framework=electron; framework-version='+process.versions.electron:'');
function route(input,key,productionAccounts,lifecycleMode,authorizeLifecycle){
 check(input instanceof Request&&!input.signal.aborted&&(mfaMode(lifecycleMode)?['GET','POST'].includes(input.method):lifecycleMode!==null?['POST','PUT'].includes(input.method):input.method==='POST')&&input.redirect==='error'&&input.credentials==='omit'&&input.cache==='no-store');
 const u=new URL(input.url),p=u.pathname+u.search;
 check(u.origin===origin&&!u.username&&!u.password&&!u.hash&&input.url===origin+p&&(lifecycleMode!==null?lifecycleMethod(lifecycleMode,p)===input.method:([passwordPath,refreshPath,logoutPath].includes(p)||productionAccounts&&['/auth/v1/signup','/auth/v1/verify'].includes(p))));
 check([...input.headers.keys()].every(k=>allowedHeaders.has(k))&&input.headers.get('apikey')===key);
 const auth=input.headers.get('authorization'),logout=p===logoutPath,bodyless=logout||mfaMode(lifecycleMode)&&input.method==='GET';
 check(logout||mfaMode(lifecycleMode)||lifecycleMode==='recovery'&&p==='/auth/v1/user'?tokenShape(auth):auth==='Bearer '+key);
 check((mfaMode(lifecycleMode)&&input.method==='GET'?!input.headers.has('content-type'):jsonType(input.headers.get('content-type')))&&(!input.headers.has('accept')||input.headers.get('accept')==='application/json'));
 const version=input.headers.get('x-supabase-api-version'),info=input.headers.get('x-client-info');
 check(version==='2024-01-01'&&info===authClientInfo());
 check(bodyless?!input.body:!!input.body);
 return {u,p,logout,bodyless,productionAccounts,lifecycleMode,authorizeLifecycle,method:input.method,auth,headers:{apikey:key,authorization:auth,...(mfaMode(lifecycleMode)&&input.method==='GET'?{}:{'Content-Type':'application/json;charset=UTF-8'}),'X-Supabase-Api-Version':version,'X-Client-Info':info,Accept:'application/json','Accept-Encoding':'identity','Cache-Control':'no-store'}};
}
async function body(input,r,signal){
 if(r.bodyless){if(r.lifecycleMode!==null)check(r.authorizeLifecycle({path:r.p,method:r.method,authorization:r.auth,body:null})===true);return Buffer.alloc(0);}
 const reader=input.body.getReader(),out=Buffer.alloc(16384);let total=0,complete=false;
 const abort=()=>{void reader.cancel().catch(()=>{});};
 signal.addEventListener('abort',abort,{once:true});
 try{
  for(;;){check(!signal.aborted);const v=await reader.read();check(!signal.aborted);if(v.done)break;check(v.value instanceof Uint8Array&&total+v.value.length<=out.length);out.set(v.value,total);total+=v.value.length;}
  check(total>0);
  const bytes=out.subarray(0,total),v=strictJson(bytes,16384,'AUTH_REQUEST_LIMIT');
  const email=v=>bounded(v,320)&&v===v.trim()&&v.includes('@')&&!/[\x00-\x20\x7f]/.test(v);
  const captcha=v=>exact(v,['captcha_token'])&&bounded(v.captcha_token,8192)&&!/[\x00-\x20\x7f]/.test(v.captcha_token);
  const password=validNewAccountPassword;
  if(r.lifecycleMode!==null)check(r.authorizeLifecycle({path:r.p,method:r.method,authorization:r.auth,body:v})===true);
  else if(r.p===passwordPath)check(exact(v,['email','password','gotrue_meta_security'])&&email(v.email)&&bounded(v.password,1024)&&(r.productionAccounts?captcha(v.gotrue_meta_security):exact(v.gotrue_meta_security,[])));
  else if(r.p==='/auth/v1/signup')check(exact(v,['email','password','data','gotrue_meta_security','code_challenge','code_challenge_method'])&&email(v.email)&&password(v.password)&&exact(v.data,[])&&captcha(v.gotrue_meta_security)&&v.code_challenge===null&&v.code_challenge_method===null);
  else if(r.p==='/auth/v1/verify')check(exact(v,['email','token','type','options','gotrue_meta_security'])&&email(v.email)&&typeof v.token==='string'&&/^[0-9]{6,8}$/.test(v.token)&&v.type==='email'&&exact(v.options,['captchaToken'])&&captcha(v.gotrue_meta_security)&&v.options.captchaToken===v.gotrue_meta_security.captcha_token);
  else check(exact(v,['refresh_token'])&&bounded(v.refresh_token,8192)&&!/[^\x21-\x7e]/.test(v.refresh_token));
  complete=true;return bytes;
 }finally{signal.removeEventListener('abort',abort);if(!complete){out.fill(0);void reader.cancel().catch(()=>{});}reader.releaseLock();}
}
function lookupFor(lookup,signal){
 return (hostname,options,cb)=>{
  if(hostname!==host||signal.aborted){cb(failure());return;}
  lookup(hostname,{family:4,all:true,verbatim:true},(error,rows)=>{
   if(error||signal.aborted||!Array.isArray(rows)||!rows.length||rows.length>32||!rows.every(r=>r?.family===4&&publicIPv4(r.address))){cb(failure());return;}
   if(options?.all)cb(null,rows.map(r=>({address:r.address,family:4})));else cb(null,rows[0].address,4);
  });
 };
}
// Supabase embeds an SVG in a successful TOTP enrollment response. No other
// route (including errors, login, challenge or verify) gets the larger budget.
const enrollmentReply=(r,status)=>status===200&&r.lifecycleMode==='mfa-setup'&&r.method==='POST'&&r.p==='/auth/v1/factors';
const responseLimit=(r,status)=>enrollmentReply(r,status)?2*1024*1024:262144;
// Pure projection of response metadata, also exercised independently of network I/O.
export function projectAuthResponseMetadata(res,r,mark){
 mark('response_header_shape');
 const seen=new Set(),h=new Headers();
 // The admitted production JSON-token channel has no cookie jar. Discard
 // response cookies at the wire boundary, without inspecting their values.
 // Lifecycle routes are also cookie-free JSON channels, after the exact
 // single-use request permit is consumed. Other transports stay strict.
 const discardProviderCookies=(r.productionAccounts===true&&r.lifecycleMode===null&&
  [passwordPath,refreshPath,logoutPath,'/auth/v1/signup','/auth/v1/verify'].includes(r.p))||
  (r.productionAccounts===false&&lifecycleMethod(r.lifecycleMode,r.p)===r.method&&typeof r.authorizeLifecycle==='function');
 check(Array.isArray(res.rawHeaders)&&res.rawHeaders.length%2===0);
 for(let i=0;i<res.rawHeaders.length;i+=2){
  mark('response_header_shape');const k=res.rawHeaders[i].toLowerCase();
  if(k==='set-cookie'&&discardProviderCookies)continue;
  if(['content-type','content-length','content-encoding','transfer-encoding','location','set-cookie','x-supabase-api-version'].includes(k)){
   mark('response_duplicate_header');check(!seen.has(k));seen.add(k);mark('response_header_value');h.set(k,res.rawHeaders[i+1]);
  }
 }
 const status=res.statusCode,empty=r.logout&&status===204;
 mark('response_status');
 check(Number.isInteger(status)&&(r.logout?status===204:status===200)||Number.isInteger(status)&&status>=400&&status<=599);
 mark('response_location');check(!h.has('location'));
 mark('response_cookie');check(!h.has('set-cookie'));
 mark('response_encoding');check(!h.has('content-encoding'));
 mark('response_transfer_framing');check((!h.has('transfer-encoding')||h.get('transfer-encoding')==='chunked')&&!(h.has('transfer-encoding')&&h.has('content-length')));
 mark('response_length_header');const n=h.get('content-length');check(n===null||/^(0|[1-9][0-9]{0,6})$/.test(n)&&Number(n)<=responseLimit(r,status));
 mark('response_content_type_or_empty');check(empty?(!h.has('transfer-encoding')&&(n===null||n==='0')):jsonType(h.get('content-type')));
 const headers={'Cache-Control':'no-store',...(!empty?{'Content-Type':h.get('content-type')}:{})};
 mark('response_api_version');if(h.has('x-supabase-api-version')){const v=h.get('x-supabase-api-version');check(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(v));headers['X-Supabase-Api-Version']=v;}
 return {status,empty,n,headers};
}
export function createConnectedAuthTransport({publishableKey,productionAccounts=false,lifecycleMode=null,authorizeLifecycle=null,diagnosticSink=null,request=(...args)=>https.request(...args),lookup=(...args)=>dns.lookup(...args)}={}){
 check((diagnosticSink===null||typeof diagnosticSink==='function')&&keyShape(publishableKey)&&typeof productionAccounts==='boolean'&&typeof request==='function'&&typeof lookup==='function'&&(lifecycleMode===null?authorizeLifecycle===null:!productionAccounts&&(mfaMode(lifecycleMode)||Object.hasOwn(lifecyclePaths,lifecycleMode))&&typeof authorizeLifecycle==='function'));
 let active=false,disposed=false;const lifetime=new AbortController();
 async function send(input){
  // Local trusted-process diagnostics: only fixed labels, never request or response data. The native host owns the optional bounded sink.
  let operation='unclassified',stage='request_admission',reported=false;
  const report=code=>{if((!productionAccounts&&lifecycleMode===null)||reported)return;reported=true;try{diagnosticSink?.('transport',operation,code);}catch{}};
  const mark=code=>{stage=code;};
  let r;try{check(!disposed&&!active&&process.env.NODE_TLS_REJECT_UNAUTHORIZED!=='0');r=route(input,publishableKey,productionAccounts,lifecycleMode,authorizeLifecycle);}catch(e){report(stage);throw e;}
  operation=r.lifecycleMode==='mfa-setup'?'mfa_setup':r.lifecycleMode==='mfa'?r.p==='/auth/v1/user'?'mfa_user':r.p.endsWith('/challenge')?'mfa_challenge':'mfa_verify':r.lifecycleMode==='recovery'?r.p==='/auth/v1/recover'?'recovery_request':r.p==='/auth/v1/verify'?'recovery_verify':r.p==='/auth/v1/user'?'recovery_update':'recovery_logout':
   r.lifecycleMode==='oauth'?r.p===refreshPath?'oauth_refresh':r.p===logoutPath?'oauth_logout':'oauth_exchange':
   r.p===passwordPath?'password':r.p===refreshPath?'refresh':r.p===logoutPath?'logout':r.p==='/auth/v1/signup'?'signup':'verify';active=true;
  const signal=AbortSignal.any([input.signal,lifetime.signal,AbortSignal.timeout(r.p==='/auth/v1/signup'&&r.productionAccounts?29500:9500)]);
  let bytes;
  try{
   mark('request_body');bytes=await body(input,r,signal);check(!signal.aborted);mark('network');
   return await new Promise((resolve,reject)=>{
    let req,res,finished=false;
    const finish=(error,value)=>{
     if(finished)return;finished=true;signal.removeEventListener('abort',abort);
     if(error){report(stage);res?.destroy();req?.destroy();reject(failure());}else{report(value.ok?'response_accepted':'response_error_accepted');resolve(value);}
    };
    const abort=()=>{mark('cancelled_or_deadline');finish(failure());};signal.addEventListener('abort',abort,{once:true});
    if(signal.aborted){abort();return;}
    try{
     req=request(r.u,{method:r.method,agent:false,family:4,autoSelectFamily:false,servername:host,rejectUnauthorized:true,minVersion:'TLSv1.2',maxHeaderSize:16384,lookup:lookupFor(lookup,signal),signal,headers:{...r.headers,'Content-Length':String(bytes.length)}},incoming=>{
      res=incoming;res.on('error',()=>finish(failure()));res.on('aborted',()=>finish(failure()));res.on('close',()=>{if(!finished)finish(failure());});
      if(finished){res.destroy();return;}
      try{
       const p=projectAuthResponseMetadata(res,r,mark),limit=responseLimit(r,p.status),chunks=[];let total=0;mark('response_stream');
       res.on('data',chunk=>{if(finished)return;if(!Buffer.isBuffer(chunk)||p.empty||total+chunk.length>limit){finish(failure());return;}chunks.push(chunk);total+=chunk.length;});
       res.on('end',()=>{try{
        mark('response_body_framing');check(!signal.aborted&&res.complete===true&&(p.empty?total===0:total>0)&&(p.n===null||total===Number(p.n)));
        const b=p.empty?null:Buffer.concat(chunks,total);
        mark('response_json');
        const parsed=b===null?null:strictJson(b,limit,'AUTH_RESPONSE_LIMIT');
        let payload=b;
        if(enrollmentReply(r,p.status)){
         // Discard the provider's markup and URI before handing off to the SDK.
         const key=parsed?.totp?.secret;
         check(parsed?.type==='totp'&&typeof key==='string'&&/^[A-Za-z2-7]{16,128}={0,6}$/.test(key));
         payload=JSON.stringify({id:parsed.id,type:'totp',totp:{secret:key.toUpperCase().replace(/=+$/,'')}});
        }
        mark('response_construction');finish(null,new Response(payload,{status:p.status,headers:p.headers}));
       }catch{finish(failure());}});
      }catch{finish(failure());}
     });
     req.on('error',()=>finish(failure()));
     if(finished||signal.aborted){req.destroy();abort();return;}
     req.end(bytes);
    }catch{finish(failure());}
   });
  }catch(e){report(stage);throw e;}finally{bytes?.fill(0);active=false;}
 }
 return Object.freeze({request:send,dispose(){disposed=true;lifetime.abort();}});
}
