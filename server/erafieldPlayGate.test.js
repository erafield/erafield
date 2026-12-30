import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import test from "node:test";
import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import gate, {createPlayGate} from "../scripts/erafield-play-gate.mjs";
import {probe,checkPagesPolicy,checkGameDelivery} from "../scripts/erafield-play-probe.mjs";

const origin="https://erafield.net",password=randomBytes(24).toString("base64url");
const released={ERAFIELD_PLAY_ACCESS:"public",ERAFIELD_REPOSITORY_VISIBILITY:"public"};
const auth=(secret=password,user="admin")=>({Authorization:"Basic "+btoa(user+":"+secret)});
function setup(secret=password){
  const calls=[];
  const env={ERAFIELD_PLAY_PASSWORD:secret,ASSETS:{async fetch(req){
    calls.push(req);
    return Response.json({channel:"stable",platform:"web",sourceState:"clean"},{headers:{"cache-control":"public"},status:req.headers.has("range")?206:200});
  }}};
  const get=(route,headers={},method="GET")=>gate.fetch(new Request(new URL(route,origin),{method,headers}),env);
  return {calls,get,env};
}

test("authenticator continuation permits only one strict session rotation on the exact protected POST",async()=>{
  const epoch="9".repeat(32), old="__Host-ef-session="+"b".repeat(64);
  const next="__Host-ef-session="+"c".repeat(64)+"; Max-Age=28800; Path=/; HttpOnly; Secure; SameSite=Strict";
  const config={ERAFIELD_PLAY_PROVIDERS:"restricted",ERAFIELD_PLAY_PASSWORD:password,
    ERAFIELD_BROWSER_BRIDGE_SECRET:"a".repeat(64),ASSETS:{async fetch(){
      return Response.json({channel:"stable",stage:"stable",platform:"web",sourceState:"clean",
        sourceCommit:"d".repeat(40),baseCommit:"d".repeat(40),gameVersion:"0.2.3"});
    }}};
  let cookies=[next],status=200;
  const sent=[];
  const gateway=createPlayGate(async (url,options)=>{
    sent.push({url,options});
    const headers=new Headers();
    for(const value of cookies)headers.append("Set-Cookie",value);
    return Response.json({phase:"complete"},{status,headers});
  });
  const call=(route="verify-authenticator",extra={},method="POST")=>gateway.fetch(
    new Request(origin+"/play-services/"+route,{method,headers:{...auth(),origin,"x-erafield-web":"1",
      "x-erafield-epoch":epoch,cookie:"other=irrelevant; "+old,"content-type":"application/json",...extra},
      ...(method==="POST"?{body:JSON.stringify({code:"000000"})}:{})}),config);
  assert.equal((await call(undefined,{Authorization:""})).status,401);
  assert.equal((await call(undefined,{origin:"https://other.invalid"})).status,403);
  assert.equal((await call(undefined,{},"GET")).status,405);
  assert.equal((await call("verify-authenticator?unexpected=1")).status,404);
  assert.equal((await call("verify-authenticator/other")).status,404);
  assert.equal(sent.length,0);
  const rotated=await call();
  assert.equal(rotated.status,200);
  assert.deepEqual(rotated.headers.getSetCookie(),[next]);
  assert.equal(rotated.headers.get("cache-control"),"no-store");
  assert.equal(sent[0].url,"https://browser-gateway.erafield.net/play-services/verify-authenticator");
  const {headers,cache}=sent[0].options;
  assert.equal(cache,"no-store");
  assert.equal(headers.get("cookie"),old);
  assert.equal(headers.get("x-erafield-epoch"),epoch);
  assert.equal(headers.has("authorization"),false);
  assert.equal((await call("session")).status,502);
  status=400;
  assert.equal((await call()).status,502);
  status=200;
  for(cookies of [[],[next,next],[next.replace("HttpOnly; ","")],[next.replace("Strict","Lax")],
    [next.replace("28800","28801")],[next.replace("Secure; ","")],
    ["__Host-ef-login="+"a".repeat(64)+"; Max-Age=300; Path=/; HttpOnly; Secure; SameSite=Lax"]]){
    const rejected=await call();
    assert.equal(rejected.status,502);
    assert.equal(rejected.headers.has("set-cookie"),false);
  }
});

