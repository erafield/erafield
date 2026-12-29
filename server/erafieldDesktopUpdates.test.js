import test from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync,sign} from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {verifyIndex,installerName,formats,blockSize,sha} from "../electron/erafieldDesktopIndex.mjs";
import {downloadInstaller,downloadMaps,vault,verifyFile} from "../electron/erafieldUpdateCache.mjs";
import {nextRelease} from "../electron/erafieldUpdateWorker.mjs";
import {githubUpdates} from "../electron/erafieldGithubUpdates.mjs";

import {EventEmitter} from "node:events";
import {cities,createUpdateWindow,updatePage} from "../electron/erafieldUpdateWindow.mjs";
import {CONNECTED_PAYLOAD_SOURCE_PATHS} from "../scripts/erafield-payload-stage.mjs";

import {cityTable,parseCities} from "../electron/erafieldCities.mjs";

test("reject unsafe, duplicate, malformed and incomplete city tables",()=>{
 const table=fs.readFileSync(new URL("../"+cityTable,import.meta.url),"utf8");
 for(const bad of ["../riga","paris","", "riga|extra"])assert.throws(()=>parseCities(table.replace("riga",bad)));
 assert.throws(()=>parseCities(table.replace("PARIS","<script>")));
 assert.throws(()=>parseCities(table.split("\n").slice(1).join("\n")));
 assert.deepEqual(parseCities(table.trim().replaceAll("\n","\r\n")),cities);
});

test("all twenty updater scenes are bundled and the page cannot inject markup",()=>{
 assert.deepEqual(cities.map(([id])=>id),["riga", "paris", "washington", "liepaja", "kryvyi-rih", "rabat", "london", "providence", "st-petersburg", "beijing", "tallinn", "vilnius", "kyiv", "tokyo", "rio-de-janeiro", "quebec-city", "rome", "dubai", "tehran", "cape-town"]);
 for(const file of [cityTable,"electron/erafieldCities.mjs"])assert.ok(CONNECTED_PAYLOAD_SOURCE_PATHS.includes(file));
 assert.ok(CONNECTED_PAYLOAD_SOURCE_PATHS.includes("electron/erafieldUpdateWindow.mjs"));
 for(const [i,[id,caption]] of cities.entries()){
  assert.ok(CONNECTED_PAYLOAD_SOURCE_PATHS.includes("build-erafield/atlas/"+id+".svg"));
  const html=updatePage(i,{title:"<script>",detail:"<&",code:"DEMO-TEST",primary:"Install"});
  assert.ok(html.includes(caption)&&html.includes("data:image/svg+xml;base64,"));
  assert.match(html,/default-src 'none'/);
  assert.match(html,/&lt;script&gt;/);
  assert.doesNotMatch(html,/<script/i);
 }
});

test("only visible updater actions work, progress survives loading and Escape cancels",async()=>{
 let child;
 class Panel extends EventEmitter{
  constructor(options){
   super(); child=this;
   assert.equal(options.webPreferences.nodeIntegration,false);
   assert.ok(options.webPreferences.sandbox&&options.webPreferences.contextIsolation);
   this.webContents=Object.assign(new EventEmitter(),{
    session:{setPermissionRequestHandler(){},setPermissionCheckHandler(){},webRequest:{onBeforeRequest(){}}},
    setWindowOpenHandler(f){assert.equal(f().action,"deny");},
    executeJavaScript:async script=>{this.script=script;}
   });
  }
  async loadURL(url){assert.ok(url.startsWith("data:text/html;base64,"));}
  isDestroyed(){return !!this.dead;}
  destroy(){this.dead=true;this.emit("closed");}
  show(){}
 }
 const ui=createUpdateWindow({getBounds:()=>({x:0,y:0,width:900,height:600}),isDestroyed:()=>false},Panel);
 const action=ui.show({title:"Progress",progress:true,secondary:"Pause"});
 ui.progress(5,10,1);
 await Promise.resolve();
 assert.match(child.script,/50%/);
 const event={preventDefault(){this.blocked=true;}};
 const navigate=url=>{event.blocked=false;child.webContents.emit("will-navigate",event,url);assert.ok(event.blocked);};
 navigate("https://example.invalid/");
 navigate("erafield-update://accept/");
 assert.ok(!child.isDestroyed());
 navigate("erafield-update://secondary/");
 assert.equal(await action,"secondary");
 const hidden=ui.show({title:"Checking"});
 const ready=ui.show({title:"Ready",primary:"Restart and install"});
 assert.equal(await hidden,"close");
 child.webContents.emit("before-input-event",event,{type:"keyDown",key:"Escape"});
 assert.equal(await ready,"close");
 assert.ok(child.isDestroyed());
});

