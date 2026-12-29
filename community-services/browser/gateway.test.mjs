import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createBrowserGateway} from "./gateway.mjs";
import {attachBrowserServices} from "./http.mjs";
import {createServer,request as httpRequest} from "node:http";
import {encodeBrowserBackup} from "../../src/runtime/web/browserBackups.js";

const origin="https://staging.erafield.net", owner=randomUUID();
const ok = body => Response.json(body,{headers:{"cache-control":"no-store"}});
function fixture({complete=true}={}) {
  let callback, cookie="", epoch="", time=0, id=owner;
  const calls=[];
  const data={session:{access_token:"test.only.fake"}};
  const gateway = createBrowserGateway({origin,gameVersion:"0.2.3",now:()=>time,
    authFactory:()=>({
      signInWithOAuth:async({options})=>{
        callback=options.redirectTo;
        return {data:{url:"https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1/authorize"}};
      },
      exchangeCodeForSession:async code=>code==="fake"?{data}:{error:true},
      getSession:async()=>({data}),signOut:async()=>({})
    }),
    request:async req=>{
      assert.equal(req.headers.has("cookie"),false);
      const path=new URL(req.url).pathname;
      calls.push(path);
      if (path==="/v1/me/session") return ok({schemaVersion:1,accountId:id,emailVerified:true,profileComplete:complete,mfaSatisfied:true});
      if (path==="/v1/me/profile" && req.method==="POST") complete=true;
      if (path==="/v1/me/profile") return ok({schemaVersion:1,phase:"complete",username:"BrowserQA"});
      if (path==="/v1/me/cloud/portable") return ok({used:0,revisions:[]});
      if (path==="/v1/workshop/actions") {
        assert.equal(req.headers.get("authorization"),"Bearer test.only.fake");
        const {operation}=await req.json();
        if (operation==="savedScenarios") return ok({schemaVersion:1,operation,result:{items:[],next:null}});
        if (operation==="removeBookmark") return ok({schemaVersion:1,operation,result:{enabled:false}});
      }
      if (path==="/v1/flags/activity") return ok({schemaVersion:1,flagId:(await req.json()).flagId});
      throw Error("Unexpected route");
    }});
  const send=(path,input={},extra={})=>gateway(new Request(origin+"/play-services/"+path,{
    method:"POST",headers:{origin,cookie,"x-erafield-web":"1","content-type":"application/json","x-erafield-epoch":epoch,...extra},
    body:JSON.stringify(input)
  }));
  async function begin(provider="discord"){
    const initial=await send("login",{provider});
    const request=new Request(callback+"&code=fake",{headers:{cookie:initial.headers.get("set-cookie").split(";")[0]}});
    return ()=>gateway(request);
  }
  async function login(provider){
    const finish=await begin(provider);
    const result=await finish();
    assert.equal(result.headers.get("location"),origin+"/play/#signed-in");
    assert.match(result.headers.getSetCookie()[1],/HttpOnly; Secure; SameSite=Strict/);
    cookie=result.headers.getSetCookie()[1].split(";")[0];
    assert.match((await finish()).headers.get("location"),/#login-failed$/);
    const account=await (await send("session")).json();
    assert.equal(account.assurance.username,complete?"BrowserQA":undefined);
    epoch=complete?account.presentationEpoch:account.setupEpoch;
    assert.ok(!JSON.stringify(account).includes(owner));
    assert.ok(!JSON.stringify(account).includes("test.only.fake"));
  }
  return {login,begin,send,calls,epoch:()=>epoch,expire:()=>{time+=28800001;},change:()=>{id=randomUUID();}};
}
test("a private browser session cannot be mounted on the public landing origin",()=>{
  assert.throws(()=>createBrowserGateway({origin:"https://erafield.net",gameVersion:"0.2.3"}),/Invalid browser operation/);
});

test("incomplete account setup and sign-out are bound to the exact browser session",async()=>{
  const f=fixture({complete:false});
  await f.login("google");
  const first=f.epoch();
  await f.login("discord");
  for (const epoch of ["",first]) {
    const headers={"x-erafield-epoch":epoch};
    assert.equal((await f.send("profile",{username:"BrowserQA"},headers)).status,409);
    assert.equal((await f.send("logout",{},headers)).status,409);
  }
  assert.equal(f.calls.includes("/v1/me/profile"),false);
  assert.match(f.epoch(),/^[a-f0-9]{32}$/);
  assert.equal((await f.send("history")).status,409);
  assert.equal((await f.send("profile",{username:"BrowserQA"})).status,200);
  assert.equal((await (await f.send("session")).json()).assurance.username,"BrowserQA");
});

test("logout cancels a pending account switch and expired callbacks cannot open a session",async()=>{
  const f=fixture();
  await f.login();
  const finish=await f.begin("google");
  assert.equal((await f.send("logout")).status,200);
  assert.match((await finish()).headers.get("location"),/#login-failed$/);
  const expired=await f.begin();
  f.expire();
  assert.match((await expired()).headers.get("location"),/#login-failed$/);
});

test("browser session keeps tokens server side and fences account changes", async()=>{
  const f=fixture();
  assert.equal((await f.send("history")).status,401);
  assert.equal((await f.send("login",{provider:"other"})).status,400);
  await f.login();
  assert.equal((await f.send("history",{},{"x-erafield-epoch":"other"})).status,409);
  assert.equal((await f.send("history",{},{origin:"https://example.org"})).status,403);
  assert.equal((await f.send("history",{},{"x-erafield-web":""})).status,403);
  assert.equal((await (await f.send("history")).json()).phase,"history");
  assert.equal((await (await f.send("flag",{action:"save",rating:null,flagId:randomUUID()})).json()).phase,"committed");
  assert.equal((await (await f.send("workshop",{operation:"admin"})).json()).phase,"invalid_input");
  f.change();
  assert.equal((await f.send("history")).status,409);
  assert.equal(f.calls.filter(v=>v.endsWith("/portable")).length,1);
  f.expire();
  assert.equal((await f.send("session")).status,401);
});
test("local sign-out invalidates the cookie and malformed backups never reach cloud storage",async()=>{
  const f=fixture();await f.login();
  assert.equal((await f.send("backup/"+randomUUID(),{},{"content-type":"application/zip"})).status,400);
  assert.equal((await f.send("logout")).status,200);
  assert.equal((await f.send("session")).status,401);
  assert.ok(!f.calls.some(p=>p.includes("portable")));
  await assert.rejects(encodeBrowserBackup({bundle:{data:{apiKey:"fake"}},scenario:{},snapshots:[]},randomUUID(),null,"0.2.3"),/CLOUD_CREDENTIAL_FIELD/);
});
test("real SDK starts Discord and Google PKCE without sending a password or access token",async()=>{
  const gateway=createBrowserGateway({origin,gameVersion:"0.2.3",publishableKey:"sb_publishable_fake_only",request:()=>assert.fail()});
  for(const provider of ["discord","google"]){
    const r=await gateway(new Request(origin+"/play-services/login",{method:"POST",
      headers:{origin,"x-erafield-web":"1","content-type":"application/json"},body:JSON.stringify({provider})}));
    assert.equal(r.status,200);
    const url=new URL((await r.json()).location);
    assert.equal(url.searchParams.get("provider"),provider);
    assert.match(url.searchParams.get("redirect_to"),/^https:\/\/staging\.erafield\.net\/play-services\/callback\?state=[a-f0-9]{64}$/);
    assert.match(url.searchParams.get("code_challenge_method"),/^s256$/i);
    assert.ok(url.searchParams.has("code_challenge"));
    assert.ok(!url.searchParams.has("code_verifier"));
  }
});

test("two browsers on one gateway keep cloud history, logout and requests separate",async()=>{
  const owners=[randomUUID(),randomUUID()];
  const routes=[];
  let next=0, callback;
  const gateway=createBrowserGateway({origin,gameVersion:"0.2.3",
    authFactory:()=>{
      const data={session:{access_token:"test.session."+next++}};
      return {
        signInWithOAuth:async({options})=>{
          callback=options.redirectTo;
          return {data:{url:"https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1/authorize"}};
        },
        exchangeCodeForSession:async()=>({data}),getSession:async()=>({data}),signOut:async()=>({})
      };
    },
    request:async req=>{
      const token=req.headers.get("authorization");
      const index=["Bearer test.session.0","Bearer test.session.1"].indexOf(token);
      assert.notEqual(index,-1);
      const path=new URL(req.url).pathname;
      if(path==="/v1/me/session")return ok({schemaVersion:1,accountId:owners[index],emailVerified:true,profileComplete:true,mfaSatisfied:true});
      if(path==="/v1/me/profile")return ok({schemaVersion:1,phase:"complete",username:"Browser"+index});
      assert.equal(path,"/v1/me/cloud/portable");
      routes.push(index);
      return ok({used:index+1,revisions:[]});
    }});
  async function browser(){
    let cookie="", epoch="";
    const send=(path,binding=epoch)=>gateway(new Request(origin+"/play-services/"+path,{
      method:"POST",headers:{origin,cookie,"x-erafield-web":"1","x-erafield-epoch":binding,
        "content-type":"application/json"},body:'{"provider":"discord"}'
    }));
    const login=await send("login");
    const result=await gateway(new Request(callback+"&code=fake",{headers:{cookie:login.headers.get("set-cookie").split(";")[0]}}));
    cookie=result.headers.getSetCookie()[1].split(";")[0];
    epoch=(await (await send("session")).json()).presentationEpoch;
    return {send,epoch};
  }
  const a=await browser(), b=await browser();
  assert.notEqual(a.epoch,b.epoch);
  assert.equal((await a.send("history",b.epoch)).status,409);
  assert.equal((await b.send("logout",a.epoch)).status,409);
  const history=async user=>(await (await user.send("history")).json()).value;
  const [first,second]=await Promise.all([history(a),history(b)]);
  assert.deepEqual([first.used,second.used],[1,2]);
  assert.notEqual(first.scope,second.scope);
  assert.equal((await a.send("logout")).status,200);
  assert.equal((await a.send("history")).status,401);
  assert.deepEqual(await history(b),second);
  assert.deepEqual(routes.sort(),[0,1,1]);
});

test("signed-in Workshop actions require the same verified account throughout",async()=>{
  const f=fixture();
  const list={operation:"savedScenarios",afterId:null,limit:10};
  const remove={operation:"removeBookmark",scenarioId:randomUUID()};
  assert.equal((await f.send("workshop",list)).status,401);
  await f.login();
  assert.deepEqual(await (await f.send("workshop",list)).json(),{phase:"accepted",value:{items:[],next:null}});
  assert.deepEqual(await (await f.send("workshop",remove)).json(),{phase:"accepted",value:{enabled:false}});
  f.change();
  assert.equal((await f.send("workshop",remove)).status,409);
  assert.equal(f.calls.filter(v=>v==="/v1/workshop/actions").length,2);
});

test("anonymous community traffic never inherits private credentials",async()=>{
  let calls=0;
  const gateway=createBrowserGateway({origin,gameVersion:"0.2.3",request:async r=>{
    calls++;
    assert.equal(r.headers.has("cookie"),false);
    assert.equal(r.headers.has("authorization"),false);
    assert.equal(r.url,"https://api.erafield.net/v1/workshop");
    return new Response(null,{status:503});
  }});
  await gateway(new Request(origin+"/v1/workshop",{headers:{cookie:"local=only",authorization:"discard"}}));
  assert.equal(calls,1);
  assert.equal((await gateway(new Request(origin+"/v1/me/session"))).status,404);
  assert.equal(calls,1);
});

test("private HTTP adapter reserves service paths and ignores spoofed forwarding headers",async t=>{
  const server=createServer();
  const api=attachBrowserServices(server,{origin,gameVersion:"0.2.3",request:()=>assert.fail()});
  server.on("request",(req,res)=>api.handler(req,res,()=>res.end("game")));
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(()=>{api.close();server.close();});
  const get=(path,host="staging.erafield.net")=>new Promise((resolve,reject)=>{
    const req=httpRequest({hostname:"127.0.0.1",port:server.address().port,path,method:"POST",
      headers:{host,origin,"x-forwarded-host":"staging.erafield.net","x-erafield-web":"1","content-type":"application/json"}
    },res=>{
      const chunks=[];
      res.on("data",chunk=>chunks.push(chunk));
      res.on("end",()=>resolve({code:res.statusCode,text:Buffer.concat(chunks).toString("utf8")}));
    });
    req.on("error",reject);
    req.end("{}");
  });
  assert.equal((await get("/play-services/session","other.test")).code,403);
  const signedOut=await get("/play-services/session");
  assert.equal(signedOut.code,401);
  assert.equal(JSON.parse(signedOut.text).phase,"signed_out");
  assert.equal((await get("/v1/me/cloud/portable")).code,404);
  assert.equal((await get("/play/")).text,"game");
});
