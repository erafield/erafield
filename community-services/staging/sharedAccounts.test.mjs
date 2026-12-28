import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import { once } from "node:events";
import { ServerResponse } from "node:http";
import { PassThrough } from "node:stream";
import { createSharedAccounts } from "./sharedAccounts.mjs";

const origin="https://staging.erafield.net";
function fixture() {
  let time=1000000, hold;
  const active=new Map();
  function web(provider="Google") {
    const s={oauth:true,key:randomUUID(),until:time+1800000,account:{id:randomUUID(),name:provider+"_abcd1234"}};
    active.set(s.key,s);
    return s;
  }
  const route=createSharedAccounts({active,now:()=>time,async open(account){
    if(hold)await hold;
    return {account,until:time+1800000,key:randomBytes(32).toString("hex"),inner:"session=test",
      gateway:async req=>{
        assert.equal(req.headers.get("authorization"),null);
        assert.equal(req.headers.get("cookie"),"session=test");
        assert.equal(req.headers.get("origin"),origin);
        assert.equal(req.headers.get("x-erafield-web"),"1");
        return Response.json({owner:account.id,url:req.url});
      }};
  }});
  async function send(s,url,method,headers={},data="") {
    const req=Object.assign(Readable.from([Buffer.from(data)]),{url,method,headers,httpVersionMajor:1,httpVersionMinor:1});
    const socket=new PassThrough();
    const res=new ServerResponse(req);
    let response="";
    socket.on("data",b=>{response+=b.toString()});
    res.assignSocket(socket);
    const done=once(res,"finish");
    await route(req,res,s);
    await done;
    assert.equal(res.getHeader("cache-control"),"private, no-store");
    return {encoding:res.getHeader("content-encoding"),policy:res.getHeader("referrer-policy"),status:res.statusCode,text:response.split("\r\n\r\n")[1]||""};
  }
  const form={origin,"sec-fetch-site":"same-origin","content-type":"application/x-www-form-urlencoded"};
  const nonce=async s=>(await send(s,"/desktop","GET")).text.match(/name="nonce" value="([^"]+)"/)?.[1];
  async function issue(s,action="issue"){
    const value=await nonce(s);
    return (await send(s,"/desktop","POST",form,"action="+action+"&nonce="+value)).text.match(/<code>([\w-]{32})/)?.[1];
  }
  const exchange=(code,h={})=>send(null,"/desktop-api/connect","POST",{"x-ef-desktop":"1","content-type":"text/plain",...h},code);
  const api=(token,action,h={})=>send(null,"/desktop-api/"+action,"POST",{"x-ef-desktop":"1","content-type":"application/json",authorization:"Bearer "+token,...h},"{}");
  return {web,active,form,send,issue,nonce,exchange,api,advance:ms=>time+=ms,pause:p=>{hold=p}};
}
function read(r) {
  assert.equal(r.status,200);
  return JSON.parse(r.text.split("\r\n").find(x=>x.startsWith("{")));
}

test("only a live broker-derived provider identity can authorize the desktop",async()=>{
  const f=fixture(),a=f.web();
  assert.equal((await f.send(null,"/desktop","GET")).status,403);
  assert.equal(await f.issue({...a}),undefined);
  a.oauth=false;
  assert.equal(await f.issue(a),undefined);
  a.oauth=true;
  assert.equal((await f.send(a,"/desktop","GET")).policy,"same-origin");
  const nonce=await f.nonce(a);
  for(const headers of [{origin:"null"},{origin:"https://other.invalid"},{"sec-fetch-site":"cross-site"}]){
    assert.equal((await f.send(a,"/desktop","POST",{...f.form,...headers},"action=issue&nonce="+nonce)).status,403);
  }
  const code=await f.issue(a);
  assert.ok(code);
  for(const extra of [{origin},{cookie:"x=y"},{"sec-fetch-site":"same-origin"}])assert.equal((await f.exchange(code,extra)).status,403);
  f.active.delete(a.key);
  assert.equal((await f.exchange(code)).status,403);
});
test("supersession, timeout, replay, expiry, logout and account-specific revocation",async()=>{
  const f=fixture(),a=f.web(),b=f.web("Discord");
  const stale=await f.issue(a),second=await f.issue(a);
  assert.equal((await f.exchange(stale)).status,403);
  f.advance(90000);
  assert.equal((await f.exchange(second)).status,403);
  const code=await f.issue(a);
  const r=await Promise.all([f.exchange(code),f.exchange(code)]);
  assert.deepEqual(r.map(x=>x.status).sort(),[200,403]);
  const d=read(r.find(x=>x.status===200));
  const other=read(await f.exchange(await f.issue(b)));
  assert.equal(d.ownerId,a.account.id);
  assert.notEqual(d.ownerId,other.ownerId);
  assert.equal(read(await f.api(d.token,"history")).owner,a.account.id);
  assert.equal((await f.api(d.token,"restore",{"accept-encoding":"gzip"})).encoding,"gzip");
  assert.equal((await f.api(d.token,"restore",{"accept-encoding":"gzip;q=0"})).encoding,undefined);
  assert.equal((await f.api(d.token,"history",{"accept-encoding":"gzip"})).encoding,undefined);
  assert.equal((await f.api(d.token,"publish")).status,403);
  assert.equal((await f.api(d.token,"history?owner=another")).status,403);
  assert.equal((await f.api(d.token,"history",{cookie:"a=b"})).status,403);
  f.active.delete(a.key);
  assert.equal((await f.api(d.token,"history")).status,200);
  const same=f.web();same.account=a.account;
  await f.issue(same,"revoke");
  assert.equal((await f.api(d.token,"history")).status,401);
  assert.equal((await f.api(other.token,"history")).status,200);
  await f.api(other.token,"logout");
  assert.equal((await f.api(other.token,"session")).status,401);
  const x=read(await f.exchange(await f.issue(same)));
  f.advance(1800000);
  assert.equal((await f.api(x.token,"session")).status,401);
});
test("revocation during async gateway creation cannot leave a new session",async()=>{
  const f=fixture(),s=f.web();
  let resume;f.pause(new Promise(r=>{resume=r}));
  const pending=f.exchange(await f.issue(s));
  await new Promise(r=>setImmediate(r));
  await f.issue(s,"revoke");
  resume();
  assert.equal((await pending).status,403);
  assert.equal(f.active.size,1);
});
test("attempts are bounded even with invalid codes",async()=>{
  const f=fixture();
  for(let i=0;i<12;i++) assert.equal((await f.exchange("bad")).status,403);
  assert.equal((await f.exchange("bad")).status,429);
  f.advance(60100);
  assert.equal((await f.exchange("bad")).status,403);
});
