import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";
import {buildCampaignCoveragePreview,compileCampaignCoverageSpans,COVERAGE_CPU_MS} from "./campaignCoveragePreview.js";
import {decodeCoverageAsset,loadPinnedCampaignCoverage} from "./campaignCoverageCache.js";
import {CACHE_SOURCE,COVERAGE_ASSETS} from "./coverageCacheManifest.js";
import {verifyLoadingCoverageCache} from "../../../../scripts/verify-loading-coverage-cache.mjs";
const hash="a".repeat(64),box=(id,owner,x0,y0,x1,y1)=>({type:"Feature",properties:{id,owner},geometry:{type:"Polygon",coordinates:[[[x0,y0],[x1,y0],[x1,y1],[x0,y1],[x0,y0]]]}});
const features=[box("a","A",10,10,12,12),box("b","B",11.5,10,14,12),box("c","C",13,10,15,12)];
features[0].geometry.coordinates.push([[10.4,10.4],[10.8,10.4],[10.8,10.8],[10.4,10.8],[10.4,10.4]]);
const opts={regions:{features},records:features.map(f=>({id:f.properties.id,owner:f.properties.owner})),owner:"A",geometryHash:hash,aspect:1.5,pane:{width:480,height:320,dpr:1},capitalCandidates:[{name:"Seat",coordinates:[11,11]}]};
const run=o=>buildCampaignCoveragePreview(o,{yieldTask:()=>new Promise(r=>setImmediate(r))});
const same=(a,b)=>{assert.ok(a&&b);for(const field of ["pixels","edges","frame","capitalCoordinates","graticule","extent","playerPixels","targetRegions","contextRegions","adjacentPairs","visibleOwners"])assert.deepEqual(a[field],b[field],field);};
test("shared raster compiler and cache reproduce exact overlaps, holes and dynamic owners",async()=>{
 const cache=compileCampaignCoverageSpans(opts);assert.ok(cache);
 const native=await run(opts),cached=await run({...opts,cache});assert.equal(cached.coverageCache,"hit");same(native,cached);
 const changed={...opts,ownershipOverrides:{b:"Z",c:"B"}};const next=await run({...changed,cache});assert.equal(next.coverageCache,"hit");same(await run(changed),next);
});
test("cache miss preserves native output on ownership, capital, dimension, version and invalid span changes",async()=>{
 const cache=compileCampaignCoverageSpans(opts);
 const cases=[{ownershipOverrides:{b:"A"}},{capitalCandidates:[{name:"New seat",coordinates:[10.2,10.2]}]},{pane:{width:600,height:400,dpr:1}},{geometryHash:"b".repeat(64)},{cache:{...cache,version:0}},{cache:{...cache,spanEntries:[{id:"a",shift:0,spans:[99999999,1]}]}},{cache:{...cache,spanEntries:[{id:"unknown",shift:0,spans:[0,1]}]}}];
 for(const c of cases){const o={...opts,...c},actual=await run({...opts,cache,...c});assert.ok(actual);assert.notEqual(actual.coverageCache,"hit");same(await run({...o,cache:undefined}),actual);}
});
test("loaded cache preparation cannot reset the original CPU ceiling or publish after cancellation",async()=>{
 const cache=compileCampaignCoverageSpans(opts);
 assert.equal(await buildCampaignCoveragePreview({...opts,loadCache:async()=>({cache,geometryHash:hash,decodeCpuMs:COVERAGE_CPU_MS+1})}),null);
 let cancelled=false;assert.equal(await buildCampaignCoveragePreview({...opts,loadCache:async()=>{cancelled=true;return {cache,geometryHash:hash,decodeCpuMs:0};}},{shouldCancel:()=>cancelled}),null);
});
test("actual pinned archive decode and tamper/oversize rejection",async()=>{
 const e=COVERAGE_ASSETS.find(e=>e.owner==="Republic of Latvia"&&e.width===925);assert.ok(e);
 const b=fs.readFileSync(new URL(e.url)),decoded=await decodeCoverageAsset(e,new Response(b));assert.equal(decoded.geometryHash,CACHE_SOURCE.sha256);assert.equal(decoded.cache.selected,e.owner);
 const corrupt=Buffer.from(b);corrupt[0]^=1;await assert.rejects(decodeCoverageAsset(e,new Response(corrupt)),/integrity/);
 await assert.rejects(decodeCoverageAsset({...e,bytes:e.bytes-1},new Response(b)),/bound/);
 await assert.rejects(decodeCoverageAsset({...e,decodedBytes:e.decodedBytes-1},new Response(b)),/bound/);
 assert.equal(await loadPinnedCampaignCoverage({...opts,owner:e.owner},Promise.resolve("wrong")),null);
});
test("generated manifest, source pins and every asset verify for build",()=>{
 const root=path.resolve(fileURLToPath(new URL("../../../../",import.meta.url)));
 const result=verifyLoadingCoverageCache(root);assert.equal(result.assets,COVERAGE_ASSETS.length);assert.equal(result.bytes,COVERAGE_ASSETS.reduce((n,e)=>n+e.bytes,0));
});
