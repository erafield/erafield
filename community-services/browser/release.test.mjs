import assert from "node:assert/strict";
import {createHash,randomUUID} from "node:crypto";
import {once} from "node:events";
import {request as httpRequest} from "node:http";
import test from "node:test";
import {gunzipSync} from "node:zlib";
import JSZip from "jszip";
import {encodeBrowserBackup} from "../../src/runtime/web/browserBackups.js";
import {createBrowserReleaseServer} from "./release.mjs";

const origin = "https://erafield.net";
const api = "https://api.erafield.net";
const provider = "https://dojiwnpjggufhpimpzmz.supabase.co";
const gameVersion = "0.2.3";
const publishableKey = "sb_publishable_offline_only";
const bridgeSecret = "7".repeat(64);
const bridge = {"x-erafield-browser-bridge":bridgeSecret,"x-erafield-browser-version":gameVersion};
const portable = "/v1/me/cloud/portable";
const ok = value=>Response.json(value,{headers:{"cache-control":"no-store"}});

async function fixture(t, options, host = "127.0.0.1") {
  const server = createBrowserReleaseServer({
    gameVersion,publishableKey,bridgeSecret,
    request:()=>assert.fail("Unexpected Community request"),authRequest:()=>assert.fail("Unexpected auth request"),...options
  });
  server.listen(0,host);
  await once(server,"listening");
  t.after(()=>new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve())));
  return (path,{method="GET",headers={},body}={})=>new Promise((resolve,reject)=>{
    const req = httpRequest({host,port:server.address().port,path,method,agent:false,headers:{Host:"release-bridge.internal",...bridge,...headers}},res=>{
      const chunks = [];
      res.on("data",chunk=>chunks.push(chunk));
      res.on("error",reject);
      res.on("end",()=>{
        const bytes = Buffer.concat(chunks);
        resolve({status:res.statusCode,headers:res.headers,bytes,json:()=>JSON.parse(bytes)});
      });
    });
    req.on("error",reject);
    req.end(body);
  });
}

function send(wire,action,input={},headers={}) {
  const zip = Buffer.isBuffer(input);
  const body = zip ? input : Buffer.from(JSON.stringify(input));
  return wire("/play-services/"+action,{method:"POST",body,headers:{
    origin,"sec-fetch-site":"same-origin","x-erafield-web":"1",
    "content-type":zip?"application/zip":"application/json","content-length":String(body.length),...headers
  }});
}

async function begin(wire, name) {
  const start = await send(wire,"login",{provider:name});
  assert.equal(start.status,200);
  const location = new URL(start.json().location);
  assert.equal(location.origin,provider);
  assert.equal(location.pathname,"/auth/v1/authorize");
  assert.equal(location.searchParams.get("provider"),name);
  assert.match(location.searchParams.get("code_challenge_method"),/^s256$/i);
  assert.equal(location.searchParams.has("code_verifier"),false);
  const callback = new URL(location.searchParams.get("redirect_to"));
  assert.equal(callback.origin,origin);
  assert.equal(callback.pathname,"/play-services/callback");
  assert.match(callback.searchParams.get("state"),/^[a-f0-9]{64}$/);
  assert.match(start.headers["set-cookie"][0],/^__Host-ef-login=[a-f0-9]{64}; Max-Age=300; Path=\/; HttpOnly; Secure; SameSite=Lax$/);
  const cookie = start.headers["set-cookie"][0].split(";")[0];
  return {callback,cookie,challenge:location.searchParams.get("code_challenge")};
}

test("release entry rejects missing configuration and invalid bridge requests",async t=>{
  const valid = {gameVersion,publishableKey,bridgeSecret};
  for (const invalid of [{bridgeSecret:undefined},{bridgeSecret:"A".repeat(64)},{bridgeSecret:bridgeSecret+"\n"},
    {gameVersion:""},{gameVersion:gameVersion+"\n"},{publishableKey:"sb_secret_offline"}])
    assert.throws(()=>createBrowserReleaseServer({...valid,...invalid}),/Invalid browser/);
  const wire = await fixture(t);
  for (const headers of [
    {"x-erafield-browser-bridge":""},{"x-erafield-browser-bridge":"8".repeat(64)},
    {"x-erafield-browser-bridge":[bridgeSecret,bridgeSecret]},
    {"x-erafield-browser-version":""},{"x-erafield-browser-version":"0.2.2"},
    {"x-erafield-browser-version":[gameVersion,gameVersion]},
    {origin:"https://staging.erafield.net"},{"sec-fetch-site":"cross-site"},{"x-erafield-web":"0"}
  ]) assert.equal((await send(wire,"session",{},headers)).status,403);
  assert.equal((await send(wire,"session")).status,401);
  assert.equal((await wire("/play-services/other/../callback")).status,403);
  assert.equal((await wire("/play-services/%2e%2e/v1/workshop")).status,403);
  assert.equal((await wire("/v1/me/session")).status,404);
  assert.equal((await wire("/play/")).status,404);
  const nonIpv4Loopback = await fixture(t,{},"::1");
  assert.equal((await send(nonIpv4Loopback,"session",{},{"x-forwarded-for":"127.0.0.1"})).status,403);
});

