import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {tmpdir} from "node:os";
import {randomBytes} from "node:crypto";
import {createServer,request} from "node:http";
import {connectedPlayPolicy} from "./erafield-web-preview.mjs";
import {connectedProviderHandler,previewAdmission,startConnectedPreview} from "./erafield-connected-preview.mjs";

test("staging a preview handles mixed separators and terminates on a missing asset", t=>{
  const root=fs.mkdtempSync(path.join(tmpdir(),"ef-preview-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.mkdirSync(path.join(root,"play"));
  fs.writeFileSync(path.join(root,"play","logo.png"),"fixture");
  // A synchronous directory walk needs a process timeout to catch a regression.
  const source=new URL("./erafield-web-preview.mjs",import.meta.url);
  execFileSync(process.execPath,["--input-type=module","-e",[
    'import assert from "node:assert/strict";',
    'import {stageRootStaticAssets} from '+JSON.stringify(source.href)+';',
    'assert.throws(()=>stageRootStaticAssets(process.argv[1]),{code:"ENOENT"});'
  ].join("\n"),root+"/"],{timeout:10000});
  assert.deepEqual(fs.readdirSync(root),["play"]);
});

test("private preview requires proxy admission before assets, callbacks and services",async t=>{
  const secret=randomBytes(32).toString("hex");
  for (const invalid of [undefined,"","dev","A".repeat(64)]) assert.throws(()=>previewAdmission(invalid),/proxy secret/);
  const admit=previewAdmission(secret);
  const server=createServer((req,res)=>admit(req,res,()=>{
    assert.equal(req.headers["x-erafield-staging"],undefined);
    res.end("admitted");
  }));
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(()=>server.close());
  const get=(path,key,host="staging.erafield.net")=>new Promise((resolve,reject)=>{
    request({hostname:"127.0.0.1",port:server.address().port,path,
      headers:{host,"x-forwarded-host":"staging.erafield.net",...(key?{"x-erafield-staging":key}:{})}
    },res=>{
      assert.match(res.headers["cache-control"],/no-store/);
      res.resume();
      res.on("end",()=>resolve(res.statusCode));
    }).on("error",reject).end();
  });
  for (const path of ["/","/play/","/play/assets/regions.pmtiles","/v1/workshop","/play-services/callback","/play-services/session"]) {
    assert.equal(await get(path),403);
    assert.equal(await get(path,"0".repeat(64)),403);
    assert.equal(await get(path,secret,"erafield.net"),403);
    assert.equal(await get(path,secret),200);
  }
  assert.equal(await get("/play/",[secret,secret]),403);
});

test("connected server refuses a source tree without a completed connected build",async()=>{
  await assert.rejects(startConnectedPreview({proxySecret:randomBytes(32).toString("hex"),
    publishableKey:"sb_publishable_fake_only",outDir:import.meta.dirname}),/Build the connected preview/);
});

test("connected AI requires admission and explicit restricted mode, with no arbitrary endpoints or account headers",async t=>{
  assert.throws(()=>connectedPlayPolicy("direct"),/restricted/);
  assert.throws(()=>connectedProviderHandler("enabled"),/restricted/);
  const connect=mode=>connectedPlayPolicy(mode).split("; ").find(s=>s.startsWith("connect-src"));
  assert.equal(connect(),"connect-src 'self' blob: data:");
  assert.equal(connect("restricted"),"connect-src 'self' https://generativelanguage.googleapis.com/v1beta/models/ blob: data:");
  const secret=randomBytes(32).toString("hex"),admit=previewAdmission(secret);
  const host="staging.erafield.net",url="/play/_ai/command-code/chat/completions";
  let calls=0;
  const send=async (target,init)=>{
    calls++;
    assert.equal(target,"https://api.commandcode.ai/provider/v1/chat/completions");
    assert.equal(init.redirect,"manual");
    assert.equal(init.headers.get("authorization"),"Bearer disposable");
    assert.deepEqual([...init.headers.keys()].sort(),["authorization","commandcode-session-id","content-type"]);
    assert.equal(Buffer.from(init.body).toString(),"{}");
    return Response.json({ok:true},{headers:{"set-cookie":"ignored=1"}});
  };
  let handle=connectedProviderHandler(undefined,send);
  const server=createServer((req,res)=>admit(req,res,()=>handle(req,res,()=>res.writeHead(418).end())));
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(()=>server.close());
  function post(path,extra={}){
    return new Promise((resolve,reject)=>{
      request({hostname:"127.0.0.1",port:server.address().port,path,method:"POST",
        headers:{host,origin:"https://"+host,"content-type":"application/json","content-length":2,
          "sec-fetch-site":"same-origin","x-erafield-staging":secret,cookie:"session=private",
          authorization:"Basic private","x-erafield-provider-key":"disposable",
          "CommandCode-Session-Id":"abcd1234-1111-2222-3333-abcdefabcdef",...extra}
      },res=>{
        assert.equal(res.headers["set-cookie"],undefined);
        assert.match(res.headers["cache-control"],/no-store/);
        res.resume();
        res.on("end",()=>resolve(res.statusCode));
      }).on("error",reject).end("{}");
    });
  }
  assert.equal(await post(url),404);
  handle=connectedProviderHandler("restricted",send);
  assert.equal(await post(url,{"x-erafield-staging":""}),403);
  assert.equal(await post(url,{origin:"https://erafield.net"}),403);
  assert.equal(await post(url,{"sec-fetch-site":"cross-site"}),403);
  assert.equal(await post(url+"?redirect=1"),404);
  assert.equal(await post("/play/_ai/other"),404);
  assert.equal(calls,0);
  assert.equal(await post(url),200);
  assert.equal(calls,1);
});
