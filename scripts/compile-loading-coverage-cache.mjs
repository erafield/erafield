// Explicit offline generation; never called during startup or by an ordinary build.
// Usage: node scripts/compile-loading-coverage-cache.mjs <new-output-directory>
// Derived solely from local reviewed authored seed, no acquisition or network.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {gzipSync} from "node:zlib";
import {fileURLToPath,pathToFileURL} from "node:url";
import assert from "node:assert/strict";
const root=path.resolve(fileURLToPath(new URL("../",import.meta.url))),out=path.resolve(process.argv[2]??"");
assert.ok(process.argv[2]&&!fs.existsSync(out),"New explicit output directory required");
const sha=b=>createHash("sha256").update(b).digest("hex"),read=p=>JSON.parse(fs.readFileSync(path.join(root,p),"utf8")),load=p=>import(pathToFileURL(path.join(root,p)).href);
const moduleRoot="src/Game/Map/vnext/";
const {compileCampaignCoverageSpans,buildCampaignCoveragePreview,COVERAGE_CACHE_VERSION}=await load(moduleRoot+"campaignCoveragePreview.js");
const {capitalCandidates}=await load("src/runtime/campaignLoadingDetails.js"),{toCountryName}=await load("src/runtime/ownerNames.js");
globalThis.self={postMessage(){}};const {buildMetadata}=await load(moduleRoot+"polityBoundariesWorker.js");
const bytes=fs.readFileSync(path.join(root,"server/seed/default/regions.geojson")),geometryHash=sha(bytes),regions=JSON.parse(bytes),world=read("server/seed/default/world.json"),cities=read("server/seed/default/cities.geojson");
assert.equal(geometryHash,"985016fbcfbfdb91bc2f938ffa0e93ccbf3acbf6f91b13286ba432800d7eeb6f");assert.equal(regions.features.length,6617);
const records=buildMetadata(regions).records,owners=[...new Set(records.map(r=>toCountryName(world.regionOwnershipOverrides?.[r.id]??r.owner??"")).filter(Boolean))].sort();
const source={version:COVERAGE_CACHE_VERSION,sha256:geometryHash,bytes:bytes.length,regions:records.length};
const frames=[[925,861,owners],[926,861,["Republic of Latvia","United Kingdom of Great Britain and Northern Ireland","Russian Federation","Republic of Poland","United States of America"]],[2236,1440,["Republic of Latvia","United Kingdom of Great Britain and Northern Ireland","Russian Federation","Republic of Poland","United States of America"]]];
const results=[],assets=[];let total=0;fs.mkdirSync(out,{recursive:false});fs.mkdirSync(path.join(out,"coverage-cache-data"));
const scheduler={yieldTask:()=>new Promise(r=>setImmediate(r))};
for(const [width,height,list] of frames)for(const owner of list){
 const options={regions,records,owner,ownershipOverrides:world.regionOwnershipOverrides,aspect:width/height,pane:{width,height,dpr:1},capitalCandidates:capitalCandidates(world,owner,cities,{scenarioId:"default"}),geometryHash};
 const start=performance.now();const cache=compileCampaignCoverageSpans(options);
 if(!cache){results.push({owner,width,height,status:"offline-geometry-guard"});continue;}
 const raw=Buffer.from(JSON.stringify(cache)),packed=gzipSync(raw,{level:9});
 if(raw.length>4*1024*1024||packed.length>1024*1024||total+packed.length>64*1024*1024){results.push({owner,width,height,status:"storage-bound"});continue;}
 // Verify the exact shared raster replay can complete under the unchanged live ceiling.
 const replay=await buildCampaignCoveragePreview({...options,cache},scheduler);
 if(!replay||replay.coverageCache!=="hit"){results.push({owner,width,height,status:"live-replay-guard"});continue;}
 const file=sha(packed)+".bin";assert.ok(!fs.existsSync(path.join(out,"coverage-cache-data",file)));
 fs.writeFileSync(path.join(out,"coverage-cache-data",file),packed,{flag:"wx"});total+=packed.length;
 assets.push({owner,width:cache.frame.width,height:cache.frame.height,file,bytes:packed.length,decodedBytes:raw.length,sha256:sha(packed)});
 results.push({owner,width,height,status:"compiled",cpuMs:replay.cpuMs,elapsed:performance.now()-start,bytes:packed.length,pixelSha256:sha(replay.pixels),edgeSha256:sha(replay.edges)});
 if(assets.length%25===0)console.log("Compiled",assets.length,"frames",total,"bytes");
}
const pins=Object.fromEntries([moduleRoot+"campaignCoveragePreview.js",moduleRoot+"campaignAtlasProjection.js",moduleRoot+"polityBoundariesWorker.js","src/runtime/ownerNames.js","src/runtime/generated/countryNames.js"].map(p=>[p,sha(fs.readFileSync(path.join(root,p)))]));
const manifest={source,pins,assets};
fs.writeFileSync(path.join(out,"coverage-cache-manifest.json"),JSON.stringify(manifest,null,2)+"\n",{flag:"wx"});
const manifestModule="/* Generated from the local authored map. See coverage-cache-manifest.json. */\nexport const CACHE_SOURCE=Object.freeze("+JSON.stringify(source)+");\nexport const COVERAGE_ASSETS=Object.freeze([\n"+assets.map(a=>"{..."+JSON.stringify(a)+",url:new URL("+JSON.stringify("./coverage-cache-data/"+a.file+"?no-inline")+",import.meta.url).href}").join(",\n")+"\n]);\n";
fs.writeFileSync(path.join(out,"coverageCacheManifest.js"),manifestModule,{flag:"wx"});
fs.writeFileSync(path.join(out,"generation-receipt.json"),JSON.stringify({source,owners:owners.length,attempted:results.length,compiled:assets.length,total,results},null,2),{flag:"wx"});console.log(JSON.stringify({owners:owners.length,attempted:results.length,compiled:assets.length,total}));