test("release bridge runs the real PKCE, account, cloud and Workshop clients with offline transports",async t=>{
  const first = {id:randomUUID(),accountId:randomUUID(),token:"fixture.first.access",name:"BrowserOne",challenge:null};
  const second = {id:randomUUID(),accountId:randomUUID(),token:"fixture.second.access",name:"BrowserTwo",challenge:null};
  const users = new Map([["first",first],["second",second]]);
  const stored = new Map();
  const authCalls = [];
  const campaignId = randomUUID(), revisionId = randomUUID();
  const name = "Release Bridge Fixture";
  const data = {actions:[],advisor:[],chat:[],events:[],game:{round:3},prompts:{},world:{}};
  const scenario = {schema:"open-historia-scenario-bundle/2",version:2,mode:"full",scenario:{id:"fixture",name},data,assets:{}};
  const bundle = {schema:"open-historia-game-bundle/1",exportedAt:"2026-12-26T00:00:00Z",
    game:{name,accentColor:"",createdAt:"",features:{},description:"",eyebrow:"",heroSubtitle:"",heroTitle:"",subtitle:"",updatedAt:""},
    data,scenarioRef:{scenarioId:scenario.scenario.id,scenarioName:name}};
  const archive = Buffer.from(await encodeBrowserBackup({bundle,scenario,snapshots:[]},campaignId,null,gameVersion));
  const sha256 = createHash("sha256").update(archive).digest("hex");
  const workshopPath = "/v1/workshop/"+randomUUID()+"/versions/"+randomUUID()+"/package";
  const workshopZip = await new JSZip().file("scenario.json",JSON.stringify(scenario)).generateAsync({type:"nodebuffer"});
  const workshopSha = createHash("sha256").update(workshopZip).digest("hex");

  const wire = await fixture(t,{
    async authRequest(req) {
      const url = new URL(req.url);
      assert.equal(url.origin,provider);
      assert.equal(req.method,"POST");
      assert.equal(req.credentials,"omit");
      assert.equal(req.redirect,"error");
      assert.equal(req.headers.get("apikey"),publishableKey);
      assert.equal(req.headers.has("cookie"),false);
      authCalls.push(url.pathname);
      if (url.pathname==="/auth/v1/logout") {
        assert.equal(url.searchParams.get("scope"),"local");
        assert.equal(req.headers.get("authorization"),"Bearer "+first.token);
        return new Response(null,{status:204});
      }
      assert.equal(url.pathname,"/auth/v1/token");
      assert.equal(url.searchParams.get("grant_type"),"pkce");
      const {auth_code,code_verifier} = await req.json();
      const user = users.get(auth_code);
      assert.ok(user);
      assert.equal(createHash("sha256").update(code_verifier).digest("base64url"),user.challenge);
      return ok({access_token:user.token,token_type:"bearer",expires_in:3600,refresh_token:"offline-refresh",user:{id:user.id}});
    },
    async request(req) {
      const url = new URL(req.url);
      assert.equal(url.origin,api);
      assert.equal(req.headers.has("cookie"),false);
      assert.equal(req.headers.has("x-erafield-browser-bridge"),false);
      assert.equal(req.headers.has("x-erafield-browser-version"),false);
      assert.equal(req.redirect,"error");
      const auth = req.headers.get("authorization");
      if (url.pathname==="/v1/workshop") {
        assert.equal(auth,null);
        return ok({schemaVersion:1,items:[]});
      }
      if (url.pathname===workshopPath) {
        assert.equal(auth,null);
        return new Response(workshopZip,{headers:{"cache-control":"no-store","content-type":"application/zip",
          "content-length":String(workshopZip.length),"x-content-sha256":workshopSha}});
      }
      const user = [...users.values()].find(user=>auth==="Bearer "+user.token);
      assert.ok(user);
      if (url.pathname==="/v1/me/session") return ok({schemaVersion:1,accountId:user.accountId,emailVerified:true,profileComplete:true,mfaSatisfied:true});
      if (url.pathname==="/v1/me/profile") return ok({schemaVersion:1,phase:"complete",username:user.name});
      if (url.pathname==="/v1/workshop/actions") {
        assert.equal(req.method,"POST");
        const {operation} = await req.json();
        assert.equal(operation,"savedScenarios");
        return ok({schemaVersion:1,operation,result:{items:[],next:null}});
      }
      if (url.pathname===portable) return ok({used:stored.get(user.accountId)?.length??0,revisions:[]});
      assert.equal(url.pathname,portable+"/"+revisionId);
      if (req.method==="PUT") {
        assert.equal(user,first);
        assert.equal(req.headers.get("content-type"),"application/zip");
        const bytes = Buffer.from(await req.arrayBuffer());
        assert.deepEqual(bytes,archive);
        stored.set(user.accountId,bytes);
        return ok({outcome:"advanced",revisionId});
      }
      assert.equal(req.method,"GET");
      const bytes = stored.get(user.accountId);
      return bytes ? new Response(bytes,{headers:{"content-type":"application/zip","x-content-sha256":sha256}}) : new Response(null,{status:404});
    }
  });

  async function login(key, oauthProvider) {
    const user = users.get(key);
    const {callback,cookie,challenge} = await begin(wire,oauthProvider);
    user.challenge = challenge;
    callback.searchParams.set("code",key);
    const path = callback.pathname + callback.search;
    const wrongState = new URL(callback);
    wrongState.searchParams.set("state","wrong");
    assert.equal((await wire(wrongState.pathname+wrongState.search,{headers:{cookie}})).headers.location,origin+"/play/#login-failed");
    const result = await wire(path,{headers:{cookie,"sec-fetch-site":"cross-site"}});
    assert.equal(result.status,303);
    assert.equal(result.headers.location,origin+"/play/#signed-in");
    const [reset,session] = result.headers["set-cookie"];
    assert.match(reset,/^__Host-ef-login=; Max-Age=0;/);
    assert.match(session,/^__Host-ef-session=[a-f0-9]{64}; Max-Age=28800; Path=\/; HttpOnly; Secure; SameSite=Strict$/);
    assert.equal((await wire(path,{headers:{cookie}})).headers.location,origin+"/play/#login-failed");
    const sessionCookie = session.split(";")[0];
    const present = await send(wire,"session",{},{cookie:sessionCookie});
    assert.equal(present.status,200);
    const {assurance,presentationEpoch} = present.json();
    assert.equal(assurance.username,user.name);
    assert.match(presentationEpoch,/^[a-f0-9]{32}$/);
    assert.equal(present.bytes.includes(user.token),false);
    assert.equal(present.bytes.includes(user.accountId),false);
    return {epoch:presentationEpoch,send:(action,input,headers)=>send(wire,action,input,{cookie:sessionCookie,"x-erafield-epoch":presentationEpoch,...headers})};
  }

  const a = await login("first","discord"), b = await login("second","google");
  const upload = await a.send("backup/"+revisionId,archive);
  assert.deepEqual(upload.json(),{phase:"uploaded",value:{revisionId,outcome:"advanced"}});
  assert.equal((await a.send("history")).json().value.used,archive.length);
  assert.equal((await b.send("history")).json().value.used,0);
  assert.equal((await b.send("restore",{id:revisionId,sha256})).status,404);
  assert.equal((await b.send("history",{},{"x-erafield-epoch":a.epoch})).status,409);
  const restore = await a.send("restore",{id:revisionId,sha256},{"accept-encoding":"gzip"});
  assert.equal(restore.status,200);
  assert.equal(restore.headers["content-encoding"],"gzip");
  const restored = JSON.parse(gunzipSync(restore.bytes));
  assert.equal(restored.phase,"downloaded");
  assert.equal(restored.value.manifest.campaignId,campaignId);
  assert.deepEqual(await a.send("workshop",{operation:"savedScenarios",afterId:null,limit:10}).then(result=>result.json()),{phase:"accepted",value:{items:[],next:null}});
  assert.deepEqual((await wire("/v1/workshop",{headers:{authorization:"discard",cookie:"private=discard"}})).json(),{schemaVersion:1,items:[]});
  const download = await wire(workshopPath,{headers:{"x-erafield-install":"1"}});
  assert.equal(download.status,200);
  assert.equal(download.headers["x-erafield-inspected"],"ordinary-workshop");
  assert.equal(download.headers["x-content-sha256"],workshopSha);
  assert.deepEqual(download.bytes,workshopZip);
  assert.equal((await a.send("logout")).status,200);
  assert.equal((await a.send("session")).status,401);
  assert.equal((await b.send("session")).status,200);
  assert.deepEqual(authCalls,["/auth/v1/token","/auth/v1/token","/auth/v1/logout"]);
});

test("redirect responses from pinned service transports fail closed",async t=>{
  const reject = ()=>new Response(null,{status:302,headers:{Location:"https://wrong.example/"}});
  const wire = await fixture(t,{request:reject,authRequest:reject});
  const {callback,cookie} = await begin(wire,"google");
  callback.searchParams.set("code","offline");
  const result = await wire(callback.pathname+callback.search,{headers:{cookie}});
  assert.equal(result.headers.location,origin+"/play/#login-failed");
  assert.equal(result.headers["set-cookie"].length,1);
  const catalogue = await wire("/v1/workshop");
  assert.equal(catalogue.status,503);
  assert.equal(catalogue.headers.location,undefined);
});