test("by default only the homepage is public, including on alternate hostnames",async()=>{
  const {get,calls}=setup();
  for(const path of ["/","/index.html","/?campaign=landing","https://erafield.pages.dev/"])
    assert.equal((await get(path)).status,200);
  assert.equal(calls.length,4);
  for(const path of ["/play","/play/","/play/index.html","/play/assets/main.js","/play/assets/erafield-build.json","/assets/colors.json","/logo.png","/offline-relief/0/0/0.jpg","/play/assets/map.pmtiles.parts/part-000001.bin"]){
    for(const headers of [{},auth(password,"other"),auth("bad"),{Authorization:"Bearer x"}]){
      const res=await get(path,headers);
      assert.equal(res.status,401);
      assert.match(res.headers.get("WWW-Authenticate"),/^Basic /);
      assert.match(res.headers.get("Cache-Control"),/no-store/);
    }
  }
  for(const host of ["https://erafield.pages.dev","https://123.erafield.pages.dev","https://www.erafield.net","http://erafield.net"]){
    const res=await get(host+"/play/",auth());
    assert.equal(res.status,404);
    assert.equal(res.headers.has("WWW-Authenticate"),false);
  }
  assert.equal(calls.length,4);
});
test("no valid secret means no files, no activation, no fallback",async()=>{
  for(const secret of [null,"","short","x".repeat(33)," ".repeat(32)]){
    const {get,calls}=setup(secret);
    assert.equal((await get("/play/",auth())).status,503);
    assert.equal(calls.length,0);
    assert.equal((await get("/")).status,200);
  }
});
test("public play requires explicit access, restricted providers and the canonical host",async()=>{
  const {env,calls,get}=setup();
  env.ERAFIELD_PLAY_PROVIDERS="restricted";
  for(const access of ["","PUBLIC","public ",null,"test"]){
    env.ERAFIELD_PLAY_ACCESS=access;
    assert.equal((await get("/play/",auth())).status,503);
    assert.equal((await get("/play-services/session",auth(),"POST")).status,503);
  }
  env.ERAFIELD_PLAY_ACCESS="protected";
  assert.equal((await get("/play/")).status,401);
  delete env.ERAFIELD_PLAY_PASSWORD;
  env.ERAFIELD_PLAY_ACCESS="public";
  for(const providers of [undefined,"direct","offline"]){
    env.ERAFIELD_PLAY_PROVIDERS=providers;
    assert.equal((await get("/play/")).status,503);
  }
  env.ERAFIELD_PLAY_PROVIDERS="restricted";
  for(const url of ["https://erafield.pages.dev/play/","http://erafield.net/play/","/_worker.js","/other"]){
    assert.equal((await get(url)).status,404);
  }
  assert.equal((await get("/play/_ai/command-code/models",{"Sec-Fetch-Site":"same-origin"})).status,400);
  assert.equal((await get("/play-services/session",{},"POST")).status,503);
  assert.equal(calls.length,0);
  const res=await get("/play/",{...auth(),Cookie:"private"});
  assert.equal(res.status,200);
  assert.equal(res.headers.has("www-authenticate"),false);
  assert.equal(res.headers.get("cache-control"),"private, no-store");
  assert.match(res.headers.get("content-security-policy"),/frame-ancestors 'none'/);
  assert.deepEqual([...calls[0].headers],[]);
});
test("the gate strips credentials, preserves byte ranges, prevents public caching and refuses APIs",async()=>{
  const {get,calls}=setup();
  assert.equal((await get("/play?start=1",auth())).headers.get("location"),"/play/?start=1");
  assert.equal((await get("/play/",auth(),"POST")).status,405);
  for(const path of ["/api/test","/v1/workshop","/_worker.js","/_routes.json"])assert.equal((await get(path,auth())).status,404);
  const r=await get("/play/assets/regions.pmtiles",{...auth(),Cookie:"private",Range:"bytes=0-16383"});
  assert.equal(r.status,206);
  assert.equal(r.headers.get("cache-control"),"private, no-store");
  assert.match(r.headers.get("content-security-policy"),/connect-src 'self' blob: data:/);
  assert.equal(calls.length,1);
  assert.deepEqual([...calls[0].headers],[["range","bytes=0-16383"]]);
  assert.equal((await get("/play/",auth(),"HEAD")).status,200);
});
test("release probe requires a private challenge followed by the authenticated stable identity",async()=>{
  const {env,calls}=setup();
  const send=(url,options)=>gate.fetch(new Request(url,options),env);
  assert.equal(JSON.parse(await probe(password,send,{})).channel,"stable");
  assert.equal(calls.length,1);
  await assert.rejects(probe(password,async()=>Response.json({}),{}),/challenge/);
  await assert.rejects(probe(randomBytes(24).toString("base64url"),send,{}),/verify/);
  await assert.rejects(probe(password,async(_,options)=>options.headers.Authorization?
    Response.json({channel:"beta",platform:"web",sourceState:"clean"}):new Response(null,{status:401}),{}),/Unexpected/);
});

