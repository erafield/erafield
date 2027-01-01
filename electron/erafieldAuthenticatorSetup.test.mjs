import test from "node:test";
import assert from "node:assert/strict";
import {beginPrivateSetup} from "./erafieldAuthenticatorSetup.mjs";
import {validLaneCall,validLaneReply} from "./erafieldAuthLaneProtocol.mjs";
import {createConnectedRequestClassifier} from "./erafieldConnectedMainGuard.mjs";

const begin="beginAuthenticatorSetup",verify="verifyAuthenticatorSetup",cancel="cancelAuthenticatorSetup";
const args=["fixture+staff@example.invalid","test only","captcha"],key="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const deadline=()=>Math.floor(Date.now()/1000)+120;
test("setup is available only through the dedicated desktop account calls",()=>{
 for(const [method,input] of [[begin,args],[verify,["012345"]],[cancel,[]]]){
  assert.equal(validLaneCall(method,input,{}),false);
  assert.equal(validLaneCall(method,input,{},true),true);
  assert.equal(validLaneCall(method,[...input,"extra"],{},true),false);
 }
 for(const bad of ["12345","12345a","000 00",123456,"0123456",null])assert.equal(validLaneCall(verify,[bad],{},true),false);
 assert.equal(validLaneReply(verify,{phase:"verified"}),true);
 assert.equal(validLaneReply(begin,{phase:"verified"}),false);
 assert.equal(validLaneReply(cancel,{phase:"verified"}),false);
 assert.equal(validLaneReply(begin,{phase:"existing_factor_requires_review"}),true);
});

test("only the private begin reply carries a bounded local QR matrix",async()=>{
 const runtime={async beginAuthenticatorSetup(...params){
  assert.deepEqual(params.slice(0,3),args);assert(params[3](key));
  return {phase:"challenge_ready",expiresEpoch:deadline()};
 }};
 const r=await beginPrivateSetup(runtime,args,()=>true);
 assert.equal(r.phase,"challenge_ready");
 assert.deepEqual(Object.keys(r).sort(),["expiresEpoch","phase","qr"]);
 assert.equal(validLaneReply(begin,r),true);
 for(const method of [verify,cancel,"profileStatus","signInChosen","readPresentationDetails","verify"])assert.equal(validLaneReply(method,r),false);
 assert(!JSON.stringify(r).includes(key));
 assert.equal(r.qr[0].slice(0,7),"1111111");
 assert.equal(r.qr[1].slice(0,7),"1000001");
 for(const mutation of [{secret:key},{expiresEpoch:deadline()+999},{qr:[]},{qr:Array(21)},{qr:Array(21).fill("a".repeat(21))},{qr:Array(25).fill("0".repeat(21))}])
  assert.equal(validLaneReply(begin,{...r,...mutation}),false);
});

test("a lost dialog, invalid key or unexpected reply cannot receive a QR",async()=>{
 for(const problem of ["lost","missing","invalid","extra"]){
  let active=true,cancelled=0;
  const r=await beginPrivateSetup({
   async beginAuthenticatorSetup(e,p,c,display){
    if(problem!=="missing")display(problem==="invalid"?"<svg/>":key);
    if(problem==="lost")active=false;
    return problem==="extra"?{phase:"unavailable",secret:key}:{phase:"challenge_ready",expiresEpoch:deadline()};
   },
   async cancelAuthenticatorSetup(){cancelled++;}
  },args,()=>active);
  assert.deepEqual(r,{phase:"unavailable"});assert.equal(cancelled,1);
 }
});

test("native admission separates enrollment, challenge, confirmation, and ordinary login",()=>{
 const host="dojiwnpjggufhpimpzmz.supabase.co",publishableKey="sb_publishable_fixture";
 const options={mode:"workshop-ordinary",socialEnabled:true,productionAccounts:true,accountManagement:true,publishableKey,
  lifecycleRoute:()=>null,contentReadRoute:()=>null,contentWriteRoute:()=>null};
 const version="supabase-js/2.120.0; runtime=node; runtime-version="+process.versions.node+
  (process.versions.electron?"; framework=electron; framework-version="+process.versions.electron:"");
 let method;
 const classify=createConnectedRequestClassifier({...options,authenticatorSetupOperation:()=>method});
 const route=(path,verb="POST",patch={})=>classify(new URL("https://"+host+"/auth/v1/"+path),{
  method:verb,agent:false,family:4,autoSelectFamily:false,servername:host,rejectUnauthorized:true,minVersion:"TLSv1.2",
  maxHeaderSize:16384,lookup(){},signal:new AbortController().signal,headers:{
   accept:"application/json","accept-encoding":"identity","cache-control":"no-store",apikey:publishableKey,
   authorization:"Bearer a.b.c","x-supabase-api-version":"2024-01-01","x-client-info":version,
   ...(verb==="GET"?{"content-length":"0"}:{"content-type":"application/json;charset=UTF-8","content-length":"77"}),...patch}
 },true);
 const factor="factors/01234567-abcd-4567-abcd-123456789012";
 for(method of [null,begin,"beginSocialAuthenticatorSetup",verify,cancel,"signInChosen"]){
  const starting=method===begin||method==="beginSocialAuthenticatorSetup";
  assert.equal(route("user","GET"),starting||method===verify?"community-auth":"deny");
  assert.equal(route("factors"),starting?"community-auth":"deny");
  assert.equal(route(factor+"/challenge"),starting?"community-auth":"deny");
  assert.equal(route(factor+"/verify"),method===verify?"community-auth":"deny");
  for(const path of ["factors/","factors?","factors?x=1","factors#extra",factor,"admin/users"])assert.equal(route(path),"deny");
  for(const extra of [{authorization:"Bearer "+publishableKey},{"content-length":"0"},{cookie:"invalid"}])assert.equal(route("factors","POST",extra),"deny");
  assert.equal(route(factor,"DELETE"),"deny");
 }
 assert.throws(()=>createConnectedRequestClassifier({...options,mode:"production-full",authenticatorSetupOperation:()=>begin}));
});

test("provider pairing accepts only a configured provider and the private setup reply",async()=>{
 const method="beginSocialAuthenticatorSetup";
 for(const provider of ["discord","google"]){
  const flags={socialProviders:[provider]};
  assert.equal(validLaneCall(method,[provider],flags,true),true);
  assert.equal(validLaneCall(method,[provider],flags,false),false);
  assert.equal(validLaneCall(method,[provider],{},true),false);
  assert.equal(validLaneCall(method,[provider,"credential"],flags,true),false);
  assert.equal(validLaneCall(method,["other"],flags,true),false);
  const r=await beginPrivateSetup({async beginSocialAuthenticatorSetup(p,display){
   assert.equal(p,provider);assert(display(key));
   return {phase:"challenge_ready",expiresEpoch:deadline()};
  }},[provider],()=>true,true);
  assert.equal(validLaneReply(method,r),true);
  assert.equal(validLaneReply("signInSocialChosen",r),false);
  assert(!JSON.stringify(r).includes(key));
 }
});
