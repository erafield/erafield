import test from "node:test";
import assert from "node:assert/strict";
import {once} from "node:events";
import {randomUUID,randomBytes} from "node:crypto";
import {buildSync} from "esbuild";
import vm from "node:vm";
import {createPlayGate,playPolicy} from "../scripts/erafield-play-gate.mjs";
import {releaseBrowserBuild} from "../scripts/erafield-web-release.mjs";
import {createBrowserReleaseServer} from "../community-services/browser/release.mjs";

const origin="https://erafield.net", gateway="https://browser-gateway.erafield.net";
const sourceCommit="a".repeat(40);
const identity={schemaVersion:1,gameVersion:"1.0.0",channel:"stable",stage:"stable",platform:"web",build:"1",
  sourceCommit,baseCommit:sourceCommit,sourceState:"clean"};
const password=randomBytes(24).toString("base64url"), bridge=randomBytes(32).toString("hex");
const auth={Authorization:"Basic "+btoa("admin:"+password)};
const jsonHeaders={...auth,Origin:origin,"X-Erafield-Web":"1","Sec-Fetch-Site":"same-origin","Content-Type":"application/json"};
const call=(url,headers=jsonHeaders,body={})=>new Request(origin+"/play-services/"+url,{method:"POST",headers,body:JSON.stringify(body)});
const config=(build=identity)=>({ERAFIELD_PLAY_PROVIDERS:"restricted",ERAFIELD_PLAY_PASSWORD:password,ERAFIELD_BROWSER_BRIDGE_SECRET:bridge,
  ASSETS:{async fetch(req){
    assert.equal(req.url,origin+"/play/assets/erafield-build.json");
    assert.deepEqual([...req.headers],[]);
    return Response.json(build);
  }}});

test("only reviewed clean stable renderer can enable release connections",()=>{
  const env={ERAFIELD_BROWSER_RELEASE_COMMIT:sourceCommit,ERAFIELD_PLAY_PROVIDERS:"restricted"};
  assert.equal(releaseBrowserBuild(identity,"web",env),true);
  assert.equal(releaseBrowserBuild(identity,"web",{}),false);
  for (const change of [{sourceState:"modified"},{stage:"beta",channel:"beta"},{platform:"desktop"},{baseCommit:"0".repeat(40)}])
    assert.throws(()=>releaseBrowserBuild({...identity,...change},"web",env));
  for (const change of [{ERAFIELD_PLAY_PROVIDERS:"direct"},{ERAFIELD_CONNECTED_PREVIEW:"1"},{ERAFIELD_BROWSER_RELEASE_COMMIT:"b".repeat(40)}])
    assert.throws(()=>releaseBrowserBuild(identity,"web",{...env,...change}));
  const bundle=buildSync({stdin:{contents:'export {CONNECTED_WEB} from "./src/runtime/privateBuild.js";export {playEndpointAllowed} from "./src/runtime/web/playProviders.js";',resolveDir:process.cwd()},
    bundle:true,format:"iife",globalName:"game",write:false,platform:"browser",define:{"import.meta.env":JSON.stringify({
      VITE_ERAFIELD_PRIVATE_WEB:true,VITE_ERAFIELD_CONNECTED_RELEASE:true})}}).outputFiles[0].text;
  for (const host of [origin,"https://staging.erafield.net","http://127.0.0.1:4179","https://erafield.pages.dev"]){
    const game=vm.runInNewContext(bundle+";game",{URL,location:{origin:host}});
    assert.equal(game.CONNECTED_WEB,host===origin);
    if(game.CONNECTED_WEB){
      assert.ok(game.playEndpointAllowed("gemini"));
      assert.ok(game.playEndpointAllowed("openai-compatible","https://api.commandcode.ai/provider/v1"));
      assert.ok(game.playEndpointAllowed("openai-compatible","https://custom.example/v1"));
      assert.ok(game.playEndpointAllowed("openai-compatible","http://localhost:11434/v1"));
      assert.equal(game.playEndpointAllowed("openai-compatible","http://custom.example/v1"),false);
    }
  }
  assert.doesNotMatch(playPolicy("restricted"),/https: http:/);
});