test("public probe never sends credentials, including when a previous password still exists",async()=>{
  const {env,calls}=setup();
  const send=(url,options)=>{
    assert.equal(options.redirect,"error");
    assert(!new Headers(options.headers).has("authorization"));
    return gate.fetch(new Request(url,options),env);
  };
  await assert.rejects(probe(password,send,released),/verify/);
  env.ERAFIELD_PLAY_ACCESS="public";
  env.ERAFIELD_PLAY_PROVIDERS="restricted";
  for(const visibility of [undefined,"internal","private"])
    await assert.rejects(probe(password,send,{...released,ERAFIELD_REPOSITORY_VISIBILITY:visibility}),/public repository/);
  await assert.rejects(probe(password,send,{...released,ERAFIELD_PLAY_ACCESS:"wrong"}),/access/);
  assert.equal(calls.length,0);
  for(const secret of [undefined,password])assert.equal(JSON.parse(await probe(secret,send,released)).channel,"stable");
  assert.equal(calls.length,2);
  await assert.rejects(probe(password,send,{ERAFIELD_REPOSITORY_VISIBILITY:"public"}),/challenge/);
});

test("Pages uploads require a private, fail-closed production policy before static files are sent",async()=>{
  const config={fail_open:false,env_vars:{ERAFIELD_PLAY_PASSWORD:{type:"secret_text"},ERAFIELD_PLAY_PROVIDERS:{type:"plain_text",value:"restricted"},ERAFIELD_BROWSER_BRIDGE_SECRET:{type:"secret_text"}}};
  const check=(production,branch="main",env={})=>checkPagesPolicy({...env,CLOUDFLARE_ACCOUNT_ID:"c".repeat(32),CLOUDFLARE_API_TOKEN:"fixture"},async(url,options)=>{
    assert.equal(url,"https://api.cloudflare.com/client/v4/accounts/"+"c".repeat(32)+"/pages/projects/erafield");
    assert.equal(options.redirect,"error");
    return Response.json({success:true,result:{name:"erafield",domains:["erafield.net"],production_branch:branch,deployment_configs:{production}}});
  });
  await check(config);
  for(const value of [undefined,"offline","direct"])await assert.rejects(check({...config,env_vars:{...config.env_vars,ERAFIELD_PLAY_PROVIDERS:{value}}}),/restricted providers/);
  for(const type of [undefined,"plain_text"])await assert.rejects(check({...config,env_vars:{...config.env_vars,ERAFIELD_BROWSER_BRIDGE_SECRET:{type}}}),/bridge secret/);
  for(const fail_open of [true,undefined,null])await assert.rejects(check({...config,fail_open}),/fail closed/);
  await assert.rejects(check({fail_open:false}),/encrypted/);
  await assert.rejects(check({...config,env_vars:{ERAFIELD_PLAY_PASSWORD:{type:"plain_text"}}}),/encrypted/);
  await assert.rejects(check(config,"beta"),/destination/);
  const override=changes=>({...config,env_vars:{...config.env_vars,...changes}});
  const mode=value=>({type:"plain_text",value});
  await check(override({ERAFIELD_PLAY_ACCESS:mode("protected")}),"main",{ERAFIELD_REPOSITORY_VISIBILITY:"public"});
  const policy={ERAFIELD_PLAY_ACCESS:mode("public"),ERAFIELD_PLAY_PASSWORD:undefined};
  await check(override(policy),"main",released);
  await assert.rejects(check(override(policy)),/access/);
  await assert.rejects(check(config,"main",released),/access/);
  await assert.rejects(check(override(policy),"main",{...released,ERAFIELD_REPOSITORY_VISIBILITY:"private"}),/public repository/);
  for(const binding of [null,mode("protected"),mode(""),{type:"secret_text",value:"public"}])
    await assert.rejects(check(override({ERAFIELD_PLAY_ACCESS:binding}),"main",released),/access/);
  await assert.rejects(check(override({...policy,ERAFIELD_PLAY_PROVIDERS:mode("direct")}),"main",released),/restricted/);
  await assert.rejects(check(override({...policy,ERAFIELD_BROWSER_BRIDGE_SECRET:undefined}),"main",released),/bridge/);
  await assert.rejects(check({...override(policy),fail_open:true},"main",released),/fail closed/);
});