const {privateKey,publicKey}=generateKeyPairSync("ed25519");
const version="0.1.4",tag="beta-v"+version,platform="win32-x64";
const payload=Buffer.from("installer");
function fixture(){
 const installers={};
 for(const target of Object.keys(formats)){
  installers[target]={name:installerName(version,target),bytes:payload.length,sha256:sha(payload),blocks:[sha(payload)],from:["0.1.0-beta.2","0.1.3"]};
 }
 const index={schema:"erafield-desktop/1",channel:"beta",version,commit:"a".repeat(40),repository:"erafield/erafield",installers};
 const filesGeo=JSON.parse(fs.readFileSync(new URL("../scripts/map-assets.json",import.meta.url))).assets
  .map(({path,sha256},i)=>({path,sha256,bytes:10})).sort((a,b)=>a.path<b.path?-1:1);
 const parts=[...new Set(filesGeo.map(f=>f.sha256))].sort().map(hash=>({path:"erafield-geo-"+hash+"-0000.part",bytes:10,sha256:hash}));
 index.geography={files:filesGeo,parts,manifestSha256:"b".repeat(64)};
 const bytes=Buffer.from(JSON.stringify(index)),signature=sign(null,bytes,privateKey);
 const files=[bytes,signature,payload];
 const assets=["desktop-index.json","desktop-index.sig",installers[platform].name].map((name,i)=>({name,size:files[i].length,state:"uploaded",digest:"sha256:"+sha(files[i]),id:i+1}));
 assets.push(...parts.map((p,i)=>({name:p.path,state:"uploaded",size:p.bytes,digest:"sha256:"+p.sha256,id:i+100})));
 const release={tag_name:tag,prerelease:true,draft:false,assets};
 return {index,bytes,signature,release,github:{list:async()=>[release],asset:async id=>new Response(files[id-1])}};
}
function folder(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"ef-updates-"));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 return dir;
}
test("a signed index binds the beta channel, supported predecessors and exact GitHub installer",async()=>{
 const {index,github,signature,bytes,release}=fixture();
 assert.deepEqual(verifyIndex(bytes,signature,tag,publicKey),index);
 assert.throws(()=>verifyIndex(bytes,signature,tag));
 assert.throws(()=>verifyIndex(bytes,signature,"beta-v0.1.5",publicKey));
 for(const current of index.installers[platform].from){
  const next=await nextRelease(github,null,current,platform,publicKey);
  assert.equal(next.item.name,"erafield-beta-0.1.4-setup.exe");
 }
 assert.equal(await nextRelease(github,null,version,platform,publicKey),null);
 await assert.rejects(nextRelease(github,null,"0.1.1",platform,publicKey));
 release.assets[2].digest="sha256:"+"0".repeat(64);
 await assert.rejects(nextRelease(github,null,"0.1.3",platform,publicKey));
 release.draft=true;
 assert.equal(await nextRelease(github,null,"0.1.3",platform,publicKey),null);
 release.draft=false;release.prerelease=false;
 assert.equal(await nextRelease(github,null,"0.1.3",platform,publicKey),null);
});
test("reject even signed path substitution, stale, cross-channel and malformed block tables",()=>{
 for(const patch of [{name:"../setup.exe"},{from:[version]},{from:["0.1.3","0.1.3"]},{blocks:[]},{bytes:2**31},{bytes:-1}]){
  const {index}=fixture();Object.assign(index.installers[platform],patch);
  const bytes=Buffer.from(JSON.stringify(index));
  assert.throws(()=>verifyIndex(bytes,sign(null,bytes,privateKey),tag,publicKey));
 }
});
test("interrupted downloads resume from the verified block and fall back when Range is ignored",async t=>{
 const dir=folder(t),first=Buffer.alloc(blockSize,42),all=Buffer.concat([first,payload]);
 const item={name:"setup.exe",bytes:all.length,sha256:sha(all),blocks:[sha(first),sha(payload)]};
 const opts={dir,item,progress:()=>{}};
 await assert.rejects(downloadInstaller({...opts,fetchRange:async()=>new Response(first)}),/interrupted/);
 const file=await downloadInstaller({...opts,fetchRange:async range=>{
  assert.equal(range,"bytes="+blockSize+"-"+(all.length-1));
  return new Response(payload,{status:206,headers:{"content-range":range.replace("="," ")+"/"+all.length}});
 }});
 verifyFile(file,item);
 await downloadInstaller({...opts,fetchRange:()=>assert.fail("verified cache was ignored")});
 fs.writeFileSync(path.join(dir,"blocks",sha(payload)),Buffer.alloc(payload.length));
 await assert.rejects(downloadInstaller({...opts,fetchRange:async()=>new Response(Buffer.alloc(all.length))}),/Invalid update block/);
 verifyFile(file,item);
 await downloadInstaller({...opts,fetchRange:async()=>new Response(all)});
 fs.appendFileSync(file,"x");
 assert.throws(()=>verifyFile(file,item));
});
test("private device grant observes poll backoff, rotates and keeps auth off the asset redirect",async()=>{
 let saved,opened=0,now=1,delays=[],poll=0;
 const client="Iv1.testclient",tokens={token_type:"bearer",expires_in:3600,access_token:"ghu_example012345",refresh_token:"ghr_example123456"};
 const request=async(url,o)=>{
  assert.equal(o.redirect,"manual");
  if(url.includes("device/code"))return Response.json({device_code:"0123456789abcdef",verification_uri:"https://github.com/login/device",user_code:"1234-ABCD",interval:5,expires_in:900});
  if(url.includes("access_token")){
   assert.equal(o.body.has("client_secret"),false);
   if(o.body.has("refresh_token"))return Response.json({...tokens,refresh_token:"ghr_rotated123456"});
   return Response.json([{error:"authorization_pending"},{error:"slow_down"},tokens][poll++]);
  }
  if(url.includes("releases/assets/"))return new Response(null,{status:302,headers:{location:"https://release-assets.githubusercontent.com/download"}});
  if(url.includes("githubusercontent.com")){
   assert.ok(!o.headers.Authorization);return new Response(payload);
  }
  return o.headers.Authorization?Response.json([]):new Response(null,{status:404});
 };
 const g=githubUpdates({client,request,now:()=>now,sleep:async d=>{delays.push(d);now+=d;},ask:()=>opened++,save:v=>{saved=v;}});
 await g.list(null);
 assert.deepEqual(delays,[5000,5000,10000]);assert.equal(opened,1);
 now+=3600000;
 await g.list(saved);assert.equal(saved.refresh,"ghr_rotated123456");assert.equal(opened,1);
 await g.asset(123,"bytes=0-8");
 const anon=githubUpdates({client,request:async(_,o)=>{assert.ok(!o.headers.Authorization);return Response.json([]);},save:v=>{saved=v;}});
 await anon.list(saved);assert.equal(saved,null);
});
test("a public beta downloads and verifies its signed installer without credentials",async t=>{
 const {index,bytes,signature,release}=fixture();
 const [metadata,seal,installer]=release.assets;
 const api="https://api.github.com/repos/erafield/erafield/releases";
 const storage="https://release-assets.githubusercontent.com/installer";
 const range="bytes=0-"+(payload.length-1);
 const client="Iv1.testclient";
 const saved={client,access:"ghu_example012345",refresh:"ghr_example123456",expires:3600000};
 const sessions=[];
 const routes=new Map([
  [api+"?per_page=100&page=1",()=>Response.json([
   {tag_name:"v1.0.0",draft:false,prerelease:false,assets:[]},
   {tag_name:"beta-v0.5.0",draft:true,prerelease:true,assets:[]},
   {tag_name:"beta-v0.4.0",draft:false,prerelease:false,assets:[]},
   release
  ])],
  [api+"/assets/"+metadata.id,()=>new Response(bytes)],
  [api+"/assets/"+seal.id,()=>new Response(signature)],
  [api+"/assets/"+installer.id,()=>new Response(null,{status:302,headers:{location:storage}})],
  [storage,()=>new Response(payload,{status:206,headers:{"content-range":"bytes 0-"+(payload.length-1)+"/"+payload.length}})],
 ]);
 const fetched=[];
 const github=githubUpdates({client,now:()=>1,save:value=>{sessions.push(value);},
  ask:()=>assert.fail("Public update requested device authorization"),
  request:async(url,options)=>{
   const headers=new Headers(options.headers);
   assert.equal(options.redirect,"manual");
   assert.equal(headers.has("authorization"),false);
   assert.equal(headers.get("range"),url===storage||url===api+"/assets/"+installer.id?range:null);
   assert.ok(routes.has(url),"Unexpected update request: "+url);
   fetched.push(url);
   return routes.get(url)();
  },
 });

 const next=await nextRelease(github,saved,"0.1.3",platform,publicKey);
 assert.equal(next.version,version);
 assert.deepEqual(next.item,index.installers[platform]);
 const file=await downloadInstaller({dir:folder(t),item:next.item,
  fetchRange:range=>github.asset(next.id,range),progress:()=>{}});
 verifyFile(file,next.item);
 assert.deepEqual(fs.readFileSync(file),payload);
 assert.deepEqual(fetched,[...routes.keys()]);
 assert.deepEqual(sessions,[null]);
});
test("a redirected login or untrusted asset host fails closed",async()=>{
 const g=githubUpdates({client:"Iv1.testclient",request:async url=>url.includes("assets/")?
  new Response(null,{status:302,headers:{location:"https://release-assets.githubusercontent.com.evil.example/"}}):
  url.includes("device/code")?Response.json({verification_uri:"https://example.com"}):new Response(null,{status:404})});
 await assert.rejects(g.asset(1));await assert.rejects(g.list(null));
});
test("no plaintext token cache when OS-backed storage is unavailable",t=>{
 const dir=folder(t);
 vault(dir,{isEncryptionAvailable:()=>false}).save({access:"secret"});
 assert.deepEqual(fs.readdirSync(dir),[]);
});

test("geography reuses complete verified parts and preserves a damaged cache for review",async t=>{
 const dir=folder(t),data=Buffer.from("synthetic geography fixture");
 const part={path:"erafield-geo-"+sha(data)+"-0000.part",bytes:data.length,sha256:sha(data),id:1};
 let count=0;
 const options={dir,maps:[part],progress:()=>{},asset:async()=>{count++;return new Response(data);}};
 await downloadMaps(options);await downloadMaps(options);assert.equal(count,1);
 fs.writeFileSync(path.join(dir,part.path),"changed");
 await assert.rejects(downloadMaps(options));
 assert.equal(count,1);
 assert.equal(fs.readFileSync(path.join(dir,part.path),"utf8"),"changed");
});
