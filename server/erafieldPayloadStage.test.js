import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { spawnSync } from "node:child_process";
import asar from "@electron/asar";
import { runtimePlan, PRIVATE_RUNTIME_DEPENDENCIES, PRIVATE_RUNTIME_ENTRY_FILES } from "../scripts/erafield-runtime-manifest.mjs";
import { digest, safeRelative, requiredPayloadSourcePaths, prepareReviewedPayload, verifyPayloadTree, CONNECTED_PAYLOAD_SOURCE_PATHS } from "../scripts/erafield-payload-stage.mjs";
import { verifyPayloadArchive, createVerifiedPayloadArchive } from "../scripts/erafield-payload-archive.mjs";
import { readPayloadApproval, PAYLOAD_ACCEPTANCE } from "../scripts/erafield-payload-command.mjs";
import { REQUIRED_SEEDS, DESKTOP_ASSET_PATHS } from "../scripts/erafield-desktop-assets.mjs";
import { PREPARED_MARK } from "../scripts/fmg-vendor.mjs";
import { FMG_PIN_PATH, FMG_UPSTREAM_COMMIT, FMG_BRIDGE_MARK } from "./erafieldFmgAssets.js";
import { staticCandidatePath } from "../scripts/erafield-runtime-inputs.mjs";
import { buildScenarioDiplomacyServerBundle } from "../scripts/package-desktop.mjs";

