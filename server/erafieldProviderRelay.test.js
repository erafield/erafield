import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createHash} from "node:crypto";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {fileURLToPath} from "node:url";
import test from "node:test";
import {ACCEPTANCE_PREFIX,ACCEPTANCE_STATUS} from "./erafieldProviderAcceptance.js";
import {ORIGIN,RECORD} from "./erafieldNetworkPolicy.js";

const root=fileURLToPath(new URL("../",import.meta.url));
const endpoint="https://qa.invalid/v1/chat/completions";
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
// Explicit standalone test: the private native listener is intentionally fixed
// to 4180. Never run this concurrently with an owner or packed QA session.
const enabled=process.env.ERAFIELD_PROVIDER_RELAY_QA==="1";
const childCode=[
'import assert from "node:assert/strict";',
'import fs from "node:fs";import path from "node:path";',
'import net from "node:net";import http from "node:http";import https from "node:https";import dgram from "node:dgram";import dns from "node:dns";',
'import cp from "node:child_process";import {syncBuiltinESMExports} from "node:module";import {EventEmitter,once} from "node:events";import {PassThrough} from "node:stream";',
'if(!process.send||process.env.OH_CHANNEL!=="erafield"||process.env.OH_HOST!=="127.0.0.1"||process.env.PORT!=="4180")throw Error("Not a disposable provider QA process");',
'let denied=0;const calls=[];const refuse=()=>{denied++;throw Error("External transport forbidden in synthetic provider QA")};',
'globalThis.fetch=refuse;net.Socket.prototype.connect=refuse;http.request=refuse;http.get=refuse;https.get=refuse;dgram.createSocket=refuse;',
'for(const k of ["spawn","spawnSync","exec","execFile","execSync","execFileSync","fork"])cp[k]=refuse;',
'dns.lookup=(host,options,callback)=>{if(host==="127.0.0.1"){callback(null,options.all?[{address:host,family:4}]:host,4);return;}assert.equal(host,"qa.invalid");assert.equal(options.family,4);callback(null,options.all?[{address:"8.8.8.8",family:4}]:"8.8.8.8",4)};',
'https.request=(target,options,callback)=>{',
' assert.equal(target.href,"https://qa.invalid/v1/chat/completions");assert.equal(options.method,"POST");assert.equal(options.family,4);assert.equal(options.agent,false);assert.equal(options.rejectUnauthorized,true);',
' assert.equal(options.headers.authorization,"Bearer qa-fixture-not-a-key");',
' const slots=path.join(process.env.OH_DATA_DIR,"erafield-provider-acceptance-"+"b".repeat(32),"reservations");',
' const index=fs.readdirSync(slots).length;const row=JSON.parse(fs.readFileSync(path.join(slots,String(index).padStart(4,"0")+".json"),"utf8"));assert.equal(row.index,index);',
' const request=new EventEmitter();request.end=body=>{',
'  const payload=JSON.parse(body);assert.equal(payload.model,"qa-model");assert.equal(payload.max_tokens,64);assert.equal(row.requestBytes,Buffer.byteLength(body));assert.equal(row.outputCap,64);',
'  calls.push({index,requestBytes:row.requestBytes,outputCap:row.outputCap});',
'  setImmediate(()=>options.lookup(target.hostname,{all:true},(error,addresses)=>{',
'   assert.ifError(error);assert.deepEqual(addresses,[{address:"8.8.8.8",family:4}]);',
'   if(index===2){request.emit("error",Object.assign(Error("Synthetic connection refusal"),{code:"ECONNRESET"}));return;}',
'   const response=new PassThrough();response.headers={"content-type":"application/json"};response.statusCode=200;response.complete=false;',
'   callback(response);setImmediate(()=>{response.complete=true;response.end(JSON.stringify({synthetic:true,index}))});',
'  }));',
' };return request;',
'};',
'syncBuiltinESMExports();',
'const {httpServer}=await import("./server/server.js");if(!httpServer.listening)await once(httpServer,"listening");',
'process.send({address:httpServer.address()});',
'process.on("message",m=>{if(m!=="stop")return;httpServer.closeAllConnections();httpServer.close(()=>process.send({denied,calls},()=>process.exit(denied?1:0)))});',
].join("\n");

function message(child,timeout=20000) {
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>finish(new Error("Native provider QA child response timeout")),timeout);
    const receive=value=>finish(null,value),exit=code=>finish(new Error("Native provider QA child exited: "+code)),error=e=>finish(e);
    function finish(err,value){clearTimeout(timer);child.off("message",receive);child.off("exit",exit);child.off("error",error);if(err)reject(err);else resolve(value);}
    child.once("message",receive);child.once("exit",exit);child.once("error",error);
  });
}
async function start(t,env) {
  const child=spawn(process.execPath,["--input-type=module","-e",childCode],{cwd:root,env,stdio:["ignore","pipe","pipe","ipc"],windowsHide:true});
  const exited=once(child,"exit");
  t.after(async()=>{if(child.exitCode===null&&child.signalCode===null){child.kill();await exited;}});
  child.stdout.on("data",b=>process.stdout.write(b));child.stderr.on("data",b=>process.stderr.write(b));
  const ready=await message(child);
  assert.deepEqual(ready.address,{address:"127.0.0.1",family:"IPv4",port:4180});
  return async()=>{const reply=message(child);child.send("stop");const receipt=await reply;assert.deepEqual(await exited,[0,null]);return receipt;};
}
const payload={model:"qa-model",messages:[{role:"user",content:"synthetic prompt"}],max_tokens:64};
const relayBody=overrides=>({url:endpoint,method:"POST",headers:{Authorization:"Bearer qa-fixture-not-a-key","Content-Type":"application/json"},payload,...overrides});
async function relay(overrides,status){
  const res=await fetch(ORIGIN+"/api/ai/relay",{method:"POST",headers:{"Content-Type":"application/json",Origin:ORIGIN},
    body:JSON.stringify(relayBody(overrides)),redirect:"error",signal:AbortSignal.timeout(10000)});
  const body=await res.json();
  assert.equal(res.status,status,JSON.stringify(body));return {res,body};
}

