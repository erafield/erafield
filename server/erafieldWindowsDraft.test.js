import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {generateKeyPairSync,sign} from "node:crypto";
import {sha,verifyIndex,installerName} from "../electron/erafieldDesktopIndex.mjs";
import {nextRelease} from "../electron/erafieldUpdateWorker.mjs";
import {dispatchMode,windowsDraft,verifyWindowsMetadata} from "../scripts/erafield-windows-draft.mjs";

const {privateKey,publicKey}=generateKeyPairSync("ed25519");
const key=publicKey.export({format:"pem",type:"spki"});
const commit="a".repeat(40),version="0.1.4",tag="beta-v"+version,platform="win32-x64";
const expected={sourceCommit:commit,channel:"beta",gameVersion:version};
const json=x=>Buffer.from(JSON.stringify(x));
const signature=b=>sign(null,b,privateKey);

function fixture(change=()=>{}){
 const payload=Buffer.alloc(101,1);
 const item={path:installerName(version,platform),bytes:payload.length,sha256:sha(payload)};
 const {assets}=JSON.parse(fs.readFileSync(new URL("../scripts/map-assets.json",import.meta.url)));
 const files=assets.map(({path,sha256})=>({path,sha256,bytes:10})).sort((a,b)=>a.path<b.path?-1:1);
 const map=json({assets:files});
 const parts=[...new Set(files.map(r=>r.sha256))].sort().map(hash=>({path:"erafield-geo-"+hash+"-0000.part",bytes:10,sha256:hash}));
 const geography={files,parts,manifestSha256:sha(map)};
 const identity={schemaVersion:1,...expected,stage:"beta",platform:"desktop",build:"2",baseCommit:commit,sourceState:"clean"};
 const evidence={runtimeSha256:sha("r"),geographyRightsSha256:sha("g"),packagingSha256:sha("p"),installerSignatureSha256:sha("s"),webAcceptanceSha256:null};
 const manifest={schema:"erafield-release-delivery/2",...expected,desktop:{identity,installer:item,geography},evidence,web:null};
 const win={name:item.path,bytes:item.bytes,sha256:item.sha256,blocks:[item.sha256],from:["0.1.0-beta.2","0.1.3"]};
 const index={schema:"erafield-windows/1",channel:"beta",repository:"erafield/erafield",version,commit,geography:structuredClone(geography),installers:{[platform]:win}};
 change(index,manifest);
 const data={"release-manifest.json":json(manifest),"desktop-index.json":json(index)};
 for(const name of ["release-manifest","desktop-index"])data[name+".sig"]=signature(data[name+".json"]);
 const rows=[item,...parts,...Object.entries(data).map(([path,b])=>({path,bytes:b.length,sha256:sha(b)}))];
 const draft={id:123,tag_name:tag,target_commitish:commit,draft:true,prerelease:true,assets:rows.map((r,i)=>({
  name:r.path,id:i+1,state:"uploaded",size:r.bytes,digest:"sha256:"+r.sha256
 }))};
 const github={list:async()=>[{...draft,draft:false}],asset:async id=>new Response(data[draft.assets.find(a=>a.id===id).name])};
 return {map,data,draft,github};
}

function transport(f){
 const state={writes:[],reads:[],refs:[],head:commit,private:true,history:[],created:true};
 state.run=args=>{
  if(args[0]==="release"){
   assert.equal(args[1],"create");assert(args.includes("--draft"));assert(args.includes("--prerelease"));
   state.created=true;state.writes.push("create");return Buffer.alloc(0);
  }
  assert.equal(args[0],"api");
  const prefix="repos/"+privateRepository();
  const route=args.find(a=>a.startsWith(prefix)).slice(prefix.length);
  if(args.includes("PATCH")){
   assert.equal(route,"/releases/123");
   assert(args.includes("draft=false")&&args.includes("prerelease=true")&&args.includes("make_latest=false"));
   state.writes.push("publish");f.draft.draft=false;
  }
  if(route==="")return json({id:1481630439,full_name:privateRepository(),archived:false,private:state.private});
  if(route==="/branches/beta")return json({commit:{sha:state.head}});
  if(route==="/git/matching-refs/tags/"+tag)return json(state.refs);
  if(route==="/releases?per_page=100")return json([[...state.history,...(state.created?[f.draft]:[])]]);
  if(route==="/releases/123")return json(f.draft);
  const a=f.draft.assets.find(x=>route==="/releases/assets/"+x.id);
  assert(a&&Object.hasOwn(f.data,a.name));
  state.reads.push(a.name);
  return f.data[a.name];
 };
 return state;
}

test("Windows-only index supports both upgrade paths and leaves the full matrix contract strict",async()=>{
 const f=fixture();
 for(const current of ["0.1.0-beta.2","0.1.3"]){
  const next=await nextRelease(f.github,null,current,platform,key);
  assert.equal(next.version,version);
 }
 for(const other of ["linux-x64","darwin-arm64"])assert.equal(await nextRelease(f.github,null,"0.1.3",other,key),null);
 for(const change of [i=>i.schema="erafield-desktop/1",i=>i.installers["linux-x64"]=i.installers[platform]]){
  const {data}=fixture(change);
  assert.throws(()=>verifyIndex(data["desktop-index.json"],data["desktop-index.sig"],tag,key));
 }
});