const ROOT = path.resolve(fileURLToPath(new URL("../", import.meta.url)));
const json = value => Buffer.from(JSON.stringify(value));
const row = (p,b) => ({path:p,bytes:b.length,sha256:digest(b)});
function write(root,p,value) {
  const b = Buffer.isBuffer(value)?value:Buffer.from(value);
  const target=path.join(root,p);
  fs.mkdirSync(path.dirname(target),{recursive:true});
  fs.writeFileSync(target,b);
  return row(p,b);
}
function fixture(t, version="0.0.0") {
  const base=fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),"erafield-stage-test-"));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  const [source,input,geography,parent]=["source","input","geo","work"].map(n=>path.join(base,n));
  for (const dir of [source,input,geography,parent]) fs.mkdirSync(dir);
  const sourceRows=new Map(), inputRows=new Map();
  const src=(p,b)=>sourceRows.set(p,write(source,p,b));
  const inp=(p,b)=>inputRows.set(p,write(input,p,b));
  src("server/server.js","// synthetic server");
  src("server/scenarioDiplomacyReview.js","// synthetic adapter");
  src("electron/erafieldDesktopGate.cjs",'throw Error("fixture quarantine")');
  for (const p of requiredPayloadSourcePaths(source)) if (!sourceRows.has(p)) src(p,"fixture: "+p);
  const assets=DESKTOP_ASSET_PATHS.map(p=>write(geography,p,"fixture: "+p));
  const map=json({assets});
  src("scripts/map-assets.json",map);
  src("electron/erafield-desktop-geography.json",json({
    status:"approved-private-desktop",reviewedBy:"synthetic fixture only",geographyEvidence:"synthetic",
    manifestSha256:digest(map),seedSha256:Object.fromEntries(REQUIRED_SEEDS.map(p=>[p,sourceRows.get(p).sha256])),
  }));
  const deps=Object.fromEntries(PRIVATE_RUNTIME_DEPENDENCIES.map(n=>[n,"^1.0.0"]));
  const pkg={name:"erafield",private:true,version,erafieldChannel:version.includes("-")?"beta":"stable",license:"AGPL-3.0-or-later",main:"electron/erafieldDesktopMain.cjs",dependencies:deps};
  const lock={name:pkg.name,lockfileVersion:3,packages:{"":{name:pkg.name,version:pkg.version,dependencies:deps}}};
  for (const n of PRIVATE_RUNTIME_DEPENDENCIES) lock.packages["node_modules/"+n]={version:"1.0.1",integrity:"sha512-Zml4dHVyZQ=="};
  lock.packages["node_modules/express"].dependencies={fixturedep:"^2.0.0"};
  lock.packages["node_modules/express/node_modules/fixturedep"]={version:"2.0.0",integrity:"sha512-Zml4dHVyZQ=="};
  const plan=runtimePlan(pkg,lock);
  const packageHash=write(source,"package.json",json(pkg)).sha256;
  const lockHash=write(source,"package-lock.json",json(lock)).sha256;
  for (const [p,m] of Object.entries(plan.packages)) {
    inp(p+"/package.json",json({name:m.name,version:m.version,main:"index.js"}));
    inp(p+"/index.js","module.exports = {};");
    inp(p+"/LICENSE","fixture notice");
  }
  for (const p of PRIVATE_RUNTIME_ENTRY_FILES) inp(p,"// fixture entrypoint");
  inp("THIRD_PARTY_NOTICES.txt","synthetic fixture notices, not a licence clearance");
  inp("dist/index.html",'<head><meta name="erafield-private-renderer" content="desktop"><meta name="erafield-game-version" content="'+version+'"><meta name="erafield-release-channel" content="'+pkg.erafieldChannel+'"></head>');
  inp("dist/assets/erafield-build.json",json({schemaVersion:1,gameVersion:pkg.version,channel:version.endsWith("-alpha.0")?"beta":"stable",stage:version.endsWith("-alpha.0")?"development":"stable",platform:"desktop",build:"1",sourceState:"unknown",sourceCommit:null,baseCommit:null}));
  inp("dist/assets/main.js","// fixture");
  inp("dist/lang/prompts/fr.json",json({fixture:"translation"}));
  inp("fmg/dist/index.html","<!-- "+PREPARED_MARK+" "+FMG_BRIDGE_MARK+" -->");
  inp("fmg/dist/main.js","// fixture");
  inp("fmg/dist/LICENSE","fixture notice");
  const historical=[...inputRows.values()].filter(e=>e.path.startsWith("fmg/dist/")).map(e=>({...e,path:e.path.slice(9)}));
  inp("fmg/dist/erafield-bridge.js","// synthetic bridge");
  const privateEntries=[...inputRows.values()].filter(e=>e.path.startsWith("fmg/dist/")).map(e=>({...e,path:e.path.slice(9)}));
  src(FMG_PIN_PATH,json({schemaVersion:1,upstreamCommit:FMG_UPSTREAM_COMMIT,upstreamTreeSha256:"0".repeat(64),historical,privateEntries}));
  inp("server/scenarioDiplomacyReview.generated.mjs","export const fixture = true;");
  const review={status:"approved-private-payload",reviewedBy:"synthetic fixture only",sourceEvidence:"fixture",dependencyEvidence:"fixture",rendererEvidence:"fixture",vendorEvidence:"fixture",packageSha256:packageHash,lockSha256:lockHash};
  const args=(change=()=>{})=>{
    const r={...review,entries:[...sourceRows.values(),...inputRows.values()].map(e=>({...e}))};
    change(r);
    const reviewBytes=json(r);
    return {sourceRoot:source,inputRoot:input,geographyRoot:geography,workspaceParent:parent,reviewBytes,expectedReviewSha256:digest(reviewBytes)};
  };
  return {source,input,geography,parent,args,src,inp,plan,pkg,lock};
}

