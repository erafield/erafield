import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {spawnSync} from "node:child_process";
import test from "node:test";
import {compilerOutputEntries,materializeCompilerInputs} from "../scripts/erafield-compiler-inputs.mjs";
import {auditToolchainArchives,toolchainPins} from "../scripts/erafield-offline-toolchain.mjs";
import {digest,verifyPayloadTree} from "../scripts/erafield-payload-stage.mjs";

const ROOT=path.resolve(fileURLToPath(new URL("../",import.meta.url)));
const marker='<head><meta name="erafield-private-renderer" content="desktop"></head>';
const outputs=()=>[{type:"asset",fileName:"index.html",source:marker},{type:"chunk",fileName:"assets/main.js",code:"export const a=1;"},{type:"asset",fileName:"assets/runtime.wasm",source:new Uint8Array([0,97,115,109])}];
function temp(t){
  const base=fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),"erafield-offline-test-"));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  return base;
}
function write(root,p,b){
  const file=path.join(root,p);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,b);return file;
}
test("compiler output plan allows only visible private renderer and valid emitted assets",()=>{
  assert.equal(compilerOutputEntries(outputs()).size,3);
  for(const name of ["engine.html","assets/regions.pmtiles","assets/cities-seed.json","assets/regions.geojson","assets/main.js.map","../save.json","assets/CON.txt"]){
    assert.throws(()=>compilerOutputEntries([...outputs(),{type:"asset",fileName:name,source:"bad"}]));
  }
  assert.throws(()=>compilerOutputEntries([...outputs(),outputs()[0]]),/Duplicate/);
  assert.throws(()=>compilerOutputEntries([...outputs(),{type:"chunk",fileName:"assets/MAIN.js",code:"other"}]),/Case-colliding/);
  assert.throws(()=>compilerOutputEntries(outputs().slice(1)),/Missing private/);
});
test("compiler materializes an exact unapproved inventory outside source and never overwrites an earlier workspace",async t=>{
  const base=temp(t),source=path.join(base,"source"),parent=path.join(base,"qa");
  fs.mkdirSync(source);fs.mkdirSync(parent);
  const a={sourceRoot:source,workspaceParent:parent,compile:async()=>outputs(),buildBundle:p=>fs.writeFileSync(p,"export const fixture=true;"),snapshot:()=>({head:"fixture"})};
  const first=await materializeCompilerInputs(a),second=await materializeCompilerInputs(a);
  assert.notEqual(first.workspace,second.workspace);
  assert.deepEqual(first.receipt,second.receipt);
  assert.equal(first.receipt.entries.length,4);
  assert.equal(first.receipt.status,"unreviewed-compiler-inputs");
  assert.equal(first.receipt.installerProduced,false);
  verifyPayloadTree(first.input,first.receipt.entries);
  assert.deepEqual(fs.readdirSync(source),[]);
  assert.equal(fs.existsSync(path.join(first.input,"dist","engine.html")),false);
  assert.ok(fs.existsSync(path.join(first.input,"server","scenarioDiplomacyReview.generated.mjs")));
  await assert.rejects(materializeCompilerInputs({...a,workspaceParent:source}),/disjoint/);
});
test("changed source snapshot cannot produce a successful materialization receipt",async t=>{
  const base=temp(t),source=path.join(base,"source"),parent=path.join(base,"qa");
  fs.mkdirSync(source);fs.mkdirSync(parent);
  let snapshot=0;
  await assert.rejects(materializeCompilerInputs({sourceRoot:source,workspaceParent:parent,compile:async()=>outputs(),buildBundle:p=>fs.writeFileSync(p,"fixture"),snapshot:()=>++snapshot}),error=>/snapshot changed/.test(error.cause?.message));
  assert.equal(fs.readdirSync(parent).length,1);
  assert.ok(!fs.existsSync(path.join(parent,fs.readdirSync(parent)[0],"compiler-receipt.json")));
});
function auditFixture(t){
  const root=temp(t);
  const contents=["electron fixture","nsis fixture","resources fixture","7zip fixture"];
  const names=["electron-v44.1.1-win32-x64.zip","nsis-3.0.4.1.7z","nsis-resources-3.4.1.7z","7zip-win-x64.tar.gz"];
  const pins=contents.map(x=>digest(Buffer.from(x)));
  const lock={packages:{}};
  for(const name of ["electron","electron-builder","app-builder-lib"]){
    const version=name==="electron"?"44.1.1":"26.15.3";
    lock.packages["node_modules/"+name]={version,integrity:"sha512-fixture"};
    write(root,"node_modules/"+name+"/package.json",JSON.stringify({name,version}));
  }
  write(root,"package-lock.json",JSON.stringify(lock));
  write(root,"node_modules/electron/checksums.json",JSON.stringify({[names[0]]:pins[0]}));
  write(root,"node_modules/app-builder-lib/out/toolsets/windows.js",
    'getBinFromUrl)("nsis-3.0.4.1", "nsis-3.0.4.1.7z", "'+pins[1]+'")\ngetBinFromUrl)("nsis-resources-3.4.1", "nsis-resources-3.4.1.7z", "'+pins[2]+'")');
  write(root,"node_modules/app-builder-lib/out/toolsets/7zip.js",'"7zip-win-x64.tar.gz": "'+pins[3]+'"');
  return {root,files:names.map((n,i)=>write(root,"cache/"+n,contents[i]))};
}
test("local archive audit matches installed lock/checksum references without granting acceptance",t=>{
  const {root,files}=auditFixture(t);
  const result=auditToolchainArchives(root,files);
  assert.equal(result.archives.length,4);
  assert.equal(result.toolchainAccepted,false);
  assert.equal(result.installerAccepted,false);
  assert.throws(()=>auditToolchainArchives(root,files.slice(1)),/four local archives/);
  assert.throws(()=>auditToolchainArchives(root,[files[1],files[0],...files.slice(2)]),/Unexpected tool archive name/);
  fs.appendFileSync(files[0],"tamper");
  assert.throws(()=>auditToolchainArchives(root,files),/checksum mismatch/);
});
test("ambiguous checksum or changed tool version is refused; actual installed references resolve",t=>{
  const {root}=auditFixture(t);
  const ref=path.join(root,"node_modules/app-builder-lib/out/toolsets/windows.js");
  fs.appendFileSync(ref,"\n"+fs.readFileSync(ref,"utf8"));
  assert.throws(()=>toolchainPins(root),/ambiguous/);
  write(root,"node_modules/electron/package.json",JSON.stringify({name:"electron",version:"0.0.0"}));
  assert.throws(()=>toolchainPins(root),/differs from lock/);
  const actual=toolchainPins(ROOT);
  assert.equal(actual.pins.length,4);
  assert.equal(actual.pins[0].name,"electron-v"+actual.packages.electron.version+"-win32-x64.zip");
});
test("offline QA commands have no implicit fixture or installer execution path",()=>{
  for(const p of ["scripts/erafield-compiler-inputs.mjs","scripts/erafield-offline-toolchain.mjs","scripts/erafield-offline-nsis-fixture.mjs"]){
    const run=spawnSync(process.execPath,[p],{cwd:ROOT,encoding:"utf8"});
    assert.ifError(run.error);assert.equal(run.status,1,p);
  }
  const compile=fs.readFileSync(path.join(ROOT,"scripts/erafield-compile-desktop.mjs"),"utf8");
  assert.match(compile,/rollupOptions: \{ input: path\.join\(root,"index\.html"\) \}/);
  assert.match(compile,/Unexpected hidden engine entry/);
});
