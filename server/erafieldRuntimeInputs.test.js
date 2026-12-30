import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createHash} from "node:crypto";
import test from "node:test";
import {c} from "tar";
import JSZip from "jszip";
import {cacheContentPath,readRuntimeTarball,staticCandidatePath} from "../scripts/erafield-runtime-inputs.mjs";
import {inspectElectronZip,assembleElectronFixture} from "../scripts/erafield-electron-image-fixture.mjs";
import {digest,verifyPayloadTree} from "../scripts/erafield-payload-stage.mjs";

function temp(t){
  const base=fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),"erafield-runtime-fixture-"));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));return base;
}
const integrity=b=>"sha512-"+createHash("sha512").update(b).digest("base64");
test("runtime cache lookup is bound to valid canonical integrity, never an arbitrary path",()=>{
  const b=Buffer.from("fixture"),i=integrity(b),h=createHash("sha512").update(b).digest("hex");
  assert.equal(cacheContentPath("cache",i),path.join("cache","content-v2","sha512",h.slice(0,2),h.slice(2,4),h.slice(4)));
  for(const s of ["sha1-abc","sha512-abc","sha512-../file","sha256-","https://example.com"]) assert.throws(()=>cacheContentPath("cache",s));
});
async function makeTar(t,extra={}){
  const base=temp(t),pkg=path.join(base,"package");fs.mkdirSync(pkg);
  const files={"package.json":JSON.stringify({name:"fixture",version:"1.0.0"}),"index.js":"module.exports=1;","LICENSE":"fixture notice",".eslintrc":"{}","index.js.map":"{}",...extra};
  for(const [p,b] of Object.entries(files)){const f=path.join(pkg,p);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,b);}
  const archive=path.join(base,"fixture.tgz");
  await c({cwd:base,file:archive,gzip:true},Object.keys(files).map(p=>"package/"+p));
  return fs.readFileSync(archive);
}
test("verified npm tar bytes, metadata, notices and explicit exclusions",async t=>{
  const b=await makeTar(t),expected={name:"fixture",version:"1.0.0"},p="node_modules/fixture";
  const result=await readRuntimeTarball(b,integrity(b),p,expected);
  assert.deepEqual([...result.files.keys()].sort(),[p+"/LICENSE",p+"/index.js",p+"/package.json"]);
  assert.deepEqual(result.omitted,[".eslintrc","index.js.map"]);
  await assert.rejects(readRuntimeTarball(b,integrity(Buffer.from("different")),p,expected),/integrity mismatch/);
  await assert.rejects(readRuntimeTarball(b,integrity(b),p,{...expected,version:"2.0.0"}),/identity mismatch/);
});
test("unexpected native binaries, nested packages and unknown hidden paths fail closed",async t=>{
  for(const p of ["addon.node","node_modules/foreign/index.js",".secret"]){
    const b=await makeTar(t,{[p]:"bad"});
    await assert.rejects(readRuntimeTarball(b,integrity(b),"node_modules/fixture",{name:"fixture",version:"1.0.0"}));
  }
});
test("static candidates include translated packs and offline visual sets, not restricted geometry, models or brand art",()=>{
  assert.equal(staticCandidatePath("public/lang/prompts/fr.json"),"dist/lang/prompts/fr.json");
  assert.equal(staticCandidatePath("public/lang/fr.json"),"dist/lang/fr.json");
  assert.equal(staticCandidatePath("public/assets/colors.json"),"dist/assets/colors.json");
  assert.equal(staticCandidatePath("public/fonts/OFL-Cinzel.txt"),"dist/fonts/OFL-Cinzel.txt");
  assert.equal(staticCandidatePath("build-erafield/icon.png"),"dist/logo.png");
  assert.equal(staticCandidatePath("public/brands/gemini.png"),null);
  for(const name of ["erafield-twins.svg","commandcode.svg","README.md"]) assert.equal(staticCandidatePath("public/brands/"+name),"dist/brands/"+name);
  assert.equal(staticCandidatePath("public/brands/unreviewed.png"),null);
  for(const name of ["manifest.json","icon-16.png","icon-32.png","icon-48.png","icon-192.png","icon-512.png"]) assert.equal(staticCandidatePath("public/"+name),"dist/"+name);
  for(const p of ["public/flags/fr.svg","public/flags/w160/fr.png","public/flags/README.md","public/offline-relief/0/0/0.jpg","public/offline-relief/SOURCE.txt"]) assert.equal(staticCandidatePath(p),"dist/"+p.slice(7),p);
  for(const p of ["public/flags/../fr.svg","public/offline-relief/4/0/0.jpg","public/offline-relief/0/7/7.jpg","public/models/model.onnx","public/assets/regions.pmtiles","public/audio/song.mp3","public/logo.png","public/icon-64.png","public/lang/prompts/../../private.json"]) assert.equal(staticCandidatePath(p),null,p);
});
async function electronZip(extra={}){
  const zip=new JSZip();
  const files={"electron.exe":"MZfixture","version":"44.1.1","LICENSE":"fixture notice","LICENSES.chromium.html":"fixture chromium notice","resources/default_app.asar":"default app","icudtl.dat":"fixture","resources.pak":"fixture","locales/en-US.pak":"fixture",...extra};
  for(const [p,b] of Object.entries(files))zip.file(p,b);
  return zip.generateAsync({type:"nodebuffer"});
}
test("Electron archive identity and allowed file layout are enforced",async()=>{
  const b=await electronZip();
  assert.equal((await inspectElectronZip(b,digest(b),"44.1.1")).names.length,8);
  await assert.rejects(inspectElectronZip(b,"0".repeat(64),"44.1.1"),/digest mismatch/);
  await assert.rejects(inspectElectronZip(b,digest(b),"0.0.0"),/version mismatch/);
  for(const p of ["resources/app.asar","../../escape.dll","other.exe"]){
    const wrong=await electronZip({[p]:"bad"});
    await assert.rejects(inspectElectronZip(wrong,digest(wrong),"44.1.1"));
  }
});
test("synthetic application image replaces the default app with an inert verified archive",async t=>{
  const base=temp(t),source=path.join(base,"source"),parent=path.join(base,"qa");fs.mkdirSync(source);fs.mkdirSync(parent);
  const b=await electronZip(),args={sourceRoot:source,workspaceParent:parent,zipBytes:b,sha256:digest(b),version:"44.1.1"};
  const result=await assembleElectronFixture(args);
  assert.equal(result.receipt.inventory.length,8);
  assert.equal(result.receipt.gameIncluded,false);
  assert.equal(result.receipt.executableLaunched,false);
  assert.equal(result.receipt.toolchainAccepted,false);
  assert.ok(fs.existsSync(path.join(result.image,"erafield-qa-fixture.exe")));
  assert.ok(!fs.existsSync(path.join(result.image,"electron.exe")));
  assert.ok(!fs.existsSync(path.join(result.image,"resources/default_app.asar")));
  assert.match(fs.readFileSync(path.join(result.workspace,"synthetic-app/main.cjs"),"utf8"),/^throw new Error/);
  verifyPayloadTree(result.image,result.receipt.inventory);
  await assert.rejects(assembleElectronFixture({...args,workspaceParent:source}),/disjoint/);
  const other=await assembleElectronFixture(args);
  assert.notEqual(other.workspace,result.workspace);
  assert.deepEqual(other.receipt,result.receipt);
  assert.deepEqual(fs.readdirSync(source),[]);
});
