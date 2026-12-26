import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {randomUUID} from 'node:crypto';
import {createConnectedAuthTransport} from '../client/connectedAuthTransport.mjs';
import {createConnectedContentRuntime} from '../client/connectedContentRuntime.mjs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const provider='https://dojiwnpjggufhpimpzmz.supabase.co',origin='https://api.erafield.net',key='sb_publishable_fixture',token='qa.fixture.token',id=randomUUID(),subject=randomUUID();
const password='/auth/v1/token?grant_type=password',refresh='/auth/v1/token?grant_type=refresh_token',logout='/auth/v1/logout?scope=local';
const opts={method:'POST',credentials:'omit',cache:'no-store',redirect:'error'};
const credentials={email:'fixture@example.invalid',password:'fixture-only',gotrue_meta_security:{}};
function req(path,body=credentials,extra={}){
 return new Request(provider+path,{...opts,headers:{apikey:key,authorization:'Bearer '+(path===logout?token:key),'Content-Type':'application/json;charset=UTF-8','X-Supabase-Api-Version':'2024-01-01','X-Client-Info':'supabase-js/2.120.0; runtime=node; runtime-version='+process.versions.node+(process.versions.electron?'; framework=electron; framework-version='+process.versions.electron:'')},...(path===logout?{}:{body:JSON.stringify(body)}),...extra});
}
const user={id:subject,aud:'authenticated',role:'authenticated',email:'fixture@example.invalid',app_metadata:{},user_metadata:{},created_at:'2026-12-12T00:00:00Z'};
const session=()=>({access_token:token,refresh_token:'fixture-refresh',token_type:'bearer',expires_in:3600,expires_at:Math.floor(Date.now()/1000)+3600,user});
function fixture(config={}){
 let calls=0,ended=0,destroyed=0,last=null;const routes=[];
 const lookup=(_host,_o,cb)=>cb(null,config.addresses??[{address:'8.8.8.8',family:4}]);
 const request=(u,o,cb)=>{
  calls++;const r=new EventEmitter();r.destroy=()=>{destroyed++;};
  r.end=b=>{ended++;last={url:u.href,options:o,body:Buffer.from(b)};o.lookup(u.hostname,{all:false},(err,address)=>{
   if(err){r.emit('error',err);return;}assert.equal(address,'8.8.8.8');if(config.stall)return;
   const path=u.pathname+u.search;routes.push(path);const isLogout=path===logout;
   const status=config.status??(isLogout?204:200),content=config.body??(isLogout?Buffer.alloc(0):Buffer.from(JSON.stringify(session())));
   setImmediate(()=>{const s=new PassThrough();s.statusCode=status;s.rawHeaders=config.headers??(isLogout?['Content-Length','0']:['Content-Type','application/json; charset=utf-8','Content-Length',String(content.length),'X-Supabase-Api-Version','2024-01-01']);s.complete=config.complete??true;cb(s);if(!s.destroyed)s.end(content);});
  });};return r;
 };
 return {transport:createConnectedAuthTransport({publishableKey:key,productionAccounts:config.productionAccounts??false,lookup,request}),stats:()=>({calls,ended,destroyed,last,routes:[...routes]})};
}
test('exact refresh request accepted and restricted input rejected before network',async()=>{
 const f=fixture();
 try{
  assert.equal((await f.transport.request(req(refresh,{refresh_token:'fixture-refresh'}))).status,200);
  const headers=new Headers(req(password).headers);
  const invalid=[
   req(password,{...credentials,phone:'fixture'}),
   req(password,{...credentials,gotrue_meta_security:{captcha_token:'not-admitted'}}),
   req(refresh,{refresh_token:'fixture',scope:'global'}),
   req(password,{...credentials,password:'x'.repeat(1025)}),
   req(password,credentials,{headers:new Headers([...headers,['Cookie','fixture']])}),
   req(password,credentials,{headers:new Headers([...headers,['X-Forwarded-Host','fixture']])}),
   req(password,credentials,{headers:{...Object.fromEntries(headers),authorization:'Bearer sb_secret_fixture'}}),
   req('/auth/v1/signup'),
   req(password+'&other=1'),
   req('/auth/v1/logout?scope=global'),
   req(password,credentials,{redirect:'follow'}),
   new Request('https://other.invalid'+password,{...opts,headers,body:JSON.stringify(credentials)})
  ];
  for(const r of invalid)await assert.rejects(f.transport.request(r));
  assert.equal(f.stats().calls,1);
 }finally{f.transport.dispose();}
});
test('private DNS, redirect, cookies, compression, incomplete, duplicate, oversized and malformed responses denied',async()=>{
 const cases=[
 {addresses:[{address:'127.0.0.1',family:4}]},
 {addresses:[{address:'8.8.8.8',family:4},{address:'10.0.0.1',family:4}]},
 {status:302},
 {headers:['Content-Type','application/json','Set-Cookie','fixture']},
 {headers:['Content-Type','application/json','Content-Encoding','gzip']},
 {headers:['Content-Type','application/json','Content-Type','application/json']},
 {headers:['Content-Type','application/json','Content-Length','262145']},
 {body:Buffer.alloc(262145),headers:['Content-Type','application/json']},
 {body:Buffer.from('not json'),headers:['Content-Type','application/json']},
 {complete:false}
 ];
 for(const c of cases){const f=fixture(c);try{await assert.rejects(f.transport.request(req(password)));}finally{f.transport.dispose();}}
});
test('single active request and disposal cancel stalled transport; no fallback or retry',async()=>{
 const f=fixture({stall:true}),p=f.transport.request(req(password));
 const rejected=assert.rejects(p);await new Promise(r=>setImmediate(r));await assert.rejects(f.transport.request(req(password)));f.transport.dispose();await rejected;
 assert.equal(f.stats().calls,1);assert.equal(f.stats().destroyed,1);await assert.rejects(f.transport.request(req(password)));
});