test("actual lock resolves only the native runtime and its locked transitive closure",()=>{
  const pkg=JSON.parse(fs.readFileSync(path.join(ROOT,"package.json")));
  const lock=JSON.parse(fs.readFileSync(path.join(ROOT,"package-lock.json")));
  const plan=runtimePlan(pkg,lock);
  assert.deepEqual(Object.keys(plan.manifest.dependencies),PRIVATE_RUNTIME_DEPENDENCIES);
  assert.equal(Object.keys(plan.packages).length,82);
  assert.ok(plan.packages["node_modules/body-parser/node_modules/content-type"]);
  for (const n of ["electron","electron-builder","electron-updater","vite","react","maplibre-gl"]) assert.ok(!plan.packages["node_modules/"+n]);
  assert.equal(plan.manifest.build,undefined);
  assert.equal(plan.manifest.scripts,undefined);
  assert.equal(plan.manifest.optionalDependencies,undefined);
  for (const p of PRIVATE_RUNTIME_ENTRY_FILES) assert.ok(fs.statSync(path.join(ROOT,p)).isFile(),p);
  const source=requiredPayloadSourcePaths(ROOT);
  assert.ok(source.has("server/server.js"));
  assert.ok(source.has("server/erafieldNetworkPolicy.js"));
  assert.ok(source.has("server/seed/default/world.json"));
  assert.ok(source.has("server/modernDaySeed.js"));
  for (const layer of ["regions", "cities"]) {
    assert.ok(source.has("server/seed/default/modern-day-2016/" + layer + ".geojson"));
  }
  for (const suffix of [".geojson", ".json", ".LICENSE.txt"]) {
    assert.ok(source.has("server/seed/earlier/erafield-modern-day-2016-v1" + suffix));
  }
  assert.ok(!source.has("server/seed/default/storage/world.json"));
  // The earlier map is held outside source control. For an offline checkout
  // verify the existing release input in place, without staging any geography.
  const held="server/seed/earlier/modern-day-world-2026-10-v1.geojson";
  assert.ok(source.has(held));
  for (const p of source) if (!REQUIRED_SEEDS.includes(p)) {
    let file=path.join(ROOT,p);
    if (p===held && !fs.existsSync(file) && process.env.ERAFIELD_REVIEWED_SEED_ROOT) {
      file=path.join(process.env.ERAFIELD_REVIEWED_SEED_ROOT,"earlier",path.basename(p));
      assert.equal(digest(fs.readFileSync(file)),"34ce5561b5a9a8de69619b98ce8ada89c39457cf3ae7a65b8a28121e19a27c4a");
    }
    assert.ok(fs.statSync(file).isFile(),p);
  }
  assert.ok(!source.has("server/testPmtiles.js"));
  assert.ok(!source.has("server/erafieldPayloadStage.test.js"));
});

test("lock mismatch, unpinned package, unsupported install hooks and missing dependencies fail closed",t=>{
  const f=fixture(t);
  for (const mutate of [
    l=>{l.packages[""].dependencies={};},
    l=>{delete l.packages["node_modules/express"].integrity;},
    l=>{l.packages["node_modules/express"].hasInstallScript=true;},
    l=>{delete l.packages["node_modules/express/node_modules/fixturedep"];},
    l=>{l.packages["node_modules/express"].optionalDependencies={unknown:"1"};},
  ]) {const l=structuredClone(f.lock);mutate(l);assert.throws(()=>runtimePlan(f.pkg,l));}
});

test("private payload copies only reviewed files into a newly owned workspace, preserves inputs and omits geography cache",t=>{
  const f=fixture(t);
  fs.mkdirSync(path.join(f.source,"server/data"));
  fs.writeFileSync(path.join(f.source,"server/data/sentinel"),"save untouched");
  write(f.input,"node_modules/electron-updater/index.js","not reviewed");
  write(f.input,"dist/assets/regions.pmtiles","not reviewed");
  const a=f.args();
  const result=prepareReviewedPayload(a);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(result.app,"dist/lang/prompts/fr.json"))),{fixture:"translation"});
  assert.equal(result.receipt.status,"quarantined-payload-only");
  assert.equal(result.receipt.installerProduced,false);
  assert.equal(result.receipt.runtimeAccepted,false);
  assert.ok(fs.existsSync(path.join(result.app,"electron/erafieldDesktopGate.cjs")));
  assert.ok(fs.existsSync(path.join(result.app,"server/scenarioDiplomacyReview.generated.mjs")));
  assert.equal(fs.existsSync(path.join(result.app,"server/data")),false);
  assert.equal(fs.existsSync(path.join(result.app,"node_modules/electron-updater")),false);
  assert.equal(fs.existsSync(path.join(result.app,"dist/assets/regions.pmtiles")),false);
  assert.equal(fs.readFileSync(path.join(f.source,"server/data/sentinel"),"utf8"),"save untouched");
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(result.app,"package.json"))),f.plan.manifest);
  verifyPayloadTree(result.app,result.receipt.inventory);
  const next=prepareReviewedPayload(a);
  assert.notEqual(next.workspace,result.workspace);
  assert.deepEqual(next.receipt,result.receipt);
});

