import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createHash} from "node:crypto";
import test from "node:test";
import {ACCEPTANCE_PREFIX,ACCEPTANCE_STATUS,acceptanceLookup} from "./erafieldProviderAcceptance.js";
import {createPrivateNetworkPolicy,loadPrivateNetworkPolicy,ORIGIN,RECORD} from "./erafieldNetworkPolicy.js";

const endpoint = "https://api.example.test/v1/chat/completions";
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
function fixture(t,overrides={}) {
  const dataDir = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),"erafield-provider-fixture-"));
  t.after(()=>fs.rmSync(dataDir,{recursive:true,force:true}));
  const record={status:ACCEPTANCE_STATUS,version:1,scopeId:"a".repeat(32),reviewedBy:"Synthetic fixture",evidence:"No real provider authorized",
    endpoint,model:"qa-model",expiresAt:"2099-01-01T00:00:00.000Z",maxRequests:2,maxRequestBytes:4096,maxOutputTokens:128,...overrides};
  const file=path.join(dataDir,RECORD),scope=path.join(dataDir,ACCEPTANCE_PREFIX+record.scopeId),slots=path.join(scope,"reservations");
  fs.mkdirSync(slots,{recursive:true});
  const save=(value=record)=>{
    const bytes=Buffer.from(JSON.stringify(value)+"\n");
    fs.writeFileSync(file,bytes);
    fs.writeFileSync(path.join(scope,"scope.json"),JSON.stringify({scopeId:record.scopeId,recordSha256:sha(bytes)}));
    return bytes;
  };
  const bytes=save();
  const load=()=>loadPrivateNetworkPolicy(dataDir);
  return {dataDir,record,file,scope,slots,save,bytes,load};
}
const payload={model:"qa-model",messages:[{role:"user",content:"synthetic prompt"}],max_tokens:64,stream:true};
const request=(changes={})=>{
  const data={url:endpoint,method:"POST",headers:{Authorization:"Bearer qa-fixture-not-a-key","Content-Type":"application/json"},payload,...changes};
  return {...data,body:JSON.stringify(data.payload)};
};
const renderer=(url,method="POST",resourceType="xhr")=>({url,method,resourceType});

import {generationHeaders,forgetCommandCodeThread} from "../src/Game/AI/commandCodeSession.js";

test("Command Code scopes opaque generation IDs by conversation and destination", t=>{
  const base="https://api.commandcode.ai/provider/v1",url=base+"/chat/completions";
  const name="CommandCode-Session-Id",headers=request().headers,thread=["advisor","chief"];
  const first=generationHeaders("campaign",thread);
  const id=first(url,headers)[name];
  assert.match(id,/^[a-f0-9-]{36}$/);
  for(const path of ["chat/completions","messages","responses"])assert.equal(first(base+"/"+path,headers)[name],id);
  assert.equal(generationHeaders("campaign",[...thread])(url,headers)[name],id);
  assert.notEqual(generationHeaders("other",thread)(url,headers)[name],id);
  assert.notEqual(generationHeaders("campaign",["diplomacy","chief"])(url,headers)[name],id);
  assert.notEqual(generationHeaders()(url,headers)[name],generationHeaders()(url,headers)[name]);
  forgetCommandCodeThread("campaign",thread);
  assert.notEqual(generationHeaders("campaign",thread)(url,headers)[name],id);
  for(const other of [base+"/models",endpoint,url.replace("https:","http:"),url.replace(".ai/",".ai.invalid/"),url.replace(".ai/",".ai:8443/")])
    assert.equal(first(other,headers),headers);
  assert.equal(headers[name],undefined);
  const p=fixture(t,{endpoint:url}).load().providerAcceptance;
  for(const bad of ["","fake",id+"\n",id+" extra"])assert.throws(()=>p.reserve(request({url,headers:{...headers,[name]:bad}})),/headers/);
  assert.throws(()=>fixture(t).load().providerAcceptance.reserve(request({headers:first(url,headers)})),/headers/);
  p.reserve(request({url,headers:first(url,headers)}));
});

