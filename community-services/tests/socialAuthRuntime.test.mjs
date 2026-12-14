import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {createHash,randomUUID} from 'node:crypto';
import http from 'node:http';
import {createDesktopOAuthRuntime} from '../client/desktopOAuthRuntime.mjs';
import {createConnectedAuthTransport} from '../client/connectedAuthTransport.mjs';
import {createAlphaPlayerSessionRuntime} from '../client/alphaPlayerSessionRuntime.mjs';
import {createConnectedAccountRuntime} from '../client/connectedContentRuntime.mjs';
const issuer='https://dojiwnpjggufhpimpzmz.supabase.co',origin='https://api.erafield.net',key='sb_publishable_fixture',token='fixture.social.token',renewed='fixture.renewed.token';
const verifier='a'.repeat(43),challenge=createHash('sha256').update(verifier).digest('base64url'),code='synthetic-code',flowId='a'.repeat(32);
const pkce='/auth/v1/token?grant_type=pkce',refresh='/auth/v1/token?grant_type=refresh_token',logout='/auth/v1/logout?scope=local';
const sid=randomUUID(),accountId=randomUUID();
function local(url){return new Promise((resolve,reject)=>{const r=http.get(url,{agent:false},s=>{let body='';s.setEncoding('utf8');s.on('data',v=>body+=v);s.on('end',()=>resolve({status:s.statusCode,body}));});r.on('error',reject);});}
function fixture(config={}){
 let owned=true,disposed=0,opened=[],calls=[],routes=[],diagnostics=[],sdkOptions,session={access_token:token,refresh_token:'fixture-refresh',user:{id:sid}},didRefresh=false,openedSignal;
 const opening=new Promise(r=>openedSignal=r);
 const lookup=(_h,_o,cb)=>cb(null,[{address:'8.8.8.8',family:4}]);
 const request=(u,o,cb)=>{
  const r=new EventEmitter();r.destroy=()=>{};
  r.end=b=>{
   if(config.cookies)assert.equal(Object.keys(o.headers).some(k=>['cookie','set-cookie'].includes(k.toLowerCase())),false);
   const p=u.pathname+u.search;routes.push({path:p,method:o.method,auth:o.headers.authorization,body:b.length?JSON.parse(b.toString()):null});
   o.lookup(u.hostname,{all:false},(err,ip)=>{
    if(err){r.emit('error',err);return;}assert.equal(ip,'8.8.8.8');
    const status=config.status?.[p]??(p===logout?204:200),content=p===logout&&status===204?Buffer.alloc(0):Buffer.from('{}');
    setImmediate(()=>{const s=new PassThrough();s.statusCode=status;s.rawHeaders=(content.length?['Content-Type','application/json','Content-Length',String(content.length)]:['Content-Length','0']).concat(config.cookies?['Set-Cookie','fixture-a=ignored','SET-COOKIE','fixture-b=ignored']:[]);s.complete=true;cb(s);if(!s.destroyed)s.end(content);});
   });
  };return r;
 };
 const transportFactory=options=>{const t=createConnectedAuthTransport({...options,lookup,request});return {request:t.request,dispose(){disposed++;t.dispose();}};};
 const createClient=(_u,_k,options)=>{
  sdkOptions=options;const fetcher=options.global.fetch;
  function send(path,body,authorization='Bearer '+key){return fetcher(issuer+path,{method:'POST',headers:{apikey:key,authorization,'Content-Type':'application/json;charset=UTF-8','X-Supabase-Api-Version':'2024-01-01','X-Client-Info':'supabase-js/2.120.0; runtime=node; runtime-version='+process.versions.node+(process.versions.electron?'; framework=electron; framework-version='+process.versions.electron:'')},...(body===null?{}:{body:JSON.stringify(body)})}).then(r=>{if(config.cookies)assert.deepEqual(r.headers.getSetCookie(),[]);return r;});}
  return {auth:{
   async signInWithOAuth({provider,options}){calls.push(['start',provider]);assert.equal(options.skipBrowserRedirect,true);const u=new URL(issuer+'/auth/v1/authorize');u.search=new URLSearchParams({provider,redirect_to:options.redirectTo,code_challenge:challenge,code_challenge_method:config.badStart?'plain':'s256'});return {data:{provider,url:u.href,flowId},error:null};},
   async exchangeCodeForSession(v,options){calls.push(['exchange',v,options.flowId]);assert.equal(options.flowId,flowId);const r=await send(pkce,{auth_code:v,code_verifier:config.badVerifier?'b'.repeat(43):verifier});return r.ok?{data:{session},error:null}:{data:{session:null},error:{code:'bad_code'}};},
   async getSession(){calls.push(['read']);if(config.refresh&&!didRefresh){didRefresh=true;const r=await send(refresh,{refresh_token:session.refresh_token});if(!r.ok)return {error:true};session={...session,access_token:renewed,refresh_token:'fixture-renewed'};}return {data:{session},error:null};},
   async signOut({scope}){calls.push(['logout',scope]);assert.equal(scope,'local');const r=await send(logout,null,'Bearer '+session.access_token);return {error:config.swallowLogout?null:r.ok?null:{code:'session_not_found'}};}
  }};
 };
 const openBrowser=async v=>{
  opened.push(v);openedSignal();if(config.waitBrowser)return;
  const u=new URL(v),redirect=u.searchParams.get('redirect_to');
  assert.equal(u.origin,issuer);assert.equal(u.pathname,'/auth/v1/authorize');assert.equal(u.searchParams.get('code_challenge'),challenge);assert.equal(u.searchParams.size,4);assert.equal(u.searchParams.has('skip_http_redirect'),false);
  const target=config.denied?'?error=access_denied&error_description=private':'?code='+code;
  const r=await local(redirect+target);assert.equal(r.status,200);assert.ok(!r.body.includes(code));assert.ok(!r.body.includes('private'));
 };
 const f=createDesktopOAuthRuntime({publishableKey:key,createClient,assertCustody:()=>owned,openBrowser,providers:config.providers??['google','discord'],transportFactory,diagnosticSink:(...v)=>diagnostics.push(v),beforeRefresh:config.beforeRefresh??null,timeoutMs:config.timeoutMs??10000});
 return {f,opened,calls,routes,diagnostics,opening,lose(){owned=false;},disposed:()=>disposed,options:()=>sdkOptions};
}
test('real loopback callback plus restricted PKCE exchange and bound refresh/logout, no refresh token exposed',async()=>{
 for(const provider of ['google','discord']){
  const x=fixture({refresh:true});try{
   assert.deepEqual(x.options().auth,{flowType:'pkce',persistSession:false,autoRefreshToken:false,detectSessionInUrl:false,debug:false});
   assert.equal((await x.f.start('github')).phase,'invalid_input');assert.equal(x.opened.length,0);
   assert.deepEqual(await x.f.start(provider),{phase:'signed_in_unverified'});
   assert.equal(new URL(x.opened[0]).searchParams.get('provider'),provider);
   assert.deepEqual(await x.f.getSession(),{data:{session:{access_token:renewed}}});
   assert.deepEqual(await x.f.signOut(),{phase:'signed_out'});
   assert.deepEqual(x.routes,[{path:pkce,method:'POST',auth:'Bearer '+key,body:{auth_code:code,code_verifier:verifier}},{path:refresh,method:'POST',auth:'Bearer '+key,body:{refresh_token:'fixture-refresh'}},{path:logout,method:'POST',auth:'Bearer '+renewed,body:null}]);
   assert.equal(x.disposed(),1);assert.deepEqual(await x.f.getSession(),{error:true});
  }finally{x.f.dispose();}
 }
});
test('provider subset enforced, invalid SDK authorize URL and verifier mismatch fail before network',async()=>{
 const x=fixture({providers:['google'],badStart:true});try{assert.equal((await x.f.start('discord')).phase,'invalid_input');assert.equal((await x.f.start('google')).phase,'unavailable');assert.equal(x.opened.length,0);assert.equal(x.routes.length,0);}finally{x.f.dispose();}
 const y=fixture({badVerifier:true});try{assert.equal((await y.f.start('discord')).phase,'revocation_unconfirmed');assert.equal(y.routes.length,0);assert.deepEqual(await y.f.getSession(),{error:true});}finally{y.f.dispose();}
});
test('browser denial, cancellation and timeout do not exchange any code',async()=>{
 const x=fixture({denied:true});try{assert.equal((await x.f.start('google')).phase,'denied');assert.equal(x.routes.length,0);}finally{x.f.dispose();}
 const y=fixture({waitBrowser:true});try{const p=y.f.start('google');await y.opening;assert.equal((await y.f.start('discord')).phase,'busy');assert.equal((await y.f.cancel()).phase,'cancelled');assert.equal((await p).phase,'cancelled');assert.equal(y.routes.length,0);}finally{y.f.dispose();}
 const z=fixture({waitBrowser:true,timeoutMs:150});try{assert.equal((await z.f.start('google')).phase,'expired');assert.equal(z.routes.length,0);}finally{z.f.dispose();}
});
test('logout acknowledgement and ongoing custody required',async()=>{
 const x=fixture({status:{[logout]:404},swallowLogout:true});try{await x.f.start('google');assert.equal((await x.f.signOut()).phase,'revocation_unconfirmed');assert.equal(x.disposed(),1);}finally{x.f.dispose();}
 const y=fixture();try{await y.f.start('discord');y.lose();assert.deepEqual(await y.f.getSession(),{error:true});assert.equal(y.routes.length,1);assert.equal(y.disposed(),1);}finally{y.f.dispose();}
});
function ordinaryClient(){return {auth:{
 getSession(){assert.fail('ordinary SDK must not read social session');},signInWithPassword(){assert.fail('ordinary login not part of this fixture');},signUp(){assert.fail('no signup');},verifyOtp(){assert.fail('no ordinary OTP');},signOut(){assert.fail('ordinary logout not part of this fixture');},
 onAuthStateChange(){return {data:{subscription:{unsubscribe(){}}}};}
}};}
test('social session enters existing canonical verifier/profile contract, never trusts callback as account identity',async()=>{
 for(const denied of [false,true]){
  const x=fixture();const seen=[];
  const r=createAlphaPlayerSessionRuntime({origin,publishableKey:key,createClient:ordinaryClient,productionAccounts:true,socialFactory:()=>x.f,fetchImpl:async q=>{
   assert.equal(q.headers.get('authorization'),'Bearer '+token);seen.push(new URL(q.url).pathname);
   if(denied)return new Response(null,{status:401});
   return Response.json(q.url.endsWith('/profile')?{schemaVersion:1,phase:'complete',username:'Fixture_Player'}:{schemaVersion:1,accountId,emailVerified:true,profileComplete:true,mfaSatisfied:false},{headers:{'Cache-Control':'no-store'}});
  }});
  try{
   assert.equal((await r.sessionClient.verify()).phase,'signed_out');
   assert.deepEqual(await r.signInSocial('google'),{phase:'signed_in_unverified'});
   assert.equal(r.sessionClient.getState().account,null);assert.equal(seen.length,0);
   const v=await r.sessionClient.verify();assert.equal(v.phase,denied?'session_invalid':'verified');assert.equal(v.account?.accountId,denied?undefined:accountId);
   if(!denied)assert.deepEqual(await r.profileStatus(),{phase:'complete',username:'Fixture_Player'});
   assert.equal((await r.signInSocial('discord')).phase,'sign_out_required');
   assert.equal((await r.signOut()).phase,'signed_out');assert.equal((await r.sessionClient.verify()).phase,'signed_out');
  }finally{r.dispose();}
 }
});
test('account-only composition explicit opt-in, no new capabilities in legacy mode or unsupported provider',()=>{
 let allocations=0;const createClient=()=>{allocations++;return ordinaryClient();};
 const cfg={publishableKey:key,createClient,assertCustody:()=>true};
 for(const options of [{socialProviders:['google'],openBrowser(){}},{productionAccounts:true,socialProviders:['github'],openBrowser(){}},{productionAccounts:true,socialProviders:['google']},{recoveryEnabled:true}])assert.throws(()=>createConnectedAccountRuntime({...cfg,...options}));
 assert.equal(allocations,0);
 const old=createConnectedAccountRuntime(cfg);try{assert.equal(old.accountRuntime.signInSocial,undefined);assert.equal(old.accountRuntime.requestRecovery,undefined);}finally{old.dispose();}
 const x=createConnectedAccountRuntime({...cfg,productionAccounts:true,socialProviders:['google','discord'],openBrowser(){assert.fail('no browser launch');},recoveryEnabled:true});
 try{assert.equal(typeof x.accountRuntime.signInSocial,'function');assert.equal(typeof x.accountRuntime.requestRecovery,'function');assert.equal(x.accountRuntime.recoveryStatus().phase,'idle');assert.equal(allocations,2);}finally{x.dispose();}
});

