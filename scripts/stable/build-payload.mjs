// Start from the stable checkout and fresh desktop compiler outputs. Only specific
// pinned inputs that cannot be rebuilt from this checkout come from the foundation.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {MODERN_DAY_REGIONS} from "../../server/modernDaySeed.js";
import {packedRegions,packRegions} from "../desktop/packed-map.mjs";
import {digest,requiredPayloadSourcePaths,safeRelative,validateInventory,verifyPayloadTree} from "../erafield-payload-stage.mjs";
import {staticCandidatePath} from "../erafield-runtime-inputs.mjs";
import {addRuntimeDependencies,checkRuntimeLock,replacedDependency,reviewRuntimeDependencies} from "../desktop/runtime-dependencies.mjs";
import {runtimePlan} from "../erafield-runtime-manifest.mjs";

const mapPin="c3f4905a49eba2ae6cf17683e7e3c56064d55233477df2d22541bfaace8876c4";
const launchName="electron/erafield-connected-launch.json";
const geographyName="electron/erafield-desktop-geography.json";
const notices="THIRD_PARTY_NOTICES.txt";
const read=fs.readFileSync,join=path.join;
export const encode=value=>Buffer.from(JSON.stringify(value,null,2)+"\n");
export const row=(name,bytes)=>({path:name,bytes:bytes.length,sha256:digest(bytes)});

export function stableManifest(root){
  const pkg=JSON.parse(read(join(root,"package.json")));
  const lock=JSON.parse(read(join(root,"package-lock.json")));
  const {manifest}=runtimePlan(pkg,lock);
  checkRuntimeLock(lock);
  assert.equal(digest(read(join(root,"scripts/map-assets.json"))),mapPin,"Review changed map inputs");
  assert.equal(manifest.erafieldChannel,"stable");
  return {...manifest,main:"electron/erafieldConnectedMain.mjs"};
}

function sourceFiles(root,commit){
  const tree=execFileSync("git",["-C",root,"ls-tree","-r","-z",commit],{encoding:"utf8",maxBuffer:32*1024*1024});
  const files=new Map();
  for(const entry of tree.split("\0")){
    const match=/^100(?:644|755) blob ([a-f0-9]{40})\t(.+)$/.exec(entry);
    if(match)files.set(match[2],match[1]);
  }
  function tracked(name){
    const bytes=read(join(root,safeRelative(name)));
    const blob=createHash("sha1").update("blob "+bytes.length+"\0").update(bytes).digest("hex");
    assert.equal(blob,files.get(name),"Source differs from reviewed commit: "+name);
    return bytes;
  }
  return {files,tracked};
}

export function stablePayload({root,base,historic,launch,workspace,identity,write}){
  const input=join(workspace,"input");
  const receipt=JSON.parse(read(join(workspace,"compiler-receipt.json")));
  assert.equal(receipt.source.head,identity.sourceCommit);
  assert.equal(receipt.source.status,"");
  verifyPayloadTree(input,receipt.entries);
  assert.deepEqual(JSON.parse(read(join(input,"dist/assets/erafield-build.json"))),identity);

  const manifest=stableManifest(root);
  assert.equal(manifest.version,identity.gameVersion);
  const {files,tracked}=sourceFiles(root,identity.sourceCommit);
  const foundation=new Map(historic.archiveInventory.map(r=>[r.path,r]));
  function held(name){
    const bytes=read(join(base,"payload",safeRelative(name)));
    assert.deepEqual(row(name,bytes),foundation.get(name),"Foundation mismatch: "+name);
    return bytes;
  }
  const inventory=[];
  function add(name,bytes){
    if(name===MODERN_DAY_REGIONS){
      name=packedRegions;
      bytes=packRegions(bytes);
    }
    safeRelative(name);
    inventory.push(row(name,bytes));
    write(name,bytes);
  }
  const required=requiredPayloadSourcePaths(root,"connected-quarantined");
  required.add("electron/erafieldDesktopGate.cjs");
  for(const name of required){
    if(name===launchName){
      assert.equal(JSON.parse(tracked(name)).status,"blocked");
      add(name,launch);
    }else if(name===geographyName){
      add(name,held(name));
    }else if(!files.has(name)){
      assert(name.startsWith("server/seed/")&&name.endsWith(".geojson"),"Untracked input: "+name);
      const bytes=read(join(root,safeRelative(name)));
      assert.deepEqual(row(name,bytes),foundation.get(name),"Unapproved seed: "+name);
      add(name,bytes);
    }else add(name,tracked(name));
  }
  for(const name of files.keys()){
    const destination=staticCandidatePath(name);
    if(destination)add(destination,tracked(name));
  }
  for(const item of receipt.entries){
    const bytes=read(join(input,item.path));
    assert.deepEqual(row(item.path,bytes),item);
    add(item.path,bytes);
  }
  addRuntimeDependencies(root,add);
  for(const name of foundation.keys()){
    if(replacedDependency(name))continue;
    if(/^(?:node_modules|fmg\/dist|dist\/audio)\//.test(name))add(name,held(name));
  }
  add(notices,Buffer.concat([
    Buffer.from("erafield "+identity.gameVersion+" | Third-party notices\n\nBundled atlas attribution follows. Historical acknowledgments are preserved below with their original heading.\n\n"),
    tracked("public/offline-atlas/SOURCE.txt"),Buffer.from("\n\n"),held(notices)
  ]));
  add("package.json",encode(manifest));
  validateInventory(inventory);
  reviewRuntimeDependencies(inventory,historic.archiveInventory);
  return inventory.sort((a,b)=>a.path<b.path?-1:1);
}