test("bounded acceptance is an exact endpoint and model, with relay-only renderer policy",t=>{
  const f=fixture(t),p=f.load();
  assert.ok(p.providerAcceptance);
  assert.equal(p.allowsProvider(endpoint,"POST"),true);
  for(const [url,method] of [[endpoint,"GET"],[endpoint,"OPTIONS"],[endpoint+"?key=fixture","POST"],
    [endpoint+"#fragment","POST"],["https://api.example.test/v1/models","GET"],["https://api.example.test/v2/chat/completions","POST"],
    ["https://other.example.test/v1/chat/completions","POST"],["http://api.example.test/v1/chat/completions","POST"]]) {
    assert.equal(p.allowsProvider(url,method),false,url+" "+method);
  }
  for(const method of ["GET","POST","OPTIONS"])assert.equal(p.allowsRendererRequest(renderer(endpoint,method)),false);
  assert.equal(p.allowsRendererRequest(renderer(ORIGIN+"/api/ai/relay")),true);
  assert.match(p.csp,/connect-src 'self' blob: data:;/);
  assert.doesNotMatch(p.csp,/api\.example\.test/);
  assert.equal(fs.readdirSync(f.slots).length,0);
});

test("reservations persist across policy reload, count attempts and contain no prompt or credential",t=>{
  const f=fixture(t),p=f.load();
  p.providerAcceptance.reserve(request());
  const first=fs.readFileSync(path.join(f.slots,"0001.json"),"utf8");
  assert.deepEqual(Object.keys(JSON.parse(first)).sort(),["index","outputCap","requestBytes","reservedAt"]);
  assert.equal(JSON.parse(first).requestBytes,Buffer.byteLength(JSON.stringify(payload)));
  assert.equal(JSON.parse(first).outputCap,64);
  assert.doesNotMatch(first,/qa-fixture-not-a-key|synthetic prompt|qa-model/);
  // No transport completion is required to consume an attempt.
  const second=f.load();
  const {max_tokens,...rest}=payload;
  second.providerAcceptance.reserve(request({payload:{...rest,max_completion_tokens:max_tokens}}));
  assert.deepEqual(fs.readdirSync(f.slots).sort(),["0001.json","0002.json"]);
  assert.throws(()=>f.load().providerAcceptance.reserve(request()),/budget is exhausted/);
  assert.equal(fs.readFileSync(path.join(f.slots,"0001.json"),"utf8"),first);
});

test("invalid method, model, missing or excessive cap, variants, custom fields and credentials do not consume a slot",t=>{
  const f=fixture(t),p=f.load().providerAcceptance;
  const cases=[
    request({url:endpoint+"?token=fixture"}),request({method:"GET"}),
    request({payload:{...payload,model:"other"}}),
    request({payload:{model:payload.model,messages:payload.messages}}),
    request({payload:{...payload,max_tokens:0}}),request({payload:{...payload,max_tokens:129}}),
    request({payload:{...payload,max_tokens:1.2}}),request({payload:{...payload,max_tokens:"64"}}),
    request({payload:{...payload,max_completion_tokens:64}}),request({payload:{...payload,n:2}}),
    request({payload:{...payload,best_of:2}}),request({payload:{...payload,service_tier:"priority"}}),
    request({payload:{...payload,tools:[{type:"web_search"}]}}),
    request({payload:{...payload,messages:[{role:"user",content:[{type:"image_url",image_url:{url:"https://other.example.test/image"}}]}]}}),
    request({payload:{...payload,response_format:{type:"custom"}}}),
    request({payload:{...payload,tool_choice:{type:"remote"}}}),
    request({payload:{...payload,stream_options:{include_usage:true,unexpected:true}}}),
    request({payload:{...payload,messages:[{role:"user",content:"x".repeat(4096)}]}}),
    request({headers:{}}),request({headers:{Authorization:"Bearer qa\r\nextra"}}),
    request({headers:{Authorization:"Bearer qa",authorization:"Bearer another"}}),
    request({headers:{Authorization:"Bearer qa",Host:"other.example.test"}}),
    request({headers:{Authorization:"Bearer qa","Content-Type":"text/plain"}}),
  ];
  for(const input of cases)assert.throws(()=>p.reserve(input));
  assert.deepEqual(fs.readdirSync(f.slots),[]);
  p.reserve(request({payload:{...payload,tools:[{type:"function",function:{name:"submit",parameters:{type:"object"}}}],tool_choice:"required",stream_options:{include_usage:true}}}));
  assert.deepEqual(fs.readdirSync(f.slots),["0001.json"]);
});

test("expiry rechecked immediately before reservation, including after boot",t=>{
  const f=fixture(t,{expiresAt:"2026-12-06T00:00:00.000Z"});
  let now=Date.parse("2026-12-05T23:59:59.999Z");
  const p=createPrivateNetworkPolicy(f.record,{dataDir:f.dataDir,recordFile:f.file,recordBytes:f.bytes,clock:()=>now});
  assert.equal(p.allowsProvider(endpoint,"POST"),true);
  now++;
  assert.equal(p.allowsProvider(endpoint,"POST"),false);
  assert.throws(()=>p.providerAcceptance.reserve(request()),/unavailable/);
  assert.deepEqual(fs.readdirSync(f.slots),[]);
});

