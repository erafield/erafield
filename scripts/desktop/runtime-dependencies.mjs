// The immutable build foundation predates these fixes. Replace just the four
// package directories below from npm ci, including body-parser's content-type.
// Signing runs without npm. It checks the same inventory pin independently.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const roots=["body-parser","iconv-lite","proxy-addr","qs"].map(name=>"node_modules/"+name+"/");
export const replacedDependency=name=>roots.some(prefix=>name.startsWith(prefix));
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
const byPath=(a,b)=>a.path<b.path?-1:a.path>b.path?1:0;
const fingerprint=rows=>sha(JSON.stringify(rows));

// These are the sorted {path,bytes,sha256} rows from readRuntimeTarball for
// the five changed entries of runtimePlan. Keep all licences and notices.
const replacementPin="7c67c79b1695bcdc8e43893c7f8829b8ea5d908abd3244041894b59d3edc07c4";
const lockPin="35fecc8b15e67cdc5e4595532780ab22902027492f04dd18714516ecf25cf338";

export function checkRuntimeLock(lock){
  const copy=structuredClone(lock);
  delete copy.version;
  delete copy.packages[""].version;
  assert.equal(sha(JSON.stringify(copy)),lockPin,"Review changed runtime lock and desktop inputs");
}

function checkReplacements(rows){
  assert.equal(fingerprint(rows),replacementPin,"Unreviewed desktop dependency files");
}

// Collect bytes before adding any of them to the image. Never follow links
// or pick up a source map or development dot files omitted from the review.
export function addRuntimeDependencies(root,add){
  const files=[];
  function walk(dir){
    const folder=path.resolve(root,dir);
    assert.equal(path.relative(folder,fs.realpathSync.native(folder)),"","Linked dependency folder");
    assert(fs.lstatSync(folder).isDirectory());
    for(const entry of fs.readdirSync(folder,{withFileTypes:true})){
      if(entry.name.startsWith(".")||entry.name.endsWith(".map"))continue;
      const name=dir+entry.name;
      if(entry.isDirectory()){walk(name+"/");continue;}
      const file=path.join(folder,entry.name),stat=fs.lstatSync(file);
      assert(entry.isFile()&&stat.isFile()&&stat.nlink===1&&stat.size<=1024*1024,"Unexpected dependency input");
      const bytes=fs.readFileSync(file);
      files.push({path:name,bytes});
    }
  }
  for(const dir of roots)walk(dir);
  files.sort(byPath);
  checkReplacements(files.map(({path,bytes})=>({path,bytes:bytes.length,sha256:sha(bytes)})));
  for(const file of files)add(file.path,file.bytes);
}

// Both channels must retain every other bundled module byte for byte. Reject
// additions as well as modifications, removals and stale foundation copies.
export function reviewRuntimeDependencies(inventory,foundation){
  const modules=rows=>rows.filter(r=>r.path.startsWith("node_modules/")).sort(byPath);
  const updated=modules(inventory);
  const retained=r=>!replacedDependency(r.path);
  checkReplacements(updated.filter(r=>replacedDependency(r.path)));
  assert.deepEqual(updated.filter(retained),modules(foundation).filter(retained),"Unreviewed bundled runtime change");
  return fingerprint(updated);
}