test('restricted runtime is explicit, mutually exclusive with injection, and owns idle disposal',async()=>{
 const root=await mkdtemp(join(tmpdir(),'erafield-auth-runtime-qa-'));let allocations=0,disposed=0;
 const createClient=()=>{allocations++;return {auth:{getSession(){assert.fail('signed out');},signInWithPassword(){assert.fail('no credential activity');},signOut(){assert.fail('no credential activity');},onAuthStateChange(){return {data:{subscription:{unsubscribe(){}}}};}}};};
 const config={publishableKey:key,createClient,journalRoot:root};
 try{
  await assert.rejects(createConnectedContentRuntime(config));
  await assert.rejects(createConnectedContentRuntime({...config,restrictedAuth:true,authRequest(){assert.fail();}}));
  await assert.rejects(createConnectedContentRuntime({...config,restrictedAuth:'true'}));
  assert.equal(allocations,0);
  const runtime=await createConnectedContentRuntime({...config,restrictedAuth:true,transport:{request(){assert.fail('no network');},dispose(){disposed++;}}});
  assert.equal((await runtime.accountRuntime.sessionClient.verify()).phase,'signed_out');
  await runtime.dispose();await runtime.dispose();assert.equal(disposed,1);
  const second=await createConnectedContentRuntime({...config,restrictedAuth:true});await second.dispose();assert.equal(allocations,2);
 }finally{await rm(root,{recursive:true,force:true});}
});


test('account-only runtime does not expose content or journal authority and permanently fences lost custody',async()=>{
 let owned=true,allocations=0,unsubscribed=0;
 const {createConnectedAccountRuntime}=await import('../client/connectedContentRuntime.mjs');
 const createClient=()=>{allocations++;return {auth:{
  getSession(){assert.fail('signed out SDK does not need session read');},
  signInWithPassword(){assert.fail('ownership was lost before authentication');},
  signOut(){assert.fail('signed out SDK does not need revocation');},
  onAuthStateChange(){return {data:{subscription:{unsubscribe(){unsubscribed++;}}}};}
 }};};
 assert.throws(()=>createConnectedAccountRuntime({publishableKey:key,createClient,assertCustody:()=>false}));assert.equal(allocations,0);
 const x=createConnectedAccountRuntime({publishableKey:key,createClient,assertCustody:()=>owned});
 assert.deepEqual(Object.keys(x).sort(),['accountRuntime','dispose']);
 assert.deepEqual(Object.keys(x.accountRuntime).sort(),['dispose','sessionClient','signIn','signOut','subscribeSessionChange']);
 assert.equal((await x.accountRuntime.sessionClient.verify()).phase,'signed_out');
 assert.equal((await x.accountRuntime.signOut()).phase,'signed_out');
 owned=false;assert.equal((await x.accountRuntime.signIn(credentials.email,credentials.password)).phase,'unavailable');
 owned=true;assert.equal((await x.accountRuntime.sessionClient.verify()).phase,'unavailable');
 assert.equal(x.accountRuntime.sessionClient.getState().account,null);x.dispose();assert.equal(unsubscribed,1);
});

