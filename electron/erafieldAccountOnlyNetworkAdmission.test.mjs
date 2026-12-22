import test from "node:test";
import assert from "node:assert/strict";
import {classifyAccountOnlyRequest as check} from "./erafieldAccountOnlyNetworkAdmission.mjs";
const host="dojiwnpjggufhpimpzmz.supabase.co",api="api.erafield.net",key="sb_publishable_fixture",jwt="Bearer a.b.c",cfg={publishableKey:key,https:true};
const common={Accept:"application/json","Accept-Encoding":"identity","Cache-Control":"no-store"};
const opts=(servername,method,headers)=>({method,agent:false,family:4,autoSelectFamily:false,servername,rejectUnauthorized:true,minVersion:"TLSv1.2",maxHeaderSize:16384,lookup(){},signal:new AbortController().signal,headers});
const a=()=>opts(host,"POST",{...common,apikey:key,authorization:"Bearer "+key,"Content-Type":"application/json;charset=UTF-8","X-Supabase-Api-Version":"2024-01-01","X-Client-Info":"supabase-js/2.120.0; runtime=node; runtime-version="+process.versions.node+(process.versions.electron?"; framework=electron; framework-version="+process.versions.electron:""),"Content-Length":"100"});
const url=p=>new URL("https://"+host+p),service=p=>new URL("https://"+api+p);
test("three exact fixed Auth requests only",()=>{
 for(const route of ["/auth/v1/token?grant_type=password","/auth/v1/token?grant_type=refresh_token"])assert.equal(check(url(route),a(),cfg),"community-auth");
 const o=a();o.headers.authorization=jwt;o.headers["Content-Length"]="0";assert.equal(check(url("/auth/v1/logout?scope=local"),o,cfg),"community-auth");
 for(const route of ["/auth/v1/signup","/auth/v1/token?grant_type=password&extra=1","/auth/v1/logout","/auth/v1/recover"])assert.equal(check(url(route),a(),cfg),"deny");
});
test("canonical session and three public metadata routes, no archive or writer admission",()=>{
 for(const p of ["/v1/workshop","/v1/workshop?limit=20","/v1/workshop/featured","/v1/workshop/creator?scenarioId=11111111-1111-4111-8111-111111111111&versionId=22222222-2222-4222-8222-222222222222"])assert.equal(check(service(p),opts(api,"GET",common),cfg),"community-catalogue");
 assert.equal(check(service("/v1/me/session"),opts(api,"GET",{...common,authorization:jwt}),cfg),"community-session");
 for(const p of ["/v1/me/session?extra=1","/v1/me/cloud/saves","/v1/workshop/11111111-1111-4111-8111-111111111111/versions/22222222-2222-4222-8222-222222222222/package"])assert.equal(check(service(p),opts(api,"GET",{...common,authorization:jwt}),cfg),"deny");
 assert.equal(check(service("/v1/workshop"),opts(api,"GET",{...common,authorization:jwt}),cfg),"deny");
 assert.equal(check(service("/v1/workshop"),opts(api,"PUT",common),cfg),"deny");
});
test("authority, TLS, headers, abort and override fail closed",()=>{
 const target=url("/auth/v1/token?grant_type=password");
 for(const change of [{servername:api},{rejectUnauthorized:false},{family:6},{agent:{}},{ca:"override"},{path:"/auth/v1/signup"},{hostname:"other.invalid"},{signal:AbortSignal.abort()}])assert.equal(check(target,{...a(),...change},cfg),"deny");
 const o=a();o.headers["Cookie"]="unexpected";assert.equal(check(target,o,cfg),"deny");
 assert.equal(check(new URL("https://"+host+"./auth/v1/token?grant_type=password"),a(),cfg),"deny");
 assert.equal(check(new URL("https://"+host+":8443/auth/v1/token?grant_type=password"),a(),cfg),"deny");
 assert.equal(check(new URL("http://"+host+"/auth/v1/token?grant_type=password"),a(),{...cfg,https:false}),"deny");
});
test("ordinary AI request classification is not a Community capability",()=>{
 assert.equal(check(new URL("https://api.openai.com/v1/chat/completions"),{method:"POST",lookup(){}},cfg),"ordinary-provider");
 assert.equal(check(new URL("https://api.openai.com/v1/chat/completions"),{method:"POST",lookup(){},hostname:api},cfg),"deny");
 assert.equal(check(new URL("https://api.openai.com/v1/chat/completions"),{method:"PUT",lookup(){}},cfg),"deny");
});