test("review hash, approval, required paths, forbidden paths and collisions fail before workspace creation",t=>{
  const f=fixture(t);
  assert.throws(()=>prepareReviewedPayload({...f.args(),expectedReviewSha256:"0".repeat(64)}),/digest mismatch/);
  const cases=[
    [r=>{r.status="blocked";},/not approved/],
    [r=>{r.entries=r.entries.filter(e=>e.path!=="LICENSE");},/Missing required source/],
    [r=>{r.entries=r.entries.filter(e=>e.path!=="server/scenarioDiplomacyReview.generated.mjs");},/Missing required payload/],
    [r=>{r.entries=r.entries.filter(e=>e.path!=="THIRD_PARTY_NOTICES.txt");},/Missing required payload/],
    [r=>{r.entries=r.entries.filter(e=>e.path!==PRIVATE_RUNTIME_ENTRY_FILES[0]);},/Missing required payload/],
    [r=>{r.entries=r.entries.filter(e=>e.path!=="node_modules/express/node_modules/fixturedep/index.js");},/Missing runtime package code/],
    [r=>{r.entries.push({...r.entries[0]});},/Duplicate/],
    [r=>{r.entries.push({...r.entries[0],path:"license"});},/Case-colliding/],
    [r=>{r.entries.push({...r.entries[0],path:"LICENSE/child"});},/collision/],
    [r=>{r.entries.push({...r.entries[0],path:"server/data/save.json"});},/Unapproved payload/],
    [r=>{r.entries.push({...r.entries[0],path:"node_modules/electron-updater/index.js"});},/Unapproved payload/],
    [r=>{r.entries.push({...r.entries[0],path:"dist/assets/regions.pmtiles"});},/Unapproved payload/],
  ];
  for (const [change,error] of cases) assert.throws(()=>prepareReviewedPayload(f.args(change)),error);
  assert.deepEqual(fs.readdirSync(f.parent),[]);
  for (const p of ["../save","C:/file","a\\b","a//b","a/..","a/CON.txt","a/space. ","a:ads",".git/config"]) assert.throws(()=>safeRelative(p),/Unsafe/);
  assert.throws(()=>prepareReviewedPayload({...f.args(),workspaceParent:f.source}),/disjoint/);
});

test("changed bytes, wrong runtime identity, unreviewed geography and renderer markers are refused",t=>{
  const f=fixture(t);
  const before=f.args();
  f.inp("dist/assets/main.js","// changed");
  assert.throws(()=>prepareReviewedPayload(before),/hash\/size mismatch/);
  f.inp("node_modules/express/package.json",json({name:"express",version:"1.0.2"}));
  assert.throws(()=>prepareReviewedPayload(f.args()),/identity mismatch/);
  f.inp("node_modules/express/package.json",json({name:"express",version:"1.0.1"}));
  f.inp("dist/index.html","<head></head>");
  assert.throws(()=>prepareReviewedPayload(f.args()),/renderer identity/);
  f.inp("dist/index.html",'<head><meta name="erafield-private-renderer" content="desktop"><meta name="erafield-game-version" content="0.0.0"><meta name="erafield-release-channel" content="stable"></head>');
  fs.writeFileSync(path.join(f.geography,DESKTOP_ASSET_PATHS[0]),"wrong");
  assert.throws(()=>prepareReviewedPayload(f.args()),/asset size mismatch/);
  assert.deepEqual(fs.readdirSync(f.parent),[]);
});

