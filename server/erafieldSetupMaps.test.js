import test from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync,sign} from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {fetchSetupParts} from "../electron/erafieldSetupMaps.mjs";
import {sha,installerName,formats} from "../electron/erafieldDesktopIndex.mjs";
import {githubUpdates} from "../electron/erafieldGithubUpdates.mjs";
import {DESKTOP_ASSET_PATHS} from "../scripts/erafield-desktop-assets.mjs";
import {CONNECTED_PAYLOAD_SOURCE_PATHS} from "../scripts/erafield-payload-stage.mjs";

const {privateKey,publicKey}=generateKeyPairSync("ed25519");
function fixture(t){
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"ef parts "));
 t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
 const parts=path.join(tmp,"local"),cache=path.join(tmp,"cache");
 for(const folder of [parts,cache])fs.mkdirSync(folder,{mode:0o700});
 const version="0.2.0",blob=Buffer.from("abcdefghi"),other=Buffer.from("local");
 const files=[...DESKTOP_ASSET_PATHS].sort().map((name,i)=>{
  const data=i===0?other:blob;
  return {path:name,bytes:data.length,sha256:sha(data)};
 });
 const manifest=Buffer.from(JSON.stringify({assets:files}));
 const maps=[blob,other].map(data=>({path:"erafield-geo-"+sha(data)+"-0000.part",bytes:data.length,sha256:sha(data)}))
  .sort((a,b)=>a.path<b.path?-1:1);
 const installers={};
 for(const target of Object.keys(formats))installers[target]={name:installerName(version,target),bytes:1,
  sha256:sha("i"),blocks:[sha("i")],from:["0.1.9"]};
 const index={schema:"erafield-desktop/1",channel:"beta",version,commit:"a".repeat(40),
  repository:"erafield/erafield",installers,geography:{files,parts:maps,manifestSha256:sha(manifest)}};
 const json=Buffer.from(JSON.stringify(index)),signature=sign(null,json,privateKey);
 const objects=[json,signature,...maps.map(m=>m.sha256===sha(blob)?blob:other)];
 const assets=["desktop-index.json","desktop-index.sig",...maps.map(m=>m.path)].map((name,i)=>({
  name,id:i+1,state:"uploaded",size:objects[i].length,digest:"sha256:"+sha(objects[i])
 }));
 const release={tag_name:"beta-v"+version,prerelease:true,draft:false,assets};
 const dir=path.join(cache,"setup-"+sha(manifest)),remote=assets.find(a=>a.digest==="sha256:"+sha(blob));
 const local=path.join(parts,assets.find(a=>a.digest==="sha256:"+sha(other)).name);
 fs.writeFileSync(local,other);
 const calls=[];
 const github={list:async()=>[{...release,tag_name:"beta-v0.3.0",assets:[]},release],
  asset:async(id,range)=>{calls.push([id,range]);return new Response(objects[id-1]);}};
 const run=(options={})=>fetchSetupParts({github,version,platform:"darwin-arm64",manifest,parts,cache,
  log:()=>{},key:publicKey,sleep:async()=>{},...options});
 return {run,dir,remote,blob,other,local,objects,github,calls,release,manifest,cache,parts};
}
test("setup reads the matching signed beta only, retains local files and reuses completed downloads",async t=>{
 assert.ok(CONNECTED_PAYLOAD_SOURCE_PATHS.includes("electron/erafieldSetupMaps.mjs"));
 const f=fixture(t);
 await f.run();
 assert.deepEqual(f.calls,[[1,undefined],[2,undefined],[f.remote.id,undefined]]);
 assert.deepEqual(fs.readFileSync(path.join(f.dir,f.remote.name)),f.blob);
 assert.deepEqual(fs.readFileSync(f.local),f.other);
 await f.run({platform:"linux-x64"});
 assert.equal(f.calls.length,5);
 fs.writeFileSync(f.local,"wrong");
 await f.run();
 assert.equal(fs.readFileSync(f.local,"utf8"),"wrong");
 assert.deepEqual(fs.readFileSync(path.join(f.dir,path.basename(f.local))),f.other);
});
test("an interrupted large part resumes from its byte count and accepts a full server restart",async t=>{
 for(const full of [false,true]){
  const f=fixture(t),asset=f.github.asset;
  let attempt=0;
  f.github.asset=async(id,range)=>{
   if(id!==f.remote.id)return asset(id,range);
   if(!attempt++)return new Response(f.blob.subarray(0,3));
   assert.equal(range,"bytes=3-8");
   return full?new Response(f.blob):new Response(f.blob.subarray(3),{status:206,headers:{"Content-Range":"bytes 3-8/9"}});
  };
  await f.run();
  assert.equal(attempt,2);
  assert.deepEqual(fs.readFileSync(path.join(f.dir,f.remote.name)),f.blob);
 }
});
test("a fresh launch resumes a partial, rejects the wrong range and refuses corrupt content",async t=>{
 const f=fixture(t),asset=f.github.asset;
 const partial=path.join(f.dir,f.remote.name+".partial");
 f.github.asset=async(id,range)=>id!==f.remote.id?asset(id,range):range?
  new Response(f.blob.subarray(3),{status:206,headers:{"Content-Range":"bytes 2-7/9"}}):new Response(f.blob.subarray(0,3));
 await assert.rejects(f.run());
 assert.equal(fs.statSync(partial).size,3);
 f.github.asset=async(id,range)=>id!==f.remote.id?asset(id,range):new Response(Buffer.alloc(9));
 await assert.rejects(f.run());
 assert.ok(!fs.existsSync(path.join(f.dir,f.remote.name)));
 f.github.asset=asset;
 await f.run();
 assert.deepEqual(fs.readFileSync(path.join(f.dir,f.remote.name)),f.blob);
});
test("invalid metadata never reaches a map request",async t=>{
 for(const fault of ["signature","manifest","draft","duplicate","digest","pin"]){
  const f=fixture(t);
  if(fault==="signature")f.objects[1][0]^=1;
  if(fault==="manifest")f.manifest[0]^=1;
  if(fault==="draft")f.release.draft=true;
  if(fault==="duplicate")f.release.assets.push(f.remote);
  if(fault==="digest")f.remote.digest="sha256:"+"0".repeat(64);
  await assert.rejects(f.run(fault==="pin"?{key:undefined}:{}));
  assert.ok(f.calls.every(([id])=>id<=2),fault);
  assert.deepEqual(fs.readdirSync(f.cache),[]);
 }
});
test("a linked partial can never write outside setup",async t=>{
 const f=fixture(t);
 fs.mkdirSync(f.dir,{mode:0o700});
 fs.linkSync(f.local,path.join(f.dir,f.remote.name+".partial"));
 await assert.rejects(f.run());
 assert.deepEqual(fs.readFileSync(f.local),f.other);
});
for(const platform of ["darwin-arm64","linux-x64"]){
 test(platform+" setup downloads only the matching signed public beta maps without a GitHub session",async t=>{
  const f=fixture(t),requests=[];
  const api="https://api.github.com/repos/erafield/erafield/releases";
  const list=api+"?per_page=100&page=1";
  const storage="https://release-assets.githubusercontent.com/map";
  const github=githubUpdates({client:"test-only",ask:()=>assert.fail("Unexpected sign-in"),
   save:()=>assert.fail("Unexpected credential write"),request:async(url,options)=>{
    requests.push(url);
    assert.equal(options.redirect,"manual");
    assert.equal(new Headers(options.headers).has("authorization"),false);
    if(url===list)return Response.json([
     {tag_name:"v1.0.0",draft:false,prerelease:false,assets:[]},
     {...f.release,tag_name:"beta-v0.3.0",assets:[]},
     {...f.release,draft:true,assets:[]},f.release
    ]);
    if(url===api+"/assets/1")return new Response(f.objects[0]);
    if(url===api+"/assets/2")return new Response(f.objects[1]);
    if(url===api+"/assets/"+f.remote.id)return new Response(null,{status:302,headers:{location:storage}});
    assert.equal(url,storage);
    return new Response(f.blob);
   }});
  await f.run({github,platform});
  assert.deepEqual(requests,[list,api+"/assets/1",api+"/assets/2",api+"/assets/"+f.remote.id,storage]);
  assert.deepEqual(fs.readFileSync(path.join(f.dir,f.remote.name)),f.blob);
  assert.deepEqual(fs.readFileSync(f.local),f.other);
 });
}
test("a private beta uses device authorization, with no token on a redirected asset request",async t=>{
 const f=fixture(t),asked=[],saved=[];
 let login=false;
 const github=githubUpdates({client:"test-only",sleep:async()=>{},save:v=>saved.push(Boolean(v)),ask:code=>asked.push(code),
  request:async(url,options)=>{
   assert.equal(options.redirect,"manual");
   if(url==="https://github.com/login/device/code")return Response.json({verification_uri:"https://github.com/login/device",
    user_code:"AAAA-BBBB",device_code:"test-test-test",expires_in:900,interval:1});
   if(url==="https://github.com/login/oauth/access_token"){
    login=true;
    return Response.json({access_token:"test-only-access",refresh_token:"test-only-refresh",expires_in:300,token_type:"bearer"});
   }
   if(!login)return new Response("",{status:404});
   if(url.startsWith("https://release-assets.githubusercontent.com/")){
    assert.equal(options.headers.Authorization,undefined);
    return new Response(f.objects[Number(url.split("/").at(-1))-1]);
   }
   assert.equal(options.headers.Authorization,"Bearer test-only-access");
   if(url.includes("per_page"))return Response.json([f.release]);
   return new Response(null,{status:302,headers:{location:"https://release-assets.githubusercontent.com/"+url.split("/").at(-1)}});
  }});
 await f.run({github});
 assert.deepEqual(asked,["AAAA-BBBB"]);
 assert.deepEqual(saved,[true]);
 assert.deepEqual(fs.readdirSync(f.dir),[f.remote.name]);
});
