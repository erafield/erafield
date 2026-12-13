import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {createAlphaPlayerSessionRuntime} from '../client/alphaPlayerSessionRuntime.mjs';
import {createConnectedAuthTransport} from '../client/connectedAuthTransport.mjs';

const origin='https://api.erafield.net',provider='https://dojiwnpjggufhpimpzmz.supabase.co',key='sb_publishable_fixture';
const email='fixture@example.invalid',password='Fixture!1234',captcha='synthetic-only';
const headers={apikey:key,authorization:'Bearer '+key,'Content-Type':'application/json;charset=UTF-8','X-Supabase-Api-Version':'2024-01-01','X-Client-Info':'supabase-js/2.120.0; runtime=node; runtime-version='+process.versions.node+(process.versions.electron?'; framework=electron; framework-version='+process.versions.electron:'')};
const signup={email,password,data:{},gotrue_meta_security:{captcha_token:captcha},code_challenge:null,code_challenge_method:null};
const requestFor=(route,body=signup,signal)=>new Request(provider+route,{method:'POST',headers,body:JSON.stringify(body),redirect:'error',cache:'no-store',credentials:'omit',signal});

function fixture({delay=0,productionAccounts=true}={}){
 let calls=0,destroyed=0;
 const t=createConnectedAuthTransport({publishableKey:key,productionAccounts,lookup(_host,_options,cb){cb(null,[{address:'8.8.8.8',family:4}]);},request(_u,_o,callback){
  calls++;const req=new EventEmitter();let timer;
  req.destroy=()=>{destroyed++;clearTimeout(timer);};
  req.end=()=>{timer=setTimeout(()=>{const b=Buffer.from('{"user":null,"session":null}');const res=new PassThrough();res.statusCode=200;res.rawHeaders=['Content-Type','application/json','Content-Length',String(b.length)];res.complete=true;callback(res);res.end(b);},delay);};
  return req;
 }});
 let sdkFetch;
 const x=createAlphaPlayerSessionRuntime({origin,publishableKey:key,productionAccounts,fetchImpl:t.request,createClient(_url,_key,o){
  sdkFetch=o.global.fetch;
  return {auth:{
   async signUp(){const r=await sdkFetch(requestFor('/auth/v1/signup'));assert.equal(r.status,200);return {data:{session:null},error:null};},
   async signInWithPassword(){return {error:{code:'invalid_credentials'}};},
   async verifyOtp(){return {error:true};},
   async getSession(){return {data:{session:null}};},
   async signOut(){return {error:null};},
   onAuthStateChange(){return {data:{subscription:{unsubscribe(){}}}};}
  }};
 }});
 return {t,x,fetch:(...args)=>sdkFetch(...args),stats:()=>({calls,destroyed}),dispose(){x.dispose();t.dispose();}};
}

test('composed signup accepts a synthetic 10.6-second response', {timeout:20000}, async()=>{
 const f=fixture({delay:10600});try{
  assert.deepEqual(await f.x.signUp(email,password,captcha),{phase:'check_email'});
  assert.equal(f.stats().calls,1);
 }finally{f.dispose();}
});

test('only admitted signup receives expanded finite deadlines; caller abort remains effective', async(t)=>{
 const actual=AbortSignal.timeout,seen=[];
 t.mock.method(AbortSignal,'timeout',ms=>{seen.push(ms);return actual.call(AbortSignal,ms);});
 const f=fixture();try{
  assert.deepEqual(await f.x.signUp(email,password,captcha),{phase:'check_email'});
  assert.deepEqual(seen.splice(0),[30000,29500]);
  assert.equal((await f.fetch(requestFor('/auth/v1/token?grant_type=password',{email,password,gotrue_meta_security:{captcha_token:captcha}}))).status,200);
  assert.deepEqual(seen.splice(0),[10000,9500]);
  assert.equal((await f.fetch(requestFor('/auth/v1/token?grant_type=refresh_token',{refresh_token:'fixture-refresh'}))).status,200);
  assert.deepEqual(seen.splice(0),[10000,9500]);
  await assert.rejects(f.fetch(requestFor('/auth/v1/signup?extra=1')));
  assert.deepEqual(seen,[]);assert.equal(f.stats().calls,3);
 }finally{f.dispose();}
 const blocked=fixture({productionAccounts:false});try{
  await assert.rejects(blocked.fetch(requestFor('/auth/v1/signup')));
  assert.deepEqual(seen,[]);assert.equal(blocked.stats().calls,0);
 }finally{blocked.dispose();}
 const slow=fixture({delay:1000}),controller=new AbortController();
 try{
  const pending=slow.fetch(requestFor('/auth/v1/signup',signup,controller.signal));
  setTimeout(()=>controller.abort(),25);
  await assert.rejects(pending);
  assert.equal(slow.stats().calls,1);assert.equal(slow.stats().destroyed,1);
 }finally{slow.dispose();}
});
