import test from "node:test";
import assert from "node:assert/strict";
import {classifyAccountOnlyRequest as check} from "./erafieldAccountOnlyNetworkAdmission.mjs";
const host="dojiwnpjggufhpimpzmz.supabase.co",api="api.erafield.net",key="sb_publishable_fixture",jwt="Bearer a.b.c",cfg={publishableKey:key,https:true};
const common={Accept:"application/json","Accept-Encoding":"identity","Cache-Control":"no-store"};
const opts=(servername,method,headers)=>({method,agent:false,family:4,autoSelectFamily:false,servername,rejectUnauthorized:true,minVersion:"TLSv1.2",maxHeaderSize:16384,lookup(){},signal:new AbortController().signal,headers});
const a=()=>opts(host,"POST",{...common,apikey:key,authorization:"Bearer "+key,"Content-Type":"application/json;charset=UTF-8","X-Supabase-Api-Version":"2024-01-01","X-Client-Info":"supabase-js/2.120.0; runtime=node; runtime-version="+process.versions.node,"Content-Length":"100"});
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