test('cookie-bearing exact PKCE exchange, refresh and logout preserve cookie isolation and stage labels',async()=>{
 for(const provider of ['google','discord']){
  const x=fixture({cookies:true,refresh:true});try{
   assert.equal((await x.f.start(provider)).phase,'signed_in_unverified');
   assert.deepEqual(await x.f.getSession(),{data:{session:{access_token:renewed}}});
   assert.equal((await x.f.signOut()).phase,'signed_out');
   assert.deepEqual(x.routes.map(r=>r.path),[pkce,refresh,logout]);
   assert.deepEqual(x.diagnostics,['oauth_exchange','oauth_refresh','oauth_logout'].map(op=>['transport',op,'response_accepted']));
  }finally{x.f.dispose();}
 }
});
test('cookie-bearing social logout error does not acknowledge revocation',async()=>{
 const x=fixture({cookies:true,status:{[logout]:404},swallowLogout:true});try{
  assert.equal((await x.f.start('google')).phase,'signed_in_unverified');
  assert.equal((await x.f.signOut()).phase,'revocation_unconfirmed');
  assert.deepEqual(x.diagnostics.at(-1),['transport','oauth_logout','response_error_accepted']);
 }finally{x.f.dispose();}
});

test('closed managed account composition admits both providers together without opening the legacy or Discord-only capability',()=>{
 const cfg={publishableKey:key,createClient:ordinaryClient,assertCustody:()=>true,productionAccounts:true,accountManagement:true,openBrowser(){assert.fail('no browser launch');}};
 assert.throws(()=>createConnectedAccountRuntime({...cfg,socialProviders:['discord']}));
 const x=createConnectedAccountRuntime({...cfg,socialProviders:['google','discord']});try{assert.equal(typeof x.accountRuntime.signInSocial,'function');assert.equal(typeof x.accountRuntime.accountStatus,'function');}finally{x.dispose();}
});
test('both pinned SDK PKCE exchanges pass through the existing canonical managed-account verifier or revoke',async()=>{
 for(const provider of ['google','discord'])for(const denied of [false,true]){
  const x=fixture();let seen=0;const r=createAlphaPlayerSessionRuntime({origin,publishableKey:key,createClient:ordinaryClient,productionAccounts:true,accountManagement:true,socialFactory:()=>x.f,fetchImpl:async q=>{
   assert.equal(q.headers.get('authorization'),'Bearer '+token);seen++;return Response.json(denied?{error:{code:'SESSION_INVALID'}}:{schemaVersion:1,accountId,emailVerified:true,profileComplete:true,mfaSatisfied:false},{status:denied?401:200,headers:{'Cache-Control':'no-store'}});
  }});
  try{const result=await r.signInSocial(provider);assert.equal(result.phase,denied?'social_account_not_linked':'signed_in_unverified');assert.equal(seen,denied?2:1);if(!denied){assert.equal((await r.sessionClient.verify()).account.accountId,accountId);assert.equal((await r.signOut()).phase,'signed_out');}else assert.ok(x.routes.some(v=>v.path===logout));}finally{r.dispose();}
 }
});

