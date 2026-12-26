import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {createHash} from 'node:crypto';
import {createLifecycleAdmission} from '../client/authLifecycleAdmission.mjs';
import {createConnectedAuthTransport} from '../client/connectedAuthTransport.mjs';
import {createRecoveryRuntime} from '../client/recoveryRuntime.mjs';
const issuer='https://dojiwnpjggufhpimpzmz.supabase.co',key='sb_publishable_fixture',token='fixture.recovery.token';
const address='fixture@example.invalid',otp='12345678',captcha='synthetic-only',pw='Abcdef1!';
const recover='/auth/v1/recover',verify='/auth/v1/verify',update='/auth/v1/user',logout='/auth/v1/logout?scope=local',exchange='/auth/v1/token?grant_type=pkce';
const meta={captcha_token:captcha},bearer='Bearer '+token,publicAuth='Bearer '+key;
const rb={email:address,code_challenge:null,code_challenge_method:null,gotrue_meta_security:meta};
const vb={email:address,token:otp,type:'recovery',options:{captchaToken:captcha},gotrue_meta_security:meta};
const ub={password:pw,code_challenge:null,code_challenge_method:null};
const gate=(mode='recovery')=>createLifecycleAdmission({mode,publishableKey:key});
function entry(path,body,method='POST',authorization=publicAuth){return {path,body,method,authorization};}
test('recovery permits bind exact payload and one use; no general user mutation or signup',()=>{
 const g=gate();
 assert.equal(g.consume(entry(recover,rb)),false);
 for(const body of [{...rb,email:'other@example.invalid'},{...rb,code_challenge:'other'},{...rb,data:{}},{...rb,gotrue_meta_security:{captcha_token:'other'}}]){
  g.arm('recover',{email:address,captcha});assert.equal(g.consume(entry(recover,body)),false);assert.equal(g.consume(entry(recover,rb)),false);
 }
 g.arm('recover',{email:address,captcha});assert.equal(g.consume(entry(recover,rb)),true);assert.equal(g.consume(entry(recover,rb)),false);
 for(const body of [{...vb,type:'email'},{...vb,token:'00000000'},{...vb,options:{captchaToken:captcha,redirectTo:'https://other.invalid'}},{...vb,email:'other@example.invalid'}]){
  g.arm('verify',{email:address,otp,captcha});assert.equal(g.consume(entry(verify,body)),false);
 }
 assert.throws(()=>g.arm('verify',{email:address,otp:otp+'\n',captcha}));
 g.arm('verify',{email:address,otp,captcha});assert.equal(g.consume(entry(verify,vb)),true);
 for(const e of [entry(update,{...ub,email:'other@example.invalid'},'PUT',bearer),entry(update,ub,'PUT','Bearer another.fixture.token'),entry(update,ub,'POST',bearer),entry(update,{...ub,password:'Other1!!'},'PUT',bearer)]){
  g.arm('update',{password:pw,bearer});assert.equal(g.consume(e),false);
 }
 g.arm('update',{password:pw,bearer});assert.equal(g.consume(entry(update,ub,'PUT',bearer)),true);
 g.arm('logout',{bearer});assert.equal(g.consume(entry('/auth/v1/logout?scope=global',null,'POST',bearer)),false);
 g.arm('logout',{bearer});assert.equal(g.consume(entry(logout,null,'POST',bearer)),true);
 g.close();assert.throws(()=>g.arm('recover',{email:address,captcha}));
});
test('PKCE permits bind exact code and actual S256 challenge, no cross-mode admission',()=>{
 const g=gate('oauth'),code='fixture-code',verifier='a'.repeat(43),challenge=createHash('sha256').update(verifier).digest('base64url');
 const v={auth_code:code,code_verifier:verifier};
 for(const body of [{...v,auth_code:'other'},{...v,code_verifier:'b'.repeat(43)},{...v,code_verifier:verifier+'\n'},{...v,provider:'google'}]){
  g.arm('exchange',{code,challenge});assert.equal(g.consume(entry(exchange,body)),false);
 }
 g.arm('exchange',{code,challenge});assert.equal(g.consume(entry(exchange,v)),true);assert.equal(g.consume(entry(exchange,v)),false);
 assert.throws(()=>g.arm('recover',{email:address,captcha}));assert.throws(()=>gate().arm('exchange',{code,challenge}));
});
function fixture(config={}){
 let owned=true,disposed=0,clientOptions,fetcher,abortCount=0;
 const routes=[],diagnostics=[];
 const lookup=(_host,_o,cb)=>cb(null,[{address:'8.8.8.8',family:4}]);
 const request=(u,o,cb)=>{
  const r=new EventEmitter();r.destroy=()=>{abortCount++;};
  r.end=b=>{
   if(config.cookies)assert.equal(Object.keys(o.headers).some(k=>['cookie','set-cookie'].includes(k.toLowerCase())),false);
   const p=u.pathname+u.search;routes.push({path:p,method:o.method,body:b.length?JSON.parse(b.toString()):null,auth:o.headers.authorization});
   o.lookup(u.hostname,{all:false},(err,ip)=>{
    if(err){r.emit('error',err);return;}assert.equal(ip,'8.8.8.8');
    if(config.stall===p)return;
    const status=config.status?.[p]??(p===logout?204:200);
    const content=p===logout&&status===204?Buffer.alloc(0):Buffer.from('{}');
    setImmediate(()=>{const s=new PassThrough();s.statusCode=status;s.rawHeaders=(content.length?['Content-Type','application/json','Content-Length',String(content.length)]:['Content-Length','0']).concat(config.cookies?['Set-Cookie','fixture-a=ignored','SET-COOKIE','fixture-b=ignored']:[]);s.complete=true;cb(s);if(!s.destroyed)s.end(content);});
   });
  };return r;
 };
 const transportFactory=options=>{
  const t=createConnectedAuthTransport({...options,lookup,request});
  return {request:t.request,dispose(){disposed++;t.dispose();}};
 };
 const createClient=(_url,_key,options)=>{
  clientOptions=options;fetcher=options.global.fetch;
  function send(path,body,method='POST',authorization=publicAuth){return fetcher(issuer+path,{method,headers:{apikey:key,authorization,'Content-Type':'application/json;charset=UTF-8','X-Supabase-Api-Version':'2024-01-01','X-Client-Info':'supabase-js/2.120.0; runtime=node; runtime-version='+process.versions.node+(process.versions.electron?'; framework=electron; framework-version='+process.versions.electron:'')},...(body===null?{}:{body:JSON.stringify(body)})}).then(r=>{if(config.cookies)assert.deepEqual(r.headers.getSetCookie(),[]);return r;});}
  return {auth:{
   async resetPasswordForEmail(email,{captchaToken}){const r=await send(recover,{email,code_challenge:null,code_challenge_method:null,gotrue_meta_security:{captcha_token:captchaToken}});return r.ok?{data:{},error:null}:{data:null,error:{code:'user_not_found'}};},
   async verifyOtp({email,token:code,type,options}){const r=await send(verify,{email,token:code,type,options,gotrue_meta_security:{captcha_token:options.captchaToken}});if(config.verifyHang)await new Promise(()=>{});return r.ok?{data:{session:{access_token:token}},error:null}:{data:{session:null},error:{code:'otp_expired'}};},
   async updateUser({password}){const r=await send(update,{password,code_challenge:null,code_challenge_method:null},'PUT',bearer);return r.ok?{data:{user:{id:'fixture'}},error:null}:{data:{user:null},error:{code:'weak_password'}};},
   async signOut({scope}){assert.equal(scope,'local');const r=await send(logout,null,'POST',bearer);return {error:config.swallowLogout?null:r.ok?null:{code:'session_not_found'}};}
  }};
 };
 const f=createRecoveryRuntime({publishableKey:key,createClient,transportFactory,assertCustody:()=>owned,diagnosticSink:(...v)=>diagnostics.push(v),lifetimeMs:config.lifetimeMs??10000});
 return {f,routes,diagnostics,lose(){owned=false;},disposed:()=>disposed,aborts:()=>abortCount,options:()=>clientOptions,extraFetch:()=>fetcher(issuer+'/auth/v1/user',{method:'GET'})};
}
test('isolated recovery flow exercises actual hardened transport against synthetic request implementation',async()=>{
 const x=fixture();try{
  assert.deepEqual(x.options().auth,{flowType:'implicit',persistSession:false,autoRefreshToken:false,detectSessionInUrl:false,debug:false});
  assert.equal((await x.f.setPassword(pw)).phase,'unavailable');
  assert.equal((await x.f.requestReset(address,captcha)).phase,'check_email');
  assert.equal((await x.f.verifyCode(otp+'\n',captcha)).phase,'invalid_input');
  assert.equal((await x.f.verifyCode(otp,captcha)).phase,'recovery_ready');
  assert.equal((await x.f.setPassword('weak')).phase,'invalid_input');
  await assert.rejects(x.extraFetch());
  assert.deepEqual(await x.f.setPassword(pw),{phase:'password_reset_sign_in_required'});
  assert.deepEqual(x.routes,[{path:recover,method:'POST',body:rb,auth:publicAuth},{path:verify,method:'POST',body:vb,auth:publicAuth},{path:update,method:'PUT',body:ub,auth:bearer},{path:logout,method:'POST',body:null,auth:bearer}]);
  assert.equal(x.disposed(),1);assert.equal((await x.f.setPassword(pw)).phase,'unavailable');
 }finally{await x.f.dispose();}
});
test('unknown address response stays generic; rejected OTP may retry, update rejection revokes',async()=>{
 const x=fixture({status:{[recover]:404,[verify]:400}});try{
  assert.equal((await x.f.requestReset(address,captcha)).phase,'check_email');assert.equal((await x.f.verifyCode(otp,captcha)).phase,'verification_denied');assert.equal(x.f.status().phase,'check_email');assert.equal((await x.f.cancel()).phase,'cancelled');assert.deepEqual(x.routes.map(r=>r.path),[recover,verify]);
 }finally{await x.f.dispose();}
 const y=fixture({status:{[update]:400}});try{await y.f.requestReset(address,captcha);await y.f.verifyCode(otp,captcha);assert.equal((await y.f.setPassword(pw)).phase,'reset_unconfirmed');assert.equal(y.routes.at(-1).path,logout);}finally{await y.f.dispose();}
});
test('SDK-swallowed logout failure cannot produce successful password reset; custody loss fences all routes',async()=>{
 const x=fixture({status:{[logout]:404},swallowLogout:true});try{await x.f.requestReset(address,captcha);await x.f.verifyCode(otp,captcha);assert.equal((await x.f.setPassword(pw)).phase,'revocation_unconfirmed');assert.equal(x.disposed(),1);}finally{await x.f.dispose();}
 const y=fixture();try{await y.f.requestReset(address,captcha);await y.f.verifyCode(otp,captcha);y.lose();assert.equal(y.f.status().phase,'revocation_unconfirmed');assert.equal((await y.f.setPassword(pw)).phase,'unavailable');assert.deepEqual(y.routes.map(r=>r.path),[recover,verify]);}finally{await y.f.dispose();}
});
test('idle deadline automatically revokes established recovery session; cancellation aborts pending transport',async()=>{
 const x=fixture({lifetimeMs:250});try{
  await x.f.requestReset(address,captcha);await x.f.verifyCode(otp,captcha);await new Promise(r=>setTimeout(r,350));assert.equal(x.f.status().phase,'expired');assert.deepEqual(x.routes.map(r=>r.path),[recover,verify,logout]);assert.equal(x.disposed(),1);
 }finally{await x.f.dispose();}
 const y=fixture({stall:verify});try{await y.f.requestReset(address,captcha);const p=y.f.verifyCode(otp,captcha);await new Promise(r=>setTimeout(r,20));assert.equal((await y.f.cancel()).phase,'revocation_unconfirmed');assert.equal((await p).phase,'revocation_unconfirmed');assert.ok(y.aborts()>0);assert.deepEqual(y.routes.map(r=>r.path),[recover,verify]);}finally{await y.f.dispose();}
});
test('unsettled SDK cannot hold cancellation hostage or grant a subsequent request',async()=>{
 const x=fixture({verifyHang:true});try{await x.f.requestReset(address,captcha);const p=x.f.verifyCode(otp,captcha);await new Promise(r=>setTimeout(r,30));assert.equal((await x.f.cancel()).phase,'revocation_unconfirmed');assert.equal((await p).phase,'revocation_unconfirmed');assert.equal(x.disposed(),1);assert.deepEqual(x.routes.map(r=>r.path),[recover,verify]);}finally{await x.f.dispose();}
});