test("both access modes check the game shell, restricted CSP, exact first map range and signed-out session",async t=>{
  const site=fs.mkdtempSync(path.join(os.tmpdir(),"ef-play-check-"));
  t.after(()=>fs.rmSync(site,{recursive:true,force:true}));
  fs.mkdirSync(path.join(site,"play/assets"),{recursive:true});
  const html="<html>game</html>",map=randomBytes(32768);
  fs.writeFileSync(path.join(site,"play/index.html"),html);
  fs.writeFileSync(path.join(site,"play/assets/regions.pmtiles"),map);
  const check=async (fault,policy={})=>{
    const env={ERAFIELD_PLAY_ACCESS:policy.ERAFIELD_PLAY_ACCESS,ERAFIELD_PLAY_PROVIDERS:fault==="offline"?"offline":"restricted",ERAFIELD_PLAY_PASSWORD:password,ASSETS:{async fetch(req){
      assert(!req.headers.has("authorization"));
      if(new URL(req.url).pathname==="/play/")return new Response(fault==="shell"?"landing":html,{headers:{"Content-Type":"text/html"}});
      assert.equal(req.headers.get("Range"),"bytes=0-16383");
      return new Response(fault==="bytes"?map.subarray(1,16385):map.subarray(0,16384),{
        status:fault==="range"?200:206,headers:{"Content-Range":"bytes 0-16383/"+(fault==="length"?32769:32768)}});
    }}};
    return checkGameDelivery(site,password,async(url,options)=>{
      if(policy===released)assert(!new Headers(options.headers).has("authorization"));
      if(url.endsWith("/play-services/session")&&options.method==="POST"){
        assert.equal(options.headers.Authorization,policy===released?undefined:auth().Authorization);
        return Response.json({phase:fault==="api"?"unavailable":"signed_out"},{status:401,headers:{"Cache-Control":"no-store"}});
      }
      if(fault==="worker"&&url.endsWith("/play/_ai/provider.js")&&options.headers["Sec-Fetch-Dest"])
        return new Response("stale worker");
      if(fault==="public"&&url.endsWith("/logo.png"))return new Response("logo");
      return gate.fetch(new Request(url,options),env);
    },policy);
  };
  await assert.rejects(check("public"),/challenge/);
  for(const policy of [{},released]){
    await check(undefined,policy);
    for(const fault of ["shell","bytes","range","length","offline","api","worker"])
      await assert.rejects(check(fault,policy),/challenge|response|bytes/);
  }
});
