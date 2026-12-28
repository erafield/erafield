import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {connectDesktop} from "./transport.mjs";

const ownerId=randomUUID(), name="Discord_"+ownerId.slice(0,8), code="C".repeat(32);
const ok=body=>Response.json(body);
function observe(t,override={}) {
  const calls=[];
  t.mock.method(globalThis,"fetch",async (url,options)=>{
    const prefix="https://staging.erafield.net/desktop-api/";
    assert.ok(url.startsWith(prefix));
    const action=url.slice(prefix.length);
    assert.equal(options.credentials,"omit");
    assert.equal(options.redirect,"error");
    assert.equal(options.method,"POST");
    assert.equal(options.headers.cookie,undefined);
    assert.equal(options.headers["x-ef-desktop"],"1");
    calls.push(action);
    if(action==="connect"){
      assert.equal(options.body,code);assert.equal(options.headers.authorization,undefined);
      return ok({ownerId,name,token:"a".repeat(64),expires:Date.now()+150000,...override.grant});
    }
    assert.equal(options.headers.authorization,"Bearer "+"a".repeat(64));
    if(action==="session")return ok({phase:"verified",assurance:{emailVerified:true,profileComplete:true,username:name},
       presentationEpoch:"1".repeat(32),...override.identity});
    if(action==="logout")return ok({phase:"signed_out"});
    assert.equal(options.headers["x-erafield-epoch"],"1".repeat(32));
    if(action==="history")assert.equal(options.body,"{}");
    return override.result?.()||ok({phase:"history"});
  });
  return calls;
}

test("fixed routes, verified account, no caller-selected owner and no post-logout use",async t=>{
  const calls=observe(t);
  await assert.rejects(connectDesktop("a b"));
  const c=await connectDesktop(code);
  assert.equal(c.ownerId,ownerId);
  assert.equal(c.name,name);
  assert.equal(c.token,undefined);
  await c.send("history",{ownerId:randomUUID()});
  for(const a of ["publish","../access","session","backup/abc","backup/"+randomUUID()+"/extra","restore"])await assert.rejects(c.send(a));
  await c.logout();
  assert.equal(c.current(),false);
  await assert.rejects(c.send("history"));
  assert.deepEqual(calls,["connect","session","history","logout"]);
});
test("reject non-provider grants, stale/mismatched profiles and incomplete verification",async t=>{
  for(const opt of [{grant:{name:"Other_User"}},{grant:{expires:1}},{grant:{ownerId:"other"}},{identity:{phase:"pending"}},
    {identity:{assurance:{username:name,emailVerified:false,profileComplete:true}}},{identity:{presentationEpoch:"x"}}]){
    observe(t,opt);
    await assert.rejects(connectDesktop(code));
    t.mock.restoreAll();
  }
});
test("revoked session makes the desktop fence stale",async t=>{
  observe(t,{result:()=>new Response(null,{status:401})});
  const c=await connectDesktop(code);
  await assert.rejects(c.send("history"),{code:"session_changed"});
  assert.equal(c.current(),false);
});
test("slow history cannot arrive after sign-out",async t=>{
  let resume;
  const wait=new Promise(r=>{resume=r});
  observe(t,{result:async()=>{await wait;return ok({phase:"history"})}});
  const c=await connectDesktop(code);
  const old=c.send("history");
  await c.logout();resume();
  await assert.rejects(old,{code:"session_changed"});
});
