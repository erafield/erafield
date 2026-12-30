import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {describeInstaller,renderPosix} from "../scripts/erafield-native-beta.mjs";
import {matrix,publishVerified} from "../scripts/erafield-publish-beta.mjs";
import {formats,installerName,sha} from "../electron/erafieldDesktopIndex.mjs";
import {compilerMatches} from "../scripts/erafield-rebuild-beta.mjs";
import {fingerprint} from "../scripts/erafield-release-custody.mjs";

const version="0.1.4",commit="c".repeat(40),run="4321";
const expected={channel:"beta",gameVersion:version,sourceCommit:commit};
const identity={schemaVersion:1,...expected,stage:"beta",platform:"desktop",build:"123",sourceState:"clean",baseCommit:commit};
test("every builder returns a matching receipt, run, architecture and installer",async t=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),"ef-build-"));
 t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
 const ctx={temp,version,commit,run,expected};
 const load=()=>matrix(ctx,file=>JSON.parse(fs.readFileSync(file)));
 let file;
 for(const target of Object.keys(formats)){
  await assert.rejects(load());
  const dir=path.join(temp,"erafield-matrix","erafield-beta-"+target+"-"+run);
  fs.mkdirSync(dir,{recursive:true});
  file=path.join(dir,installerName(version,target));
  fs.writeFileSync(file,"test "+target);
  const installer=await describeInstaller(file,["0.1.3"]);
  fs.writeFileSync(path.join(dir,"receipt.json"),JSON.stringify({schema:"erafield-native/1",target,run,identity,installer}));
  fs.writeFileSync(path.join(dir,"receipt.json.sig"),"inert");
 }
 assert.equal((await load()).files.size,3);
 fs.appendFileSync(file,"tampered");
 await assert.rejects(load(),/signed builder receipt/);
});
import {privateRepository} from "../scripts/erafield-private-repository.mjs";
test("beta publication requires an unchanged visibility, source, tag and complete uploads",()=>{
 const rows=Object.keys(formats).map(target=>({path:installerName(version,target),bytes:35,sha256:"e".repeat(64)}));
 const files=rows.map(r=>r.path);
 for(const visibility of ["private","public"])
 for(const fault of ["none","partial","moved","visibility","changed","inconsistent","fork","archived","wrong-id","duplicate","existing-tag","wrong-head"]){
  let draft=false,published=false;
  const release=()=>({draft:!published,prerelease:true,target_commitish:commit,id:42,html_url:"ok",tag_name:"beta-v"+version,
   assets:(fault==="partial"?rows.slice(1):rows).map(r=>({state:"uploaded",size:r.bytes,digest:"sha256:"+r.sha256,name:r.path}))});
  const run=args=>{
   if(args[0]==="release"){
    assert.ok(args.includes("--draft")&&args.includes("--prerelease"));
    const notes=args[args.indexOf("--notes")+1];
    assert.ok(notes.startsWith("## Download erafield"));
    const links=[...notes.matchAll(/\]\((https:\/\/github\.com\/[^)]+)\)/g)].map(m=>m[1]);
    assert.deepEqual(links,["exe","command","run"].map(ext=>
     "https://github.com/erafield/erafield/releases/download/beta-v"+version+"/erafield-beta-"+version+"-setup."+ext));
    assert.ok(notes.includes("Windows installer (.exe)")&&notes.indexOf("Windows installer (.exe)")<notes.indexOf("Setup is unsigned"));
    assert.ok(notes.includes("e".repeat(64))&&notes.includes(commit));
    assert.equal(notes.includes("Private beta"),visibility==="private");
    assert.equal(notes.includes("Sign in to GitHub"),visibility==="private");
    assert.equal(notes.includes("https://github.com/login/device"),visibility==="private");
    draft=true;return "";
   }
   if(args.includes("PATCH")){
    assert.ok(args.includes("make_latest=false")&&args.includes("prerelease=true"));
    published=true;return JSON.stringify(release());
   }
   const call=args.at(-1);
   if(call.endsWith("/branches/beta"))return JSON.stringify({commit:{sha:fault==="wrong-head"||draft&&fault==="moved"?"a".repeat(40):commit}});
   if(call.includes("matching-refs"))return JSON.stringify(fault==="existing-tag"?[{ref:"refs/tags/beta-v"+version}]:[]);
   if(call.endsWith("/releases/42"))return JSON.stringify(release());
   if(call.endsWith("?per_page=100"))return JSON.stringify([draft||fault==="duplicate"?[release()]:[]]);
   assert.equal(call,"repos/"+privateRepository());
   const observed=fault==="visibility"||draft&&fault==="changed"?(visibility==="private"?"public":"private"):visibility;
   return JSON.stringify({id:fault==="wrong-id"?1:1481630439,visibility:observed,
    private:fault==="inconsistent"?observed!=="private":observed==="private",full_name:privateRepository(),
    archived:fault==="archived",fork:fault==="fork"});
  };
  if(visibility==="public"){
   assert.throws(()=>publishVerified({version,commit,visibility},{rows,files},run),/Private test certificates/);
   assert.equal(draft,false);
  }
  const publish=()=>publishVerified({version,commit,visibility,privateCertificate:false},{rows,files},run);
  const success=fault==="none"&&(visibility==="private"||privateRepository()==="erafield/erafield");
  if(success)assert.equal(publish(),"ok");
  else assert.throws(publish);
  assert.equal(published,success,fault);
 }
});
test("POSIX installers pin the compressed image, executable archive and every local map",()=>{
 assert.equal(fingerprint,"ec3be3c40f22ecae740f4c0cfc5ad6a54a691631c1b5ad3e672b57fe26d58ba8");
 const map=fs.readFileSync(new URL("../scripts/map-assets.json",import.meta.url));
 const review={predecessors:{"0.1.3":"d".repeat(64)},payload:"e".repeat(64),archive:"f".repeat(64)};
 for(const target of ["darwin-arm64","linux-x64"]){
  const text=renderPosix({target,version,review,map});
  assert.ok(text.includes(sha(map)));
  assert.equal(Number(text.match(/tail -n \+(\d+)/)[1]),text.split("\n").length);
  assert.ok(text.includes("rollback")&&text.includes(review.payload));
  assert.doesNotMatch(text,/__[A-Z]+__|curl |wget |rm -r/);
  const bad=JSON.parse(map);bad.assets[0].path="../escape";
  assert.throws(()=>renderPosix({target,version,review,map:JSON.stringify(bad)}));
 }
});

test("the approved package must contain the actual clean compiler outputs",()=>{
 const entries=["dist/index.html","dist/assets/erafield-build.json","server/scenarioDiplomacyReview.generated.mjs"]
  .map(path=>({path,bytes:5,sha256:sha("hello")}));
 const plan={identity,archiveInventory:structuredClone(entries)};
 const receipt={status:"unreviewed-compiler-inputs",source:{head:commit,status:""},entries};
 assert.equal(compilerMatches(receipt,plan,expected).size,3);
 receipt.source.status=" M package.json";assert.throws(()=>compilerMatches(receipt,plan,expected));
 receipt.source.status="";
 entries[0].sha256=sha("changed");assert.throws(()=>compilerMatches(receipt,plan,expected));
});