test("malformed or changed scope and missing, torn or out-of-sequence journal fail closed",t=>{
  const f=fixture(t),p=f.load().providerAcceptance;
  p.reserve(request());
  const first=path.join(f.slots,"0001.json");
  const old=fs.readFileSync(first);
  fs.writeFileSync(first,"{");
  assert.throws(f.load);
  assert.throws(()=>p.reserve(request()));
  fs.writeFileSync(first,old);
  fs.writeFileSync(path.join(f.slots,"0003.json"),old);
  assert.throws(f.load,/journal sequence/);
  fs.unlinkSync(path.join(f.slots,"0003.json"));
  fs.writeFileSync(f.file,JSON.stringify({...f.record,maxRequests:3}));
  assert.throws(()=>p.reserve(request()),/record changed/);
  assert.throws(f.load,/scope changed/);
  f.save();
  fs.unlinkSync(path.join(f.scope,"scope.json"));
  assert.throws(f.load);
  assert.throws(()=>p.reserve(request()));
});

test("invalid review fields and endpoint patterns cannot select bounded acceptance",t=>{
  const f=fixture(t);
  for(const change of [{version:2},{scopeId:"../wrong"},{maxRequests:0},{maxRequests:101},{maxRequestBytes:2097153},
    {maxOutputTokens:65537},{expiresAt:"tomorrow"},{reviewedBy:""},{evidence:""},{model:""},{apiKey:"not permitted"},
    {endpoint:"http://api.example.test/v1/chat/completions"},{endpoint:"https://127.0.0.1/v1/chat/completions"},
    {endpoint:"https://localhost/v1/chat/completions"},{endpoint:"https://api.example.test:8443/v1/chat/completions"},
    {endpoint:"https://api.example.test/v1/models"},{endpoint:endpoint+"?key=fixture"},
    {endpoint:"https://github.com/v1/chat/completions"},{endpoint:"https://openhistoria.com/v1/chat/completions"},
    {endpoint:"https://user:pass@api.example.test/v1/chat/completions"}]) {
    const record={...f.record,...change};
    f.save(record);
    assert.throws(f.load,undefined,JSON.stringify(change));
  }
  f.save();assert.ok(f.load().providerAcceptance);
});

test("bounded relay DNS checks all actual public IPv4 answers and refuses local or special ranges without a lookup call in tests",async()=>{
  const run=(answer,family=4,error=null)=>new Promise(resolve=>{
    const checked=acceptanceLookup((name,options,callback)=>{
      assert.equal(name,"api.example.test");assert.equal(options.family,4);
      callback(error,answer,family);
    });
    checked("api.example.test",{all:Array.isArray(answer)},(error,address,family)=>resolve({error,address,family}));
  });
  assert.equal((await run("8.8.8.8")).address,"8.8.8.8");
  assert.equal((await run([{address:"8.8.8.8",family:4},{address:"1.1.1.1",family:4}])).error,null);
  for(const ip of ["0.0.0.0","10.0.0.1","100.64.1.1","127.0.0.1","169.254.169.254","172.16.0.1","192.0.0.1","192.0.2.1","192.168.1.1","198.18.0.1","198.51.100.1","203.0.113.1","224.0.0.1","255.255.255.255","::1","::ffff:127.0.0.1"])
    assert.ok((await run(ip)).error,ip);
  assert.ok((await run([{address:"8.8.8.8",family:4},{address:"127.0.0.1",family:4}])).error);
  assert.ok((await run([])).error);
  const dns=new Error("fixture DNS failure");assert.equal((await run(null,4,dns)).error,dns);
});