import {createAlphaPlayerSessionRuntime} from '../client/alphaPlayerSessionRuntime.mjs';
test('recovery mounted in ordinary account runtime remains isolated and blocks concurrent normal and social sign-in',async()=>{
 for(const failedLogout of [false,true]){
  const x=fixture(failedLogout?{status:{[logout]:404},swallowLogout:true}:{});
  const createClient=()=>({auth:{
   getSession(){assert.fail('no ordinary session');},signInWithPassword(){assert.fail('no normal login');},signUp(){assert.fail('no signup');},verifyOtp(){assert.fail('no ordinary OTP');},signOut(){assert.fail('no ordinary logout');},
   onAuthStateChange(){return {data:{subscription:{unsubscribe(){}}}};}
  }});
  const r=createAlphaPlayerSessionRuntime({origin:'https://api.erafield.net',publishableKey:key,createClient,productionAccounts:true,recoveryFactory:()=>x.f,socialFactory(){assert.fail('recovery must block social context allocation');},fetchImpl(){assert.fail('recovery must never call ordinary API');}});
  try{
   assert.equal((await r.requestRecovery(address,captcha)).phase,'check_email');
   assert.equal((await r.verifyRecoveryCode(otp,captcha)).phase,'recovery_ready');
   assert.equal((await r.sessionClient.verify()).phase,'signed_out');
   assert.equal((await r.signIn(address,pw,captcha)).phase,'recovery_in_progress');
   assert.equal((await r.signInSocial('google')).phase,'recovery_in_progress');
   assert.equal((await r.signOut()).phase,'recovery_in_progress');
   const p=await r.setRecoveredPassword(pw);assert.equal(p.phase,failedLogout?'revocation_unconfirmed':'password_reset_sign_in_required');
   assert.equal(r.recoveryStatus().phase,p.phase);
   assert.equal((await r.sessionClient.verify()).phase,failedLogout?'unavailable':'signed_out');
   if(failedLogout){assert.equal((await r.signIn(address,pw,captcha)).phase,'unavailable');assert.equal((await r.signInSocial('google')).phase,'unavailable');}
  }finally{r.dispose();await x.f.dispose();}
 }
});

