// Real native store and normal bundle codec, disposable profile; no backend.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";import path from "node:path";import {tmpdir} from "node:os";import {createHash,randomUUID} from "node:crypto";import {fileURLToPath,pathToFileURL} from "node:url";import {execFileSync} from "node:child_process";
const q=path.dirname(fileURLToPath(import.meta.url)),root=path.resolve(q,".."),sha=b=>createHash("sha256").update(b).digest("hex"),h=v=>sha(JSON.stringify(v)),imp=p=>import(pathToFileURL(path.join(root,p)).href);
if(process.argv.length===2){
 test("ordinary Workshop files use the native importer, not geographic or reviewer admission",()=>{
 const profile=fs.mkdtempSync(path.join(fs.realpathSync(tmpdir()),"erafield-ordinary-workshop-"));
 try{for(const d of ["data","assets","seed"])fs.mkdirSync(path.join(profile,d));const env=Object.fromEntries(["SystemRoot","WINDIR","PATH","PATHEXT","TEMP","TMP","SystemDrive","COMSPEC"].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));const out=execFileSync(process.execPath,[fileURLToPath(import.meta.url),profile],{env:{...env,OH_DATA_DIR:path.join(profile,"data"),OH_ASSETS_DIR:path.join(profile,"assets"),OH_BUILT_IN_SEED_DIR:path.join(profile,"seed")},encoding:"utf8",timeout:120000,maxBuffer:1000000});const result=JSON.parse(out);assert.equal(result.passed,21);assert.equal(result.geographicAdmission,false);assert.equal(result.reviewCredentials,false);assert.deepEqual(result.regionCounts,[2,500]);}finally{fs.rmSync(profile,{recursive:true,force:true});}
 });

 test("large lifted regions use the existing region budget only for the canonical slot and path",async()=>{
  const {createWorkshopFileDecoder}=await imp("electron/erafieldWorkshopFiles.mjs"),{inspectOrdinaryWorkshopZip}=await imp("community-services/validation/zipEnvelope.mjs"),{parseOrdinaryScenarioJson}=await imp("community-services/validation/ordinaryScenarioJson.mjs"),{strictLiftedRegionJson}=await imp("community-services/validation/scenarioManifest.mjs"),{zipBundle}=await imp("src/runtime/bundleZip.js");
  const decode=createWorkshopFileDecoder({inspectZip:inspectOrdinaryWorkshopZip,parseJson:parseOrdinaryScenarioJson,parseRegionJson:strictLiftedRegionJson});
  const region={type:"FeatureCollection",features:[{type:"Feature",properties:{},geometry:{type:"Polygon",coordinates:[Array.from({length:340000},()=>[0,0])]}}]},payload=JSON.stringify(region);
  assert.throws(()=>parseOrdinaryScenarioJson(Buffer.from(payload)),/JSON_VALUE_LIMIT/);
  const fixture=async(slot,file,alias=false,body=payload)=>{
   const d={mode:"file",file,format:"json",fileName:"regions.geojson"},bundle={schema:"open-historia-scenario-bundle/2",scenario:{name:"QA"},data:{},assets:{[slot]:d,...(alias?{flags:d}:{})}};
   return Buffer.from(await (await zipBundle({"scenario.json":JSON.stringify(bundle),[file]:body})).arrayBuffer());
  };
  for(const file of ["assets/regions.geojson","assets/regionsGeojson/regions.geojson"]){
   const b=await fixture("regionsGeojson",file);const result=await decode(b,"application/zip");assert.equal(result.bundle.assets.regionsGeojson.data.features[0].geometry.coordinates[0].length,340000);
  }
  for(const [slot,file,alias] of [["flags","assets/regions.geojson",false],["regionsGeojson","assets/other.geojson",false],["regionsGeojson","assets/regions.geojson",true]])await assert.rejects(decode(await fixture(slot,file,alias),"application/zip"),/JSON_VALUE_LIMIT/);
  await assert.rejects(decode(await fixture("regionsGeojson","assets/regions.geojson",false,'{"__proto__":{}}'),"application/zip"),/UNSAFE_JSON_KEY/);
  await assert.rejects(decode(await fixture("regionsGeojson","assets/regions.geojson",false,'{"type":1,"type":2}'),"application/zip"),/DUPLICATE_JSON_KEY/);
 });
}else{
 const temp=process.argv[2],data=path.join(temp,"data");assert.match(path.basename(temp),/^erafield-ordinary-workshop-[A-Za-z0-9]+$/);assert.equal(fs.realpathSync(temp),temp);assert.equal(fs.realpathSync(path.dirname(temp)),fs.realpathSync(tmpdir()));assert.equal(process.env.OH_DATA_DIR,data);globalThis.fetch=()=>{throw Error("QA_NETWORK_FORBIDDEN");};assert.equal((await imp("server/dataDir.js")).DATA_DIR,data);
 const store=await imp("server/libraryStore.js"),codec=await imp("src/runtime/bundleZip.js"),files=await imp("src/runtime/bundleFiles.js"),zip=await imp("community-services/validation/zipEnvelope.mjs"),manifest=await imp("community-services/validation/scenarioManifest.mjs"),{nativeInstallRequestId}=await imp("community-services/client/nativeContentOperations.mjs"),{createWorkshopFileDecoder,readWorkshopFile,encodeWorkshopFile}=await imp("electron/erafieldWorkshopFiles.mjs"),{OWNER_SCHEMA}=await imp("server/ownerMigration.js");
 const checks=[],pass=s=>checks.push(s),profileId=randomUUID(),scenarioId=randomUUID();
 const anchor=store.createScenario({id:"qa-workshop-anchor",name:"Synthetic Anchor",setActive:true}).scenario.id,game=store.createGame({id:"qa-workshop-game",name:"Synthetic Campaign",scenarioId:anchor,setActive:true}).game.id;
 const anchorBundle=store.exportScenarioBundle(anchor),gameBefore=h(store.exportGameBundle(game).data),selection=store.getScenarioCatalog().selectedScenarioId,active=store.getGameCatalog().activeGameId,list=()=>fs.readdirSync(path.join(data,"scenarios")).sort(),before=list();
 const base=structuredClone(anchorBundle);
 base.scenario={...base.scenario,id:"fictional-moon",name:"Moon republics"};
 base.data.world={...base.data.world,ownerSchema:OWNER_SCHEMA,customRegions:true,customCities:true};
 const ring=(x,y,n=4)=>[[x,y],[x+n,y],[x+n,y+n],[x,y+n],[x,y]];
 const feature=(id,owner,geometry)=>({type:"Feature",properties:{id,owner,gid0:owner,name:id,typeId:"land",authored:true},geometry});
 const moon={type:"FeatureCollection",features:[feature("moon-north","Luna",{type:"MultiPolygon",coordinates:[[ring(0,0)],[ring(10,10)]]}),feature("moon-south","Selene",{type:"Polygon",coordinates:[ring(2,2)]})]};
 base.assets={...base.assets,regionsGeojson:{mode:"embedded",fileName:"regions.geojson",data:moon}};
 delete base.license;delete base.hubOrigin;
 const {parseOrdinaryScenarioJson}=await imp("community-services/validation/ordinaryScenarioJson.mjs");
 const decode=createWorkshopFileDecoder({inspectZip:zip.inspectOrdinaryWorkshopZip,parseJson:parseOrdinaryScenarioJson,parseRegionJson:manifest.strictLiftedRegionJson});
 let current=true,custody=true,gate=null;
 const owner=store.createNativeCommunityStorageOwner({root:data,profileId,assertExclusiveProfile:x=>custody&&x.root===data&&x.profileId===profileId,workshopOnly:true,ordinaryWorkshop:true,decodeWorkshopFile:async(...a)=>{if(gate)await gate;return decode(...a);},encodeWorkshopFile,installRequestId:nativeInstallRequestId});
 const target=(bytes,mediaType,versionId=randomUUID())=>({scenarioId,versionId,packageBytes:bytes.length,sha256:sha(bytes),mediaType});
 const now=()=>current;
 const readGeo=id=>JSON.parse(fs.readFileSync(path.join(data,"scenarios",id,"regions.geojson")));
 try{
  assert.throws(()=>store.createNativeCommunityStorageOwner({root:data,profileId,assertExclusiveProfile:()=>true,authorize:()=>null,workshopOnly:true}));pass("single-owner");
  const json=Buffer.from(JSON.stringify(base)),t1=target(json,"application/json");
  const file=path.join(temp,"moon.json");fs.writeFileSync(file,json,{flag:"wx"});const selected=await readWorkshopFile(file,now);assert.ok(selected.bytes.equals(json));assert.equal(selected.sha256,t1.sha256);pass("real-file-selection-exact-bytes");
  const one=await owner.installWorkshopFile(t1,json,now);assert.equal(one.replayed,false);assert.equal(one.localScenarioId,"workshop-"+nativeInstallRequestId(profileId,scenarioId,t1.versionId));assert.deepEqual(readGeo(one.localScenarioId),moon);pass("actual-json-import-fictional-disconnected-overlapping");
  assert.deepEqual(await owner.installWorkshopFile(t1,json,now),{...one,replayed:true});pass("idempotent-version-install");
  const captured=await owner.captureWorkshopFile(one.localScenarioId,now);assert.equal(captured.mediaType,"application/json");assert.equal(captured.sha256,sha(captured.bytes));assert.deepEqual(JSON.parse(captured.bytes).assets.regionsGeojson.data,moon);pass("actual-local-export");
  const second=structuredClone(base);second.scenario.name="Moon republics v2";second.assets.regionsGeojson.data={type:"FeatureCollection",features:Array.from({length:500},(_,i)=>feature("moon-"+i,"Luna",{type:"Polygon",coordinates:[ring(i/100,0,0.02)]}))};
  const split=files.splitBundleFiles(second);assert.ok(Object.keys(split.files).length>0);
  const notice="Fixture creator's original attribution.\n",blob=await codec.zipBundle({"scenario.json":JSON.stringify(split.bundle),"LICENSE.txt":notice,...split.files}),archive=Buffer.from(await blob.arrayBuffer()),t2=target(archive,"application/zip");
  const {workshopCards,installWorldUpdate}=await imp("src/runtime/workshopUpdates.js");
  const revisions=new Map([[scenarioId,{head:{...t2,ordinal:2}}]]);
  const beforeUpdate=store.getScenarioCatalog().scenarios;
  const old=beforeUpdate.find(w=>w.id===one.localScenarioId);
  assert.equal(old.workshopVersionId,t1.versionId);
  const {phase,...two}=await installWorldUpdate({
   world:old,head:workshopCards(beforeUpdate,revisions).get(old.id).update,current:now,
   api:{install:async metadata=>{
    assert.deepEqual(metadata,t2);
    return {phase:"installed",...await owner.installWorkshopFile(metadata,archive,now)};
   }},
   refresh:()=>store.getScenarioCatalog()
  });
  assert.equal(phase,"installed");
  const afterUpdate=workshopCards(store.getScenarioCatalog().scenarios,revisions);
  assert.equal(afterUpdate.get(old.id).latestId,two.localScenarioId);
  assert.equal(afterUpdate.get(old.id).update,null);
  assert.equal(afterUpdate.get(two.localScenarioId).update,null);
  assert.notEqual(two.localScenarioId,one.localScenarioId);assert.equal(readGeo(two.localScenarioId).features.length,500);assert.deepEqual(readGeo(one.localScenarioId),moon);assert.equal(fs.readFileSync(path.join(data,"scenarios",two.localScenarioId,"storage/erafield-workshop-file-license.txt"),"utf8"),notice);pass("actual-zip-lifted-assets-new-version-preserves-old");
  assert.deepEqual(await owner.installWorkshopFile(t2,archive,now),{...two,replayed:true});pass("zip-retry"); const exportedZip=await owner.captureWorkshopFile(two.localScenarioId,now);assert.equal(exportedZip.mediaType,"application/zip");const reread=await decode(exportedZip.bytes,exportedZip.mediaType);assert.equal(reread.notice.toString(),notice);assert.equal(reread.bundle.assets.regionsGeojson.data.features.length,500);pass("native-reexport-preserves-zip-notice");
  const changed=Buffer.from(JSON.stringify({...base,scenario:{...base.scenario,name:"Different bytes"}}));
  await assert.rejects(owner.installWorkshopFile(target(changed,"application/json",t1.versionId),changed,now),/NATIVE_WORKSHOP_VERSION_CONFLICT/);pass("immutable-version-conflict");
  const corrupt=Buffer.from(json);corrupt[5]^=1;await assert.rejects(owner.installWorkshopFile(t1,corrupt,now),/NATIVE_WORKSHOP_INTEGRITY/);pass("tampered-download-rejected");
  const unrelated=Buffer.from('{"name":"not a scenario"}');await assert.rejects(owner.installWorkshopFile(target(unrelated,"application/json"),unrelated,now),/UNSUPPORTED_SCENARIO_BUNDLE/);pass("non-scenario-rejected");
  const unsafe=Buffer.from('{"schema":"open-historia-scenario-bundle/2","scenario":{},"data":{"__proto__":{}}}');await assert.rejects(owner.installWorkshopFile(target(unsafe,"application/json"),unsafe,now),/UNSAFE_JSON_KEY/);pass("unsafe-json-rejected");
  const jszip=(await import(pathToFileURL(path.join(root,"node_modules/jszip/lib/index.js")).href)).default,z=new jszip();z.file("scenario.json",JSON.stringify(base));z.file("LICENSE.txt",notice);z.file("../escape.txt","bad");const bad=await z.generateAsync({type:"nodebuffer"});await assert.rejects(owner.installWorkshopFile(target(bad,"application/zip"),bad,now));pass("unsafe-zip-path-rejected");
  const broken=structuredClone(base);broken.data.world.background={tiled:true,kind:"raster"};const badBundle=Buffer.from(JSON.stringify(broken));await assert.rejects(owner.installWorkshopFile(target(badBundle,"application/json"),badBundle,now));assert.deepEqual(list().filter(x=>!before.includes(x)).sort(),[one.localScenarioId,two.localScenarioId].sort());pass("normal-import-failure-no-visible-partial");
  let release;gate=new Promise(r=>release=r);const pending=owner.installWorkshopFile(target(json,"application/json"),json,now);current=false;release();await assert.rejects(pending,/NATIVE_COMMUNITY_SELECTION_CHANGED/);gate=null;current=true;pass("selection-fence-after-decode");
  custody=false;await assert.rejects(owner.installWorkshopFile(target(json,"application/json"),json,now),/NATIVE_COMMUNITY_PROFILE_LOST/);custody=true;pass("custody-fence");
  assert.equal(store.getScenarioCatalog().selectedScenarioId,selection);assert.equal(store.getGameCatalog().activeGameId,active);assert.equal(h(store.exportGameBundle(game).data),gameBefore);assert.deepEqual(list().filter(x=>!before.includes(x)).sort(),[one.localScenarioId,two.localScenarioId].sort());pass("existing-campaign-preserved");
  owner.dispose();
  const reopen=store.createNativeCommunityStorageOwner({root:data,profileId,assertExclusiveProfile:()=>true,workshopOnly:true,ordinaryWorkshop:true,decodeWorkshopFile:decode,encodeWorkshopFile,installRequestId:nativeInstallRequestId});
  try{
    assert.deepEqual(await reopen.installWorkshopFile(t2,archive,now),{...two,replayed:true});
    assert.equal(store.getScenarioDetails(two.localScenarioId).scenario.name,second.scenario.name);
    pass("owner-reopen-version-replay");

    // A separately installed Modern Day has a Workshop ID, even when its
    // title matches the built-in scenario the player moved to trash.
    const copy=Buffer.from(JSON.stringify({...base,scenario:{...base.scenario,name:"Modern Day - 2026"}}));
    const modern=await reopen.installWorkshopFile(target(copy,"application/json"),copy,now);
    store.deleteScenario("default");
    const noDefault=target(archive,"application/zip");
    const imported=await reopen.installWorkshopFile(noDefault,archive,now);
    assert.equal(imported.replayed,false);
    assert.deepEqual(await reopen.installWorkshopFile(noDefault,archive,now),{...imported,replayed:true});
    assert.equal(store.getScenarioDetails(modern.localScenarioId).scenario.name,"Modern Day - 2026");
    assert.equal(readGeo(imported.localScenarioId).features.length,500);
    assert.equal(store.getScenarioCatalog().selectedScenarioId,selection);
    assert.equal(h(store.exportGameBundle(game).data),gameBefore);
    assert.ok(!list().includes("default"));pass("deleted-default-with-same-title-workshop-copy");

    // Deleting the final scenario produces a valid empty v2 manifest.
    store.deleteGame(game);
    for(const id of [one.localScenarioId,two.localScenarioId,modern.localScenarioId,imported.localScenarioId,anchor])store.deleteScenario(id);
    assert.deepEqual(list(),[]);
    const manifest=path.join(data,"scenario-manifest.json"),empty=fs.readFileSync(manifest);
    const first=target(json,"application/json");
    fs.writeFileSync(manifest,JSON.stringify({...JSON.parse(empty),order:["missing"]}));
    await assert.rejects(reopen.installWorkshopFile(first,json,now),/NATIVE_COMMUNITY_SELECTION_REQUIRED/);
    fs.writeFileSync(manifest,empty);
    fs.mkdirSync(path.join(data,"scenarios","unexpected"));
    await assert.rejects(reopen.installWorkshopFile(first,json,now),/NATIVE_COMMUNITY_SELECTION_REQUIRED/);
    fs.rmdirSync(path.join(data,"scenarios","unexpected"));
    assert.deepEqual(list(),[]);pass("inconsistent-empty-library-rejected");
    const firstInstall=await reopen.installWorkshopFile(first,json,now);
    assert.equal(firstInstall.replayed,false);
    assert.deepEqual(await reopen.installWorkshopFile(first,json,now),{...firstInstall,replayed:true});
    assert.deepEqual(list(),[firstInstall.localScenarioId]);
    assert.equal(store.getScenarioCatalog().selectedScenarioId,firstInstall.localScenarioId);
    assert.deepEqual(list(),[firstInstall.localScenarioId]);pass("first-install-into-empty-library");
  }finally{reopen.dispose();}
  console.log(JSON.stringify({actualNativeStore:true,syntheticWorlds:true,network:false,reviewCredentials:false,geographicAdmission:false,oldZipEnvelopeLicenseRequired:true,checks,passed:checks.length,jsonBytes:json.length,zipBytes:archive.length,regionCounts:[2,500]}));
 }finally{owner.dispose();}
}