test("Windows draft verification binds both signatures, pinned maps, predecessors and exact build",()=>{
 const f=fixture();
 assert.throws(()=>verifyWindowsMetadata(f.data,expected,f.map));
 assert.throws(()=>verifyWindowsMetadata(f.data,expected,json({assets:[]}),key));
 for(const change of [i=>i.commit="b".repeat(40),i=>i.geography.manifestSha256=sha("other"),
  i=>i.installers[platform].sha256=sha("other"),i=>i.installers[platform].from=["0.1.3"]]){
  const {data,map}=fixture(change);
  assert.throws(()=>verifyWindowsMetadata(data,expected,map,key));
 }
 for(const name of ["release-manifest.sig","desktop-index.sig"]){
  const {data,map}=fixture();data[name][0]^=1;
  assert.throws(()=>verifyWindowsMetadata(data,expected,map,key));
 }
});

test("only metadata is downloaded, local upload stays a draft and explicit publication rechecks the draft",()=>{
 for(const mode of ["upload","verify","publish"]){
  const f=fixture(),t=transport(f);
  t.created=mode!=="upload";
  const result=windowsDraft({expected,map:f.map,mode,files:["fixture"],setupHash:sha(Buffer.alloc(101,1))},t.run,key);
  assert.equal(result.published,mode==="publish");
  assert.deepEqual(t.writes,mode==="verify"?[]:[mode==="upload"?"create":"publish"]);
  assert.deepEqual(t.reads.sort(),Object.keys(f.data).sort());
 }
});

test("stale, duplicate, public, modified and replaced drafts refuse publication before any write",()=>{
 for(const mutate of [(f,t)=>t.private=false,(f,t)=>t.head="b".repeat(40),(f,t)=>t.created=false,
  (f,t)=>t.refs.push({ref:"refs/tags/"+tag}),(f,t)=>t.history.push(f.draft),
  (f,t)=>t.history.push({tag_name:"beta-v0.1.5",prerelease:true,draft:false}),
  f=>f.draft.prerelease=false,f=>f.draft.target_commitish="b".repeat(40),f=>f.draft.assets.pop(),
  f=>f.draft.assets.push({...f.draft.assets[0]}),f=>f.draft.assets[0].digest="sha256:"+sha("changed"),
  f=>f.draft.assets[1].size++,f=>f.data["desktop-index.json"][0]^=1]){
  const f=fixture(),t=transport(f);mutate(f,t);
  assert.throws(()=>windowsDraft({expected,map:f.map,mode:"publish"},t.run,key));
  assert.deepEqual(t.writes,[]);
 }
 const f=fixture(),t=transport(f);
 assert.throws(()=>windowsDraft({expected,map:f.map,mode:"publish"},args=>{
  const result=t.run(args);if(t.reads.length===4)f.draft.assets[0].size++;return result;
 },key));
 assert.deepEqual(t.writes,[]);
});

import {privateRepository} from "../scripts/erafield-private-repository.mjs";
test("dispatch must explicitly match the Windows route, private repository, SHA and publication checkbox",()=>{
 const env={GITHUB_ACTIONS:"true",GITHUB_SHA:commit,GITHUB_REPOSITORY:"erafield/erafield",GITHUB_REPOSITORY_ID:"1481630439",GITHUB_REF:"refs/heads/beta",
  GITHUB_EVENT_NAME:"workflow_dispatch",GH_TOKEN:"fixture",ERAFIELD_PUBLISH:"false"};
 const event={repository:{private:true,id:1481630439,full_name:"erafield/erafield"},inputs:{route:"windows-draft",publish:"false"}};
 assert.equal(dispatchMode(env,event,commit),"verify");
 const internal="erafield/erafield-internal",renamed={...env,GITHUB_REPOSITORY:internal};
 const renamedEvent={...event,repository:{...event.repository,full_name:internal}};
 assert.equal(dispatchMode(renamed,renamedEvent,commit),"verify");
 assert.throws(()=>dispatchMode(renamed,event,commit));
 assert.throws(()=>dispatchMode(renamed,{...renamedEvent,repository:{...renamedEvent.repository,id:1}},commit));
 for(const patch of [{GITHUB_REPOSITORY_ID:"1"},{GITHUB_REF:"refs/heads/main"},{GITHUB_SHA:"b".repeat(40)},{GITHUB_EVENT_NAME:"pull_request"},
  {ERAFIELD_PUBLISH:"true"},{ERAFIELD_PUBLISH:""},{GH_TOKEN:""}])assert.throws(()=>dispatchMode({...env,...patch},event,commit));
 event.inputs.publish=env.ERAFIELD_PUBLISH="true";
 assert.equal(dispatchMode(env,event,commit),"publish");
 event.repository.private=false;assert.throws(()=>dispatchMode(env,event,commit));
 event.repository.private=true;event.inputs.route="all-platforms";assert.throws(()=>dispatchMode(env,event,commit));
});