test("desktop payload refuses a renderer or build manifest with another game version",t=>{
  const f=fixture(t);
  f.inp("dist/index.html",'<head><meta name="erafield-private-renderer" content="desktop"><meta name="erafield-game-version" content="0.1.0"></head>');
  assert.throws(()=>prepareReviewedPayload(f.args()),/game version/);
  f.inp("dist/index.html",'<head><meta name="erafield-private-renderer" content="desktop"><meta name="erafield-game-version" content="0.0.0"><meta name="erafield-release-channel" content="stable"></head>');
  f.inp("dist/assets/erafield-build.json",json({schemaVersion:1,gameVersion:"0.1.0",channel:"stable",stage:"stable",platform:"desktop",build:"1",sourceState:"unknown",sourceCommit:null,baseCommit:null}));
  assert.throws(()=>prepareReviewedPayload(f.args()),/manifest does not match/);
  assert.deepEqual(fs.readdirSync(f.parent),[]);
});

test("linked inputs and staged file mutations are refused",t=>{
  const f=fixture(t);
  const a=f.args();
  const file=path.join(f.input,"dist/assets/main.js");
  fs.unlinkSync(file);
  fs.linkSync(path.join(f.source,"LICENSE"),file);
  assert.throws(()=>prepareReviewedPayload(a),/Non-regular/);
  fs.unlinkSync(file);
  f.inp("dist/assets/main.js","// fixture");
  const result=prepareReviewedPayload(f.args());
  write(result.app,"extra.txt","extra");
  assert.throws(()=>verifyPayloadTree(result.app,result.receipt.inventory),/Unexpected payload file/);
  fs.unlinkSync(path.join(result.app,"extra.txt"));
  write(result.app,"dist/assets/main.js","// changed");
  assert.throws(()=>verifyPayloadTree(result.app,result.receipt.inventory),/hash\/size mismatch/);
});

test("actual native diplomacy bundle can be staged and real ASAR inventory is verified without launching",async t=>{
  const f=fixture(t);
  const generated=path.join(f.input,"server/scenarioDiplomacyReview.generated.mjs");
  buildScenarioDiplomacyServerBundle(generated);
  f.inp("server/scenarioDiplomacyReview.generated.mjs",fs.readFileSync(generated));
  const result=prepareReviewedPayload(f.args());
  const {archive,archiveReceipt}=await createVerifiedPayloadArchive(asar,result);
  assert.equal(archiveReceipt.sha256,digest(fs.readFileSync(archive)));
  assert.equal(archiveReceipt.bytes,fs.statSync(archive).size);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(result.workspace,"archive-receipt.json"))),archiveReceipt);
  assert.deepEqual(verifyPayloadArchive(asar,archive,result.receipt.inventory),{verifiedFiles:result.receipt.inventory.length,installerProduced:false,runtimeAccepted:false});
  await assert.rejects(createVerifiedPayloadArchive(asar,result),/Existing archive output/);
  assert.throws(()=>verifyPayloadArchive(asar,archive,result.receipt.inventory.slice(1)),/Unexpected ASAR/);
  const wrong=result.receipt.inventory.map(e=>e.path==="dist/assets/main.js"?{...e,sha256:"0".repeat(64)}:e);
  assert.throws(()=>verifyPayloadArchive(asar,archive,wrong),/ASAR content mismatch/);
  fs.appendFileSync(archive,"unlisted bytes");
  assert.throws(()=>verifyPayloadArchive(asar,archive,result.receipt.inventory),/unaccounted trailing data/);
  fs.truncateSync(archive,archiveReceipt.bytes);
  fs.mkdirSync(archive+".unpacked");
  assert.throws(()=>verifyPayloadArchive(asar,archive,result.receipt.inventory),/unpacked/);
});