test('cookie-bearing admitted recovery responses preserve one-use flow, bounded diagnostics and no cookies',async()=>{
 const x=fixture({cookies:true});try{
  assert.equal((await x.f.requestReset(address,captcha)).phase,'check_email');
  assert.equal((await x.f.verifyCode(otp,captcha)).phase,'recovery_ready');
  assert.equal((await x.f.setPassword(pw)).phase,'password_reset_sign_in_required');
  assert.deepEqual(x.routes.map(r=>r.path),[recover,verify,update,logout]);
  assert.deepEqual(x.diagnostics,['recovery_request','recovery_verify','recovery_update','recovery_logout'].map(op=>['transport',op,'response_accepted']));
 }finally{await x.f.dispose();}
});
test('cookie-bearing recovery denial and unacknowledged revocation remain fenced',async()=>{
 const x=fixture({cookies:true,status:{[verify]:400}});try{
  assert.equal((await x.f.requestReset(address,captcha)).phase,'check_email');
  assert.equal((await x.f.verifyCode(otp,captcha)).phase,'verification_denied');
  assert.equal((await x.f.cancel()).phase,'cancelled');
  assert.deepEqual(x.routes.map(r=>r.path),[recover,verify]);
  assert.deepEqual(x.diagnostics.at(-1),['transport','recovery_verify','response_error_accepted']);
 }finally{await x.f.dispose();}
 const y=fixture({cookies:true,status:{[logout]:404},swallowLogout:true});try{
  await y.f.requestReset(address,captcha);await y.f.verifyCode(otp,captcha);
  assert.equal((await y.f.setPassword(pw)).phase,'revocation_unconfirmed');
  assert.deepEqual(y.diagnostics.at(-1),['transport','recovery_logout','response_error_accepted']);
 }finally{await y.f.dispose();}
});