test('both real SDK PKCE fixtures permit only explicit profile_required before canonical bootstrap, then same-account verification',async()=>{
 for(const provider of ['google','discord']){
  const x=fixture();let created=false,posts=0;const r=createAlphaPlayerSessionRuntime({origin,publishableKey:key,createClient:ordinaryClient,productionAccounts:true,accountManagement:true,socialFactory:()=>x.f,fetchImpl:async q=>{
   assert.equal(q.headers.get('authorization'),'Bearer '+token);
   if(q.url.endsWith('/session'))return Response.json(created?{schemaVersion:1,accountId,emailVerified:true,profileComplete:true,mfaSatisfied:false}:{error:{code:'SESSION_INVALID'}},{status:created?200:401,headers:{'Cache-Control':'no-store'}});
   assert.ok(q.url.endsWith('/profile'));if(q.method==='POST'){assert.deepEqual(await q.json(),{username:'Fixture_Player'});created=true;posts++;}
   return Response.json(created?{schemaVersion:1,phase:'complete',username:'Fixture_Player'}:{schemaVersion:1,phase:'profile_required'},{headers:{'Cache-Control':'no-store'}});
  }});
  try{assert.equal((await r.signInSocial(provider)).phase,'signed_in_unverified');assert.equal(posts,0);assert.equal(r.sessionClient.getState().account,null);assert.equal((await r.sessionClient.verify()).phase,'session_invalid');assert.equal((await r.profileStatus()).phase,'profile_required');assert.equal((await r.completeProfile('Fixture_Player')).phase,'complete');assert.equal(posts,1);assert.equal((await r.sessionClient.verify()).account.accountId,accountId);assert.equal((await r.signOut()).phase,'signed_out');}finally{r.dispose();}
 }
});