test('exact runtime metadata required for Node and Electron before any synthetic request',async()=>{
 const old=Object.getOwnPropertyDescriptor(process.versions,'electron'),plain='supabase-js/2.120.0; runtime=node; runtime-version='+process.versions.node,electron=plain+'; framework=electron; framework-version=44.1.1';
 const setElectron=v=>{if(v===undefined)delete process.versions.electron;else Object.defineProperty(process.versions,'electron',{value:v,configurable:true,enumerable:true});};
 const f=fixture({productionAccounts:true});
 const cases=[[password,{...credentials,gotrue_meta_security:{captcha_token:'fixture-only'}}],[refresh,{refresh_token:'fixture-refresh'}],['/auth/v1/signup',{email:'fixture@example.invalid',password:'Fixture!1234',data:{},gotrue_meta_security:{captcha_token:'fixture-only'},code_challenge:null,code_challenge_method:null}],['/auth/v1/verify',{email:'fixture@example.invalid',token:'12345678',type:'email',options:{captchaToken:'fixture-only'},gotrue_meta_security:{captcha_token:'fixture-only'}}],[logout,null]];
 function withInfo(route,body,info){const input=req(route,body),headers=new Headers(input.headers);headers.set('x-client-info',info);return req(route,body,{headers});}
 try{
  setElectron(undefined);
  for(const [route,body] of cases){assert.equal((await f.transport.request(withInfo(route,body,plain))).status,route===logout?204:200);await assert.rejects(f.transport.request(withInfo(route,body,electron)));}
  assert.equal(f.stats().calls,cases.length);
  setElectron('44.1.1');
  for(const [route,body] of cases){
   assert.equal((await f.transport.request(withInfo(route,body,electron))).status,route===logout?204:200);
   assert.equal(f.stats().last.options.headers['X-Client-Info'],electron);
   for(const info of [plain,electron.replace('2.120.0','2.120.1'),electron.replace('44.1.1','44.1.0'),electron.replace('framework=electron','framework=browser'),electron.replace('runtime-version='+process.versions.node,'runtime-version=0.0.0'),electron+'; extra=1',electron.replace('; framework=electron; framework-version=44.1.1','; framework-version=44.1.1; framework=electron')])await assert.rejects(f.transport.request(withInfo(route,body,info)));
  }
  assert.equal(f.stats().calls,2*cases.length);
 }finally{f.transport.dispose();if(old)Object.defineProperty(process.versions,'electron',old);else delete process.versions.electron;}
});

test('production cookie-bearing responses do not leak or replay cookies',async()=>{
 const fixtureCookies=['Set-Cookie','fixture-a=ignored','SET-COOKIE','fixture-b=ignored'];
 const f=fixture({productionAccounts:true,headers:['Content-Type','application/json',...fixtureCookies]});
 try{
  const body={...credentials,gotrue_meta_security:{captcha_token:'fixture-only'}};
  const first=await f.transport.request(req(password,body));
  assert.equal(first.status,200);assert.equal(first.headers.has('set-cookie'),false);
  assert.deepEqual(first.headers.getSetCookie(),[]);
  assert.equal((await first.json()).token_type,'bearer');
  const second=await f.transport.request(req(refresh,{refresh_token:'fixture-refresh'}));
  assert.equal(second.status,200);assert.equal(second.headers.has('set-cookie'),false);
  assert.equal(Object.keys(f.stats().last.options.headers).some(k=>k.toLowerCase()==='cookie'||k.toLowerCase()==='set-cookie'),false);
  const headers=new Headers(req(password,body).headers);headers.set('Cookie','fixture=ignored');
  await assert.rejects(f.transport.request(req(password,body,{headers})));
  assert.equal(f.stats().calls,2);
 }finally{f.transport.dispose();}
 const out=fixture({productionAccounts:true,headers:['Content-Length','0',...fixtureCookies]});
 try{
  const r=await out.transport.request(req(logout,null));
  assert.equal(r.status,204);assert.equal(r.body,null);assert.equal(r.headers.has('set-cookie'),false);
  assert.equal(Object.keys(out.stats().last.options.headers).some(k=>k.toLowerCase()==='cookie'),false);
 }finally{out.transport.dispose();}
});
test('production cookie-bearing malformed or unadmitted responses still fail closed',async()=>{
 const cookies=['Set-Cookie','fixture=ignored'],body={...credentials,gotrue_meta_security:{captcha_token:'fixture-only'}};
 for(const c of [
  {status:302,headers:[...cookies,'Content-Type','application/json']},
  {headers:[...cookies,'Content-Type','application/json','Location','/other']},
  {headers:[...cookies,'Content-Type','application/json','Content-Encoding','gzip']},
  {headers:[...cookies,'Content-Type','application/json'],body:Buffer.from('not json')},
  {headers:[...cookies,'Content-Type','application/json'],body:Buffer.alloc(262145)},
  {headers:[...cookies,'Content-Type','application/json'],complete:false}
 ]){
  const f=fixture({...c,productionAccounts:true});try{await assert.rejects(f.transport.request(req(password,body)));assert.equal(f.stats().calls,1);}finally{f.transport.dispose();}
 }
});
