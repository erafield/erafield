import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {fileURLToPath} from "node:url";
import {digest} from "../scripts/erafield-payload-stage.mjs";
import {addRuntimeDependencies,checkRuntimeLock,replacedDependency,reviewRuntimeDependencies} from "../scripts/desktop/runtime-dependencies.mjs";

const root=fileURLToPath(new URL("../",import.meta.url));
const read=file=>JSON.parse(fs.readFileSync(new URL("../"+file,import.meta.url)));
const row=(path,bytes)=>({path,bytes:bytes.length,sha256:digest(bytes)});

test("desktop lock review permits version promotion only and never mutates the lock",()=>{
  const lock=read("package-lock.json"),before=structuredClone(lock);
  checkRuntimeLock(lock);
  assert.deepEqual(lock,before);
  lock.version=lock.packages[""].version="1.0.0";
  checkRuntimeLock(lock);
  lock.packages["node_modules/proxy-addr"].version="2.0.7";
  assert.throws(()=>checkRuntimeLock(lock),/Review changed runtime lock/);
});

test("the desktop patch includes the complete locked parser, charset, query and proxy packages",()=>{
  const lock=read("package-lock.json");
  const files=new Map();
  addRuntimeDependencies(root,(name,bytes)=>files.set(name,bytes));
  const names=["body-parser","body-parser/node_modules/content-type","iconv-lite","proxy-addr","qs"];
  for(const name of names){
    const dir="node_modules/"+name;
    assert.equal(JSON.parse(files.get(dir+"/package.json")).version,lock.packages[dir].version);
    assert(files.has(dir+"/LICENSE")||files.has(dir+"/LICENSE.md"));
  }
  assert(!files.has("node_modules/qs/eslint.config.mjs"));
  assert(replacedDependency("node_modules/qs/eslint.config.mjs"));
  assert(!replacedDependency("node_modules/qs-other/index.js"));
  assert(!replacedDependency("node_modules/express/index.js"));
});

test("review rejects stale, missing, duplicate, altered and injected desktop dependencies",()=>{
  const kept=row("node_modules/express/index.js",Buffer.from("original"));
  const stale=row("node_modules/proxy-addr/index.js",Buffer.from("old"));
  const foundation=[kept,stale],updated=[kept];
  addRuntimeDependencies(root,(name,bytes)=>updated.push(row(name,bytes)));
  const review=rows=>reviewRuntimeDependencies(rows,foundation);
  assert.match(review(updated),/^[a-f0-9]{64}$/);
  assert.equal(review([...updated].reverse()),review(updated));
  assert.throws(()=>review(foundation));
  assert.throws(()=>review(updated.slice(1)));
  assert.throws(()=>review(updated.slice(0,-1)));
  assert.throws(()=>review([...updated,updated[1]]));
  assert.throws(()=>review(updated.map(r=>r.path===stale.path?stale:r)));
  assert.throws(()=>review([{...kept,bytes:0},...updated.slice(1)]));
  for(const path of ["node_modules/qs/extra.js","node_modules/unlisted/index.js"]){
    assert.throws(()=>review([...updated,{...kept,path}]));
  }
});

test("all nested copies stay outside the reviewed critical ranges in the root and Android locks",()=>{
  const minimum=new Map([["vite",[7,3,8]],["cross-spawn",[7,1,1]],["proxy-addr",[2,0,8]],
    ["@capacitor/android",[7,6,9]],["handlebars",[4,7,10]],["tar",[7,5,19]]]);
  for(const file of ["package-lock.json","mobile/package-lock.json"]){
    const {packages}=read(file);
    for(const [location,entry] of Object.entries(packages)){
      const floor=minimum.get(location.split("node_modules/").at(-1));
      if(!floor)continue;
      assert.match(entry.version,/^\d+\.\d+\.\d+$/);
      const parts=entry.version.split(".").map(Number);
      const first=parts.findIndex((value,i)=>value!==floor[i]);
      assert(first===-1||parts[first]>floor[first],file+" "+location+" "+entry.version);
    }
  }
});
