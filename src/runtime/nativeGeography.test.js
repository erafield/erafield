import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {createHash} from "node:crypto";
import {NATIVE_GEOGRAPHY,verifyNativeGeographyBytes,nativeCatalogues} from "./nativeGeography.js";
import {hasExactRegionTileIdentity} from "../Game/Map/vnext/regionTileAuthority.js";
import {syncMapAssets} from "../../scripts/fetch-map-assets.mjs";
import {buildPoliticalBoundaryTopology} from "../Game/Map/vnext/politicalBoundaryTopology.js";
import os from "node:os";
import path from "node:path";
const root=new URL("../../",import.meta.url);
const read=p=>fs.readFileSync(new URL(p,root));
const digest=b=>createHash("sha256").update(b).digest("hex");
const manifest=JSON.parse(read("scripts/map-assets.json"));
const bytes=read("public/assets/regions-seed.geojson");
const data=await verifyNativeGeographyBytes(bytes);

test("exact local geography assets and complete native catalogue",async()=>{
 for(const a of manifest.assets.filter(a=>a.source==="local")){
   const file=new URL(a.path,root), hash=createHash("sha256");
   let length=0;
   for await(const chunk of fs.createReadStream(file)){length+=chunk.length;hash.update(chunk);}
   assert.equal(length,a.bytes,a.path);
   assert.equal(hash.digest("hex"),a.sha256,a.path);
 }
 assert.equal(data.regions.length,3662);assert.equal(data.countries.length,240);
 const ids=new Set(data.regions.map(r=>r.id));assert.equal(ids.size,3662);
 const owners=new Map(data.collection.features.map(f=>[f.properties.id,f.properties.owner]));
 for(const r of data.regions)assert.equal(r.bakedOwner,owners.get(r.id));
 assert.ok(data.regions.some(r=>r.bakedOwner!==r.geographicName));
 assert.ok(hasExactRegionTileIdentity(data.regions,ids,NATIVE_GEOGRAPHY.sourceSha256));
});
test("same-size corruption and duplicate identity are rejected",async()=>{
 const bad=Buffer.from(bytes);bad[30]^=1;await assert.rejects(verifyNativeGeographyBytes(bad),/hash mismatch/);
 const features=data.collection.features.slice();features[1]=features[0];assert.throws(()=>nativeCatalogues({...data.collection,features}),/Invalid native region identity/);
});
test("native topology indexes all canonical regions without duplicates",()=>{
 const topology=buildPoliticalBoundaryTopology(data.collection);assert.equal(topology.regionIds.length,3662);assert.equal(topology.regionIndexById.size,3662);assert.ok(topology.a.length>0);
});
test("missing native assets cannot invoke remote acquisition",async()=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),"erafield-native-"));let requests=0;
 try{const result=await syncMapAssets({manifest,root:temp,fetchImpl:async()=>{requests++;throw Error("unexpected network");},log:()=>{},warn:()=>{}});assert.equal(requests,0);assert.equal(result.failed,manifest.assets.length);assert.equal(result.downloaded,0);}finally{fs.rmSync(temp,{recursive:true,force:true});}
});