test("the private challenge covers service routes and service errors never enter the static fallback",async()=>{
  let sends=0;
  const gate=createPlayGate(async()=>{sends++;return new Response(null,{status:404})});
  for(const path of ["/play-services/callback","/v1/workshop","/play-services/session"]){
    assert.equal((await gate.fetch(new Request(origin+path),config())).status,401);
    assert.equal((await gate.fetch(new Request("https://erafield.pages.dev"+path,{headers:auth}),config())).status,404);
  }
  for(const change of [{Origin:"https://other.invalid"},{"Sec-Fetch-Site":"cross-site"},{"X-Erafield-Web":"0"}])
    assert.equal((await gate.fetch(call("session",{...jsonHeaders,...change}),config())).status,403);
  for(const change of [{sourceState:"modified"},{channel:"beta"},{baseCommit:"1".repeat(40)}])
    assert.equal((await gate.fetch(call("session"),config({...identity,...change}))).status,503);
  assert.equal((await gate.fetch(call("session"),{...config(),ERAFIELD_BROWSER_BRIDGE_SECRET:""})).status,503);
  assert.equal((await gate.fetch(call("session"),{...config(),ERAFIELD_PLAY_PROVIDERS:"direct"})).status,404);
  assert.equal((await gate.fetch(call("unknown"),config())).status,404);
  assert.equal(sends,0);
  for(const response of [new Response(null,{status:303,headers:{Location:origin+"/"}}),
    Response.json({},{headers:{"Set-Cookie":"unrelated=value; Secure"}})]){
    const r=await createPlayGate(async()=>response).fetch(call("session"),config());
    assert.equal(r.status,502);assert.equal(r.headers.has("set-cookie"),false);
  }
});

test("Pages to Node to account clients returns only an opaque browser session, using offline providers",async t=>{
  const accountId=randomUUID(),subject=randomUUID();
  const ok=value=>Response.json(value,{headers:{"cache-control":"no-store"}});
  const server=createBrowserReleaseServer({gameVersion:identity.gameVersion,bridgeSecret:bridge,publishableKey:"sb_publishable_offline_only",
    authRequest:async req=>{
      assert.equal(new URL(req.url).pathname,"/auth/v1/token");
      return ok({access_token:"test.bearer.only",refresh_token:"fixture",token_type:"bearer",expires_in:3600,user:{id:subject}});
    },
    request:async req=>{
      assert.equal(req.headers.has("cookie"),false);
      const path=new URL(req.url).pathname;
      if(path==="/v1/workshop")return ok({schemaVersion:1,items:[]});
      assert.equal(req.headers.get("authorization"),"Bearer test.bearer.only");
      if(path==="/v1/me/session")return ok({schemaVersion:1,accountId,emailVerified:true,profileComplete:true,mfaSatisfied:true});
      if(path==="/v1/me/profile")return ok({schemaVersion:1,phase:"complete",username:"BrowserOne"});
      if(path==="/v1/me/cloud/portable")return ok({used:0,revisions:[]});
      throw Error("Unexpected request");
    }});
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  t.after(()=>{server.closeAllConnections();server.close();});
  const forwarded=[];
  const gate=createPlayGate(async(url,init)=>{
    const u=new URL(url);
    assert.equal(u.origin,gateway);assert.equal(init.redirect,"manual");
    assert.equal(init.headers.get("x-erafield-browser-bridge"),bridge);
    assert.equal(init.headers.get("x-erafield-browser-version"),identity.gameVersion);
    for(const k of ["authorization","x-erafield-provider-key","x-forwarded-host"])assert.equal(init.headers.has(k),false);
    assert.doesNotMatch(init.headers.get("cookie")??"",/other=/);
    forwarded.push(u.pathname);
    const wire=await fetch("http://127.0.0.1:"+server.address().port+u.pathname+u.search,init);
    return new Response(wire.body,wire);
  });
  const send=req=>gate.fetch(req,config());
  assert.equal((await send(call("session"))).status,401);
  const login=await send(call("login",{...jsonHeaders,Cookie:"other=unrelated","X-Erafield-Provider-Key":"fixture",
    "X-Erafield-Browser-Bridge":"ignored","X-Erafield-Browser-Version":"ignored","X-Forwarded-Host":"invalid"},{provider:"discord"}));
  assert.equal(login.status,200);
  const target=new URL((await login.json()).location);
  const callback=new URL(target.searchParams.get("redirect_to"));
  assert.equal(callback.origin,origin);
  callback.searchParams.set("code","fixture");
  const redirect=await send(new Request(callback,{headers:{...auth,Cookie:login.headers.get("set-cookie").split(";")[0]}}));
  assert.equal(redirect.status,303);assert.equal(redirect.headers.get("location"),origin+"/play/#signed-in");
  const cookies=redirect.headers.getSetCookie();
  assert.equal(cookies.length,2);
  const Cookie=cookies.find(x=>x.startsWith("__Host-ef-session=")).split(";")[0];
  const session=await send(call("session",{...jsonHeaders,Cookie}));
  assert.equal(session.status,200);
  const view=await session.json();
  assert.equal(view.assurance.username,"BrowserOne");
  assert.doesNotMatch(JSON.stringify(view),/test\.bearer|refresh_token|access_token/);
  const history=await send(call("history",{...jsonHeaders,Cookie,"X-Erafield-Epoch":view.presentationEpoch}));
  assert.deepEqual((await history.json()).value.revisions,[]);
  const catalogue=await send(new Request(origin+"/v1/workshop?sort=new&limit=24",{headers:{...auth,Cookie}}));
  assert.equal(catalogue.status,200);
  assert.deepEqual((await catalogue.json()).items,[]);
  assert.equal(forwarded.length,6);
});