test("actual private HTTP relay: bounded attempts survive restart, no external transport",{
  skip:enabled?false:"requires an explicitly isolated private listener on port 4180",
  timeout:90000,
},async t=>{
  // Do not probe by connecting to someone else's running application.
  const net=await import("node:net");
  const probe=net.createServer();
  await new Promise((resolve,reject)=>{probe.once("error",reject);probe.listen(4180,"127.0.0.1",resolve)});
  await new Promise(resolve=>probe.close(resolve));
  const dir=fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),"erafield-provider-native-qa-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const data=path.join(dir,"data"),assets=path.join(dir,"assets");fs.mkdirSync(data);fs.mkdirSync(assets);
  const scopeId="b".repeat(32);
  const record={status:ACCEPTANCE_STATUS,version:1,scopeId,reviewedBy:"Synthetic fixture",evidence:"No real provider authorized",
    endpoint,model:"qa-model",expiresAt:new Date(Date.now()+3600000).toISOString(),maxRequests:3,maxRequestBytes:4096,maxOutputTokens:128};
  const bytes=Buffer.from(JSON.stringify(record)+"\n"),scope=path.join(data,ACCEPTANCE_PREFIX+scopeId),slots=path.join(scope,"reservations");
  fs.mkdirSync(slots,{recursive:true});fs.writeFileSync(path.join(data,RECORD),bytes,{flag:"wx"});
  fs.writeFileSync(path.join(scope,"scope.json"),JSON.stringify({scopeId,recordSha256:sha(bytes)}),{flag:"wx"});
  const env={};for(const k of ["SystemRoot","WINDIR","PATH"])if(process.env[k])env[k]=process.env[k];
  Object.assign(env,{TEMP:dir,TMP:dir,HOME:dir,USERPROFILE:dir,APPDATA:dir,LOCALAPPDATA:dir,OH_CHANNEL:"erafield",OH_HOST:"127.0.0.1",PORT:"4180",
    OH_DATA_DIR:data,OH_ASSETS_DIR:assets,OH_ALLOW_REMOTE_RELAY:"0",OH_ALLOW_CROSS_ORIGIN:"0",OH_UPDATE_CHECKS:"0",OH_VISIT_COUNT:"0",OH_DISCORD_PRESENCE:"0",OH_NO_PAYLOAD:"1"});
  let stop=await start(t,env);
  const local=await fetch(ORIGIN+"/api/server/network",{redirect:"error",signal:AbortSignal.timeout(10000)});
  assert.equal(local.status,200);assert.match(local.headers.get("content-security-policy"),/connect-src 'self' blob: data:;/);
  for(const invalid of [{url:"https://another.invalid/v1/chat/completions"},{method:"GET"},{payload:{...payload,model:"other"}},{payload:{...payload,max_tokens:129}},{payload:{model:"qa-model",messages:payload.messages}},{headers:{}},{payload:{...payload,n:2}}]){
    const refused=await relay(invalid,403);assert.equal(refused.res.headers.get("x-oh-relay"),"refused");
  }
  assert.deepEqual(fs.readdirSync(slots),[]);
  assert.deepEqual((await relay({},200)).body,{synthetic:true,index:1});
  await relay({},502);
  const first=await stop();
  assert.equal(first.denied,0);assert.deepEqual(first.calls.map(c=>c.index),[1,2]);
  assert.deepEqual(fs.readdirSync(slots).sort(),["0001.json","0002.json"]);
  stop=await start(t,env);
  assert.deepEqual((await relay({},200)).body,{synthetic:true,index:3});
  const exhausted=await relay({},403);assert.match(exhausted.body.error,/budget is exhausted/);
  const second=await stop();assert.equal(second.denied,0);assert.deepEqual(second.calls.map(c=>c.index),[3]);
  const all=fs.readdirSync(slots).sort();assert.deepEqual(all,["0001.json","0002.json","0003.json"]);
  for(const f of all)assert.doesNotMatch(fs.readFileSync(path.join(slots,f),"utf8"),/qa-fixture-not-a-key|synthetic prompt|qa-model/);
  console.log(JSON.stringify({syntheticTransport:true,actualNativeHttp:true,attempts:[...first.calls,...second.calls],denied:0,orderlyRestart:true,exhausted:true,realProvider:false}));
});