test('actual locked SDK 2.120.0 reaches explicit browser adapter for both providers without network',async()=>{
 const {createClient}=await import('@supabase/supabase-js');
 for(const provider of ['google','discord']){
  let opened=0,network=0;
  const r=createDesktopOAuthRuntime({publishableKey:key,createClient,assertCustody:()=>true,providers:['google','discord'],timeoutMs:10000,
   transportFactory:()=>({request(){network++;throw Error('unexpected network')},dispose(){}}),
   async openBrowser(value){opened++;const u=new URL(value);assert.equal(u.origin,issuer);assert.equal(u.pathname,'/auth/v1/authorize');assert.deepEqual([...u.searchParams.keys()].sort(),['code_challenge','code_challenge_method','provider','redirect_to']);assert.equal(u.searchParams.get('provider'),provider);assert.equal(u.searchParams.get('code_challenge_method'),'s256');assert.match(u.searchParams.get('code_challenge'),/^[A-Za-z0-9_-]{43}$/);const cb=u.searchParams.get('redirect_to');assert.match(cb,/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}\/erafield\/oauth\/[A-Za-z0-9_-]{32}$/);assert.equal((await local(cb+'?error=access_denied')).status,200);}
  });
  try{assert.deepEqual(await r.start(provider),{phase:'denied'});assert.equal(opened,1);assert.equal(network,0);}finally{r.dispose();}
 }
});

