import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {gzipSync} from "node:zlib";
import {ChunkedPhysicalSource} from "../src/runtime/chunkedPhysicalSource.js";
import {readPinnedGzipSeed} from "../src/runtime/web/pinnedSeedTransport.js";
const sha=b=>createHash("sha256").update(b).digest("hex");
function fixture(){
 const parts=[Buffer.from("abcd"),Buffer.from("efgh"),Buffer.from("ij")],bytes=Buffer.concat(parts);
 const pin={sha256:sha(bytes),bytes:bytes.length,chunkBytes:4};
 const index=Buffer.from(JSON.stringify({format:"erafield-pmtiles-chunks-v1",...pin,chunks:parts.map(sha)}));
 pin.indexSha256=sha(index);
 const requests=[],base="https://example.test/play/assets/overture-physical.pmtiles",files=new Map([["index.json",index],...parts.map((p,i)=>["part-"+String(i).padStart(6,"0")+".bin",p])]);
 const source=new ChunkedPhysicalSource(base,pin,{cacheChunks:2,fetchImpl:async url=>{
  requests.push(url);assert.ok(url.startsWith(base+".parts-"+pin.sha256+"/"));return new Response(files.get(url.split("/").at(-1)));
 }});
 return {source,files,requests};
}
test("physical PMTiles range crosses parts, exact bytes and deduplication",async()=>{
 const {source,requests}=fixture();
 assert.equal(Buffer.from((await source.getBytes(3,5)).data).toString(),"defgh");
 assert.equal(Buffer.from((await source.getBytes(8,9)).data).toString(),"ij");
 await Promise.all([source.getBytes(8,2),source.getBytes(8,1)]);
 assert.equal(requests.filter(u=>u.endsWith("part-000002.bin")).length,1);
 assert.equal(requests.filter(u=>u.endsWith("index.json")).length,1);
 assert.ok(source.cache.size<=2);
 await assert.rejects(source.getBytes(-1,1),/Invalid physical archive range/);
});
test("physical source rejects corrupt chunk and index",async()=>{
 let f=fixture();f.files.set("part-000000.bin",Buffer.from("xxxx"));
 await assert.rejects(f.source.getBytes(0,1),/integrity failure/);
 f=fixture();f.files.set("index.json",Buffer.from("{}"));
 await assert.rejects(f.source.getBytes(0,1),/integrity failure/);
});
test("lossless scenario transport verifies size and raw SHA; rejects corrupt decoded bytes",async()=>{
 const b=Buffer.from('{"type":"FeatureCollection","features":[]}'),pin={encoding:"gzip",bytes:b.length,sha256:sha(b)};
 assert.deepEqual(Buffer.from(await readPinnedGzipSeed(new Response(gzipSync(b)),pin)),b);
 assert.deepEqual(Buffer.from(await readPinnedGzipSeed(new Response(b),pin)),b);
 await assert.rejects(readPinnedGzipSeed(new Response(gzipSync(Buffer.concat([b,b]))),pin),/exceeds/);
 await assert.rejects(readPinnedGzipSeed(new Response(gzipSync(Buffer.alloc(b.length,65))),pin),/hash mismatch/);
});