test("actual relay reserves before transport, selects constrained TLS/DNS, and private compatible renderer never tries direct first",()=>{
  const server=fs.readFileSync(new URL("./server.js",import.meta.url),"utf8");
  const source=fs.readFileSync(new URL("../src/Game/AI/main.jsx",import.meta.url),"utf8");
  const scope=server.slice(server.indexOf('app.post("/api/ai/relay"'),server.indexOf("// --- The Agent queue"));
  assert.ok(scope.indexOf("!erafieldNetworkPolicy.allowsProvider(target, method)")<scope.indexOf("reviewedProvider.reserve("));
  assert.ok(scope.indexOf("reviewedProvider.reserve(")<scope.indexOf("relayTransport(target).request("));
  assert.match(scope,/lookup: reviewedProvider \? reviewedLookup : relayLookup/);
  assert.match(scope,/family: 4, agent: false, rejectUnauthorized: true/);
  const route=source.slice(source.indexOf("async function providerFetch"),source.indexOf('return await send("direct"'));
  assert.match(route,/const privateDesktop = import\.meta\.env\.VITE_ERAFIELD_PRIVATE_DESKTOP/);
  assert.match(route,/if \(privateDesktop === true \|\| privateDesktop === "1"\)/);
  assert.match(route,/window\.location\.origin !== "http:\/\/127\.0\.0\.1:4180"/);
  assert.match(route,/return send\("relay", \(\) => relayFetch\(url, options\)\)/);
});

test("bounded multi-model set selects exact endpoint and model, with independent durable reservations",t=>{
 const f=fixture(t),scope=(id,ep,model,maxRequests)=>({...f.record,scopeId:id.repeat(32),endpoint:ep,model,maxRequests});
 const records=[scope("a",endpoint,"time-skip",2),scope("b","https://second.example.test/v1/chat/completions","default",1),scope("c","https://second.example.test/v1/chat/completions","diplomacy",3)];
 const set={status:"approved-private-provider-acceptance-set",version:2,scopes:records};
 const provision=(value=set)=>{
   const bytes=Buffer.from(JSON.stringify(value)+"\n");fs.writeFileSync(f.file,bytes);
   for(const r of records){const dir=path.join(f.dataDir,ACCEPTANCE_PREFIX+r.scopeId);fs.mkdirSync(path.join(dir,"reservations"),{recursive:true});fs.writeFileSync(path.join(dir,"scope.json"),JSON.stringify({scopeId:r.scopeId,recordSha256:sha(bytes)}));}
   return bytes;
 };
 const call=r=>request({url:r.endpoint,payload:{...payload,model:r.model}});
 const count=r=>fs.readdirSync(path.join(f.dataDir,ACCEPTANCE_PREFIX+r.scopeId,"reservations")).length;
 provision();const p=f.load();assert.ok(p.providerAcceptance);
 for(const r of records){assert.equal(p.allowsProvider(r.endpoint,"POST"),true);assert.equal(p.allowsProvider(r.endpoint,"GET"),false);assert.equal(p.allowsRendererRequest(renderer(r.endpoint)),false);}
 assert.match(p.csp,/connect-src 'self' blob: data:;/);
 assert.throws(()=>p.providerAcceptance.reserve(request({url:records[0].endpoint,payload:{...payload,model:records[1].model}})),/outside/);
 assert.throws(()=>p.providerAcceptance.reserve(request({url:records[1].endpoint,payload:{...payload,model:"unapproved"}})),/outside/);
 assert.deepEqual(records.map(count),[0,0,0]);
 p.providerAcceptance.reserve(call(records[1]));
 assert.throws(()=>f.load().providerAcceptance.reserve(call(records[1])),/budget is exhausted/);
 f.load().providerAcceptance.reserve(call(records[0]));f.load().providerAcceptance.reserve(call(records[2]));
 assert.deepEqual(records.map(count),[1,1,1]);
 const expired={...set,scopes:records.map((r,i)=>i===0?{...r,expiresAt:"2000-01-01T00:00:00.000Z"}:r)};
 provision(expired);const next=f.load();
 assert.equal(next.allowsProvider(records[0].endpoint,"POST"),false);
 assert.throws(()=>next.providerAcceptance.reserve(call(records[0])),/unavailable/);
 next.providerAcceptance.reserve(call(records[2]));assert.deepEqual(records.map(count),[1,1,2]);
 const badSets=[{...set,version:1},{...set,origins:[endpoint]},{...set,scopes:[records[0],records[0]]},
   {...set,scopes:[records[0],{...records[1],scopeId:records[0].scopeId}]},
   {...set,scopes:[records[0],{...records[1],endpoint:records[0].endpoint,model:records[0].model}]},
   {...set,scopes:[{...records[0],maxRequests:100},records[1]]},{...set,scopes:[records[0]]}];
 for(const invalid of badSets){provision(invalid);assert.throws(f.load);}
 provision();const stable=f.load();fs.writeFileSync(f.file,JSON.stringify({...set,scopes:records.map((r,i)=>i===0?{...r,maxOutputTokens:64}:r)}));
 assert.throws(()=>stable.providerAcceptance.reserve(call(records[2])),/record changed/);
 assert.deepEqual(records.map(count),[1,1,2]);
});