test("real preparation command refuses before touching supplied directories, even with an explicit review path",t=>{
  const f=fixture(t);
  const reviewPath=path.join(f.input,"not-present.json");
  assert.throws(()=>readPayloadApproval(),/not been explicitly approved/);
  const run=spawnSync(process.execPath,["scripts/erafield-package.mjs","--prepare",f.input,f.geography,f.parent,reviewPath],{cwd:ROOT,encoding:"utf8"});
  assert.ifError(run.error);
  assert.equal(run.status,1);
  assert.match(run.stderr,/not been explicitly approved/);
  assert.doesNotMatch(run.stderr,/ENOENT/);
  assert.deepEqual(fs.readdirSync(f.parent),[]);
  assert.equal(fs.existsSync(reviewPath),false);
  write(f.source,PAYLOAD_ACCEPTANCE,json({status:"blocked"}));
  assert.throws(()=>readPayloadApproval(f.source),/not been explicitly approved/);
  const record={status:"approved-quarantined-payload",reviewedBy:"synthetic fixture only",
    reviewSha256:"a".repeat(64),asarVersion:"3.4.1",asarEntrySha256:"b".repeat(64),asarEvidence:"fixture only"};
  write(f.source,PAYLOAD_ACCEPTANCE,json(record));
  assert.deepEqual(readPayloadApproval(f.source),record);
});

test("FMG assembly refuses changed, omitted and extra vendor files even with a rewritten review",t=>{
  const f=fixture(t);
  assert.throws(()=>prepareReviewedPayload(f.args(r=>{r.entries=r.entries.filter(e=>e.path!=="fmg/dist/erafield-bridge.js");})),/FMG reviewed inventory count/);
  f.inp("fmg/dist/main.js","// changed vendor");
  assert.throws(()=>prepareReviewedPayload(f.args()),/FMG reviewed inventory mismatch/);
  f.inp("fmg/dist/main.js","// fixture");
  write(f.input,"fmg/dist/extra.js","// unexpected");
  assert.throws(()=>prepareReviewedPayload(f.args()),/Unexpected payload file/);
  assert.deepEqual(fs.readdirSync(f.parent),[]);
});

function connectedFixture(t) {
  const f=fixture(t,"0.1.0-alpha.0");
  for (const p of CONNECTED_PAYLOAD_SOURCE_PATHS) f.src(p,"fixture: "+p);
  const launch={schema:"erafield-connected-launch/1",status:"blocked",admissionSha256:null};
  f.src("electron/erafield-connected-launch.json",json(launch));
  return {...f,launch,connected:(change=()=>{})=>f.args(r=>{r.target="connected-quarantined";change(r);})};
}
test("explicit connected review produces a blocked version-matched ASAR with the complete native account source closure",async t=>{
  const f=connectedFixture(t);
  assert.throws(()=>prepareReviewedPayload(f.args()),/Unapproved payload path/);
  const result=prepareReviewedPayload(f.connected());
  assert.equal(result.receipt.target,"connected-quarantined");
  assert.equal(result.receipt.runtimeAccepted,false);
  const pkg=JSON.parse(fs.readFileSync(path.join(result.app,"package.json")));
  assert.deepEqual(pkg,{...f.plan.manifest,main:"electron/erafieldConnectedMain.mjs"});
  assert.equal(pkg.version,"0.1.0-alpha.0");
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(result.app,"electron/erafield-connected-launch.json"))),f.launch);
  for(const p of CONNECTED_PAYLOAD_SOURCE_PATHS) assert.ok(result.receipt.inventory.some(r=>r.path===p),p);
  const archive=await createVerifiedPayloadArchive(asar,result);
  assert.equal(archive.archiveReceipt.target,"connected-quarantined");
  assert.equal(verifyPayloadArchive(asar,archive.archive,result.receipt.inventory).verifiedFiles,result.receipt.inventory.length);
});
test("connected target never admits launch or missing native lifecycle inputs, and preserves offline default",t=>{
  const f=connectedFixture(t);
  for(const value of [null,"full","connected",true])assert.throws(()=>prepareReviewedPayload(f.connected(r=>{r.target=value;})),/Unrecognized/);
  for(const p of CONNECTED_PAYLOAD_SOURCE_PATHS)assert.throws(()=>prepareReviewedPayload(f.connected(r=>{r.entries=r.entries.filter(e=>e.path!==p);})),/Missing required source/);
  f.src("electron/erafield-connected-launch.json",json({...f.launch,status:"approved",admissionSha256:"a".repeat(64)}));
  assert.throws(()=>prepareReviewedPayload(f.connected()),/must remain blocked/);
  f.src("electron/erafield-connected-launch.json",json({...f.launch,extra:true}));
  assert.throws(()=>prepareReviewedPayload(f.connected()),/must remain blocked/);
  f.src("electron/erafield-connected-launch.json",json(f.launch));
  f.src("electron/erafieldAccountLifecyclePreload.cjs","");
  assert.throws(()=>prepareReviewedPayload(f.connected()),/Empty connected/);
  assert.deepEqual(fs.readdirSync(f.parent),[]);
});
test("archive target mismatch cannot turn a reviewed offline assembly into a connected payload",async t=>{
  const f=fixture(t),result=prepareReviewedPayload(f.args());
  assert.equal(result.receipt.target,"offline");
  await assert.rejects(createVerifiedPayloadArchive(asar,{...result,receipt:{...result.receipt,target:"connected-quarantined"}}),/ownership marker mismatch/);
  assert.equal(fs.existsSync(path.join(result.workspace,"quarantined-app.asar")),false);
});