test('chosen social paths use actual loopback and restricted synthetic wire; one canonical check, rotation consumes once',async()=>{
 for(const provider of ['google','discord']){
  let stored=null,clears=0,replaces=0,sessionReads=0,profileReads=0,adapter;
  const config={};
  const runtime=createAlphaPlayerSessionRuntime({origin,publishableKey:key,productionAccounts:true,accountManagement:true,createClient:()=>{const v=ordinaryClient();v.auth.refreshSession=()=>assert.fail('ordinary refresh must not be used');return v;},
   sessionVault:{take(){const r=stored;stored=null;return r;},clear(){clears++;stored=null;return true;},replace(v){replaces++;stored=v;return true;}},
   socialFactory:({beforeRefresh})=>{config.beforeRefresh=async()=>{const ok=await beforeRefresh();if(ok)assert.equal(stored,null);return ok;};adapter=fixture(config);return adapter.f;},
   fetchImpl:async q=>{const p=new URL(q.url).pathname;if(p==='/v1/me/session')sessionReads++;else if(p==='/v1/me/profile')profileReads++;else assert.fail('unexpected route');
    return Response.json(p.endsWith('/profile')?{schemaVersion:1,phase:'complete',username:'Fixture_Player'}:{schemaVersion:1,accountId,emailVerified:true,profileComplete:true,mfaSatisfied:false},{headers:{'Cache-Control':'no-store'}});}
  });
  try{await runtime.initializePersistence({rememberOnFutureSignIn:false});assert.equal((await runtime.signInSocialChosen(provider,true)).phase,'signed_in_unverified');assert.equal(sessionReads,1);assert.equal(profileReads,1);assert.equal(replaces,1);assert(stored);assert.deepEqual(adapter.routes.map(r=>r.path),[pkce]);
   const before=clears;config.refresh=true;await runtime.reconcilePresentation('user_check');assert.equal(clears,before+1);assert.equal(replaces,2);assert.equal(sessionReads,2);assert.equal(profileReads,1);assert.deepEqual(adapter.routes.map(r=>r.path),[pkce,refresh]);assert.equal(runtime.getLifecycleSnapshot().account.accountId,accountId);assert.equal(runtime.getLifecycleSnapshot().persistence,'remembered');
   assert.equal((await runtime.signOut()).phase,'signed_out');assert.equal(stored,null);assert.deepEqual(adapter.routes.map(r=>r.path),[pkce,refresh,logout]);
  }finally{await runtime.dispose();}
 }
});
test('chosen social cancellation at canonical link uses existing real loopback adapter revocation once',async()=>{
 for(const provider of ['google','discord']){
  let stored=null,adapter,release,entered;const hold=new Promise(r=>release=r),waiting=new Promise(r=>entered=r);
  const runtime=createAlphaPlayerSessionRuntime({origin,publishableKey:key,productionAccounts:true,accountManagement:true,createClient:()=>{const v=ordinaryClient();v.auth.refreshSession=()=>assert.fail('ordinary refresh');return v;},
   sessionVault:{take(){return null;},clear(){stored=null;return true;},replace(v){stored=v;return true;}},
   socialFactory:({beforeRefresh})=>{adapter=fixture({beforeRefresh});return adapter.f;},
   fetchImpl:async q=>{assert.equal(new URL(q.url).pathname,'/v1/me/session');entered();await hold;return Response.json({schemaVersion:1,accountId,emailVerified:true,profileComplete:true,mfaSatisfied:false},{headers:{'Cache-Control':'no-store'}});}
  });
  let p;try{await runtime.initializePersistence({rememberOnFutureSignIn:true});p=runtime.signInSocialChosen(provider,true);await waiting;assert.equal((await runtime.cancelSocial()).phase,'revocation_unconfirmed');release();assert.equal((await p).phase,'cancelled');assert.equal(runtime.getLifecycleSnapshot().phase,'signed_out');assert.equal(stored,null);assert.deepEqual(adapter.routes.map(r=>r.path),[pkce,logout]);}
  finally{release();if(p)await p;await runtime.dispose();}
 }
});
test('native-only chosen methods exist only on lifecycle-capable account composition',()=>{
 const createClient=()=>{const v=ordinaryClient();v.auth.refreshSession=()=>assert.fail('no refresh');return v;};
 const cfg={publishableKey:key,createClient,assertCustody:()=>true};
 const legacy=createConnectedAccountRuntime(cfg);try{assert.equal(legacy.accountRuntime.signInChosen,undefined);assert.equal(legacy.accountRuntime.finishChosenSignIn,undefined);}finally{legacy.dispose();}
 const managed=createConnectedAccountRuntime({...cfg,productionAccounts:true,accountManagement:true,sessionVault:{take(){return null;},clear(){return true;},replace(){return true;}}});
 try{assert.equal(typeof managed.accountRuntime.signInChosen,'function');assert.equal(typeof managed.accountRuntime.finishChosenSignIn,'function');assert.equal(managed.accountRuntime.signInSocialChosen,undefined);}finally{managed.dispose();}
});