test("pinned runtime header is exact for Node and Electron; all other constraints remain",()=>{
 const old=Object.getOwnPropertyDescriptor(process.versions,"electron"),nodeInfo="supabase-js/2.120.0; runtime=node; runtime-version="+process.versions.node,electronInfo=nodeInfo+"; framework=electron; framework-version=44.1.1";
 // Metadata-only fixture, no SDK invocation, real requests, or renderer/guard override.
 const setElectron=value=>{if(value===undefined)delete process.versions.electron;else Object.defineProperty(process.versions,"electron",{value,configurable:true,enumerable:true});};
 const withInfo=info=>{const o=a();o.headers["X-Client-Info"]=info;return o;};
 const reg={...cfg,productionAccounts:true};
 try{
  setElectron(undefined);
  for(const route of ["/auth/v1/signup","/auth/v1/verify","/auth/v1/token?grant_type=password","/auth/v1/token?grant_type=refresh_token"]){
   assert.equal(check(url(route),withInfo(nodeInfo),reg),"community-auth");
   assert.equal(check(url(route),withInfo(electronInfo),reg),"deny");
  }
  setElectron("44.1.1");
  for(const route of ["/auth/v1/signup","/auth/v1/verify","/auth/v1/token?grant_type=password","/auth/v1/token?grant_type=refresh_token"]){
   assert.equal(check(url(route),withInfo(electronInfo),reg),"community-auth");
   for(const info of [nodeInfo,electronInfo.replace("2.120.0","2.120.1"),electronInfo.replace("44.1.1","44.1.0"),electronInfo.replace("framework=electron","framework=browser"),electronInfo.replace("runtime-version="+process.versions.node,"runtime-version=0.0.0"),electronInfo+"; extra=1",electronInfo.replace("; framework=electron; framework-version=44.1.1","; framework-version=44.1.1; framework=electron")])assert.equal(check(url(route),withInfo(info),reg),"deny");
  }
  const logout=withInfo(electronInfo);logout.headers.authorization=jwt;logout.headers["Content-Length"]="0";assert.equal(check(url("/auth/v1/logout?scope=local"),logout,reg),"community-auth");
  assert.equal(check(url("/auth/v1/signup"),withInfo(electronInfo),cfg),"deny");
  assert.equal(check(url("/auth/v1/recover"),withInfo(electronInfo),reg),"deny");
  assert.equal(check(url("/auth/v1/token?grant_type=pkce"),withInfo(electronInfo),reg),"deny");
  assert.equal(check(url("/auth/v1/signup?extra=1"),withInfo(electronInfo),reg),"deny");
  const extra=withInfo(electronInfo);extra.headers.Cookie="fixture";assert.equal(check(url("/auth/v1/signup"),extra,reg),"deny");
  const badTls=withInfo(electronInfo);badTls.rejectUnauthorized=false;assert.equal(check(url("/auth/v1/signup"),badTls,reg),"deny");
  const badKey=withInfo(electronInfo);badKey.headers.apikey="sb_publishable_wrong";assert.equal(check(url("/auth/v1/signup"),badKey,reg),"deny");
  const badLength=withInfo(electronInfo);badLength.headers["Content-Length"]="16385";assert.equal(check(url("/auth/v1/signup"),badLength,reg),"deny");
 }finally{if(old)Object.defineProperty(process.versions,"electron",old);else delete process.versions.electron;}
});

test("PNG is specific to the public flag image GET with no credentials or query",()=>{
 const path="/v1/flags/3952f783-9d4b-4fed-946b-745f3950e563/image";
 const png={...common,Accept:"image/png"};
 const request=(p,headers=png,method="GET")=>check(service(p),opts(api,method,headers),cfg);
 assert.equal(request(path),"community-catalogue");
 assert.equal(request(path,common),"deny");
 assert.equal(request(path,png,"POST"),"deny");
 assert.equal(request(path,{...png,authorization:jwt}),"deny");
 for(const p of [path+"?q=test",path+"/extra","/v1/flags?limit=12","/v1/me/session","/v1/flags/invalid/image"])assert.equal(request(p),"deny");
});