test("archive creation rechecks blocked launch even after a local inventory rewrite",async t=>{
  const f=connectedFixture(t),result=prepareReviewedPayload(f.connected());
  const launchPath="electron/erafield-connected-launch.json";
  const changed=write(result.app,launchPath,json({...f.launch,status:"approved",admissionSha256:"a".repeat(64)}));
  const receipt={...result.receipt,inventory:result.receipt.inventory.map(r=>r.path===launchPath?changed:r)};
  await assert.rejects(createVerifiedPayloadArchive(asar,{...result,receipt}),/must remain blocked/);
  assert.equal(fs.existsSync(path.join(result.workspace,"quarantined-app.asar")),false);
});

test("native account status bridge requires all exact source dependencies in the payload",()=>{
 const paths=requiredPayloadSourcePaths(ROOT);
 for(const p of ["electron/erafieldAccountStatusBridge.mjs","electron/erafieldAccountStatusPreload.cjs","src/runtime/erafieldAccountController.js","server/erafieldNativePublicCatalogueTransport.js","electron/erafieldAccountSignInDialog.mjs","electron/erafieldAccountSignInPreload.cjs","electron/erafieldAccountSignIn.html","electron/erafieldNativeContentBridge.mjs","server/erafieldWebCommunityEdge.js"]) assert.ok(paths.has(p),p);
});

test("all eight owned Beta artwork leaves stage from the actual static producer; foreign branding is refused",t=>{
  const f=fixture(t,"0.1.0-alpha.0");
  const names=["compact-16","compact-32","compact-48","compact-128","compact-256","compact-512","label-128","label-512"];
  for(const name of names){
    const source="public/branding/beta/erafield-beta-"+name+".png",target=staticCandidatePath(source);
    assert.equal(target,"dist/"+source.slice(7));
    f.inp(target,fs.readFileSync(path.join(ROOT,source)));
  }
  const a=f.args(),result=prepareReviewedPayload(a);
  for(const name of names){
    const p="branding/beta/erafield-beta-"+name+".png";
    assert.deepEqual(fs.readFileSync(path.join(result.app,"dist",p)),fs.readFileSync(path.join(ROOT,"public",p)));
  }
  for(const p of ["dist/branding/beta/other.png","dist/branding/beta/erafield-beta-compact-24.png","dist/branding/beta/erafield-beta-label-256.png","dist/branding/beta/erafield-beta-compact-256.exe","dist/branding/stable/erafield-beta-compact-256.png","dist/branding/beta/erafield-beta-compact-256.png.exe"]){
    assert.throws(()=>prepareReviewedPayload(f.args(r=>r.entries.push(row(p,Buffer.from("foreign"))))),/Unapproved payload path/);
  }
  const p="dist/branding/beta/erafield-beta-compact-256.png";
  fs.appendFileSync(path.join(f.input,p),Buffer.from("changed"));
  assert.throws(()=>prepareReviewedPayload(a),/Payload hash\/size mismatch/);
});
