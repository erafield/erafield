import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import test from "node:test";
import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import gate from "../scripts/erafield-play-gate.mjs";
import {probe,checkPagesPolicy,checkGameDelivery} from "../scripts/erafield-play-probe.mjs";

const origin="https://erafield.net",password=randomBytes(24).toString("base64url");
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

test("only the homepage is public, including on alternate hostnames",async()=>{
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
  assert.equal(JSON.parse(await probe(password,send)).channel,"stable");
  assert.equal(calls.length,1);
  await assert.rejects(probe(password,async()=>Response.json({})),/challenge/);
  await assert.rejects(probe(randomBytes(24).toString("base64url"),send),/verify/);
  await assert.rejects(probe(password,async(_,options)=>options.headers.Authorization?
    Response.json({channel:"beta",platform:"web",sourceState:"clean"}):new Response(null,{status:401})),/Unexpected/);
});

test("Pages uploads require a private, fail-closed production policy before static files are sent",async()=>{
  const config={fail_open:false,env_vars:{ERAFIELD_PLAY_PASSWORD:{type:"secret_text"},ERAFIELD_PLAY_PROVIDERS:{type:"plain_text",value:"restricted"},ERAFIELD_BROWSER_BRIDGE_SECRET:{type:"secret_text"}}};
  const check=(production,branch="main")=>checkPagesPolicy({CLOUDFLARE_ACCOUNT_ID:"c".repeat(32),CLOUDFLARE_API_TOKEN:"fixture"},async(url,options)=>{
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
});

test("deployment also checks the protected game shell, aliases and exact first map range",async t=>{
  const site=fs.mkdtempSync(path.join(os.tmpdir(),"ef-play-check-"));
  t.after(()=>fs.rmSync(site,{recursive:true,force:true}));
  fs.mkdirSync(path.join(site,"play/assets"),{recursive:true});
  const html="<html>game</html>",map=randomBytes(32768);
  fs.writeFileSync(path.join(site,"play/index.html"),html);
  fs.writeFileSync(path.join(site,"play/assets/regions.pmtiles"),map);
  const check=async fault=>{
    const env={ERAFIELD_PLAY_PROVIDERS:fault==="offline"?"offline":"restricted",ERAFIELD_PLAY_PASSWORD:password,ASSETS:{async fetch(req){
      assert(!req.headers.has("authorization"));
      if(new URL(req.url).pathname==="/play/")return new Response(fault==="shell"?"landing":html,{headers:{"Content-Type":"text/html"}});
      assert.equal(req.headers.get("Range"),"bytes=0-16383");
      return new Response(fault==="bytes"?map.subarray(1,16385):map.subarray(0,16384),{
        status:fault==="range"?200:206,headers:{"Content-Range":"bytes 0-16383/"+(fault==="length"?32769:32768)}});
    }}};
    return checkGameDelivery(site,password,async(url,options)=>{
      if(url.endsWith("/play-services/session")&&options.method==="POST"){
        assert.equal(options.headers.Authorization,auth().Authorization);
        return Response.json({phase:fault==="api"?"unavailable":"signed_out"},{status:401,headers:{"Cache-Control":"no-store"}});
      }
      if(fault==="public"&&url.endsWith("/logo.png"))return new Response("logo");
      return gate.fetch(new Request(url,options),env);
    });
  };
  await check();
  for(const fault of ["public","shell","bytes","range","length","offline","api"])await assert.rejects(check(fault),/challenge|response|bytes/);
});
