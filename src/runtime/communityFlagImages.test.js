import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createFlagImages} from "./communityFlagImages.js";
import {makePack,importPack,libraryCopy,packMember,packBytes} from "./flagPacks.js";

const png="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const bytes=Buffer.from(png,"base64"),url="data:image/png;base64,"+png;
const row=n=>({flagId:"66666666-6666-4666-8666-"+String(n).padStart(12,"0"),imageBytes:bytes.length,
 assetSha256:createHash("sha256").update(bytes).digest("hex"),widthPx:1,heightPx:1});
const image=()=>new Response(bytes,{headers:{"content-type":"image/png","cache-control":"no-store"}});
const setup=(request,extra={})=>createFlagImages({origin:"https://erafield.net",request,convert:async()=>url,retryMs:1,...extra});
const get=(store,n)=>store.read(row(n),new AbortController().signal);
test("a busy flag yields to the next visible card without overlapping binary transfers",async()=>{
 const order=[];
 let active=0,peak=0;
 const store=setup(async path=>{
  const id=path.includes(row(1).flagId)?1:2;
  order.push(id);peak=Math.max(peak,++active);
  await new Promise(resolve=>setTimeout(resolve,2));
  active--;
  return order.length===1?new Response(null,{status:503}):image();
 });
 assert.deepEqual(await Promise.all([get(store,1),get(store,2),get(store,2)]),[url,url,url]);
 assert.equal(peak,1);assert.deepEqual(order,[1,2,1]);
 assert.equal(await get(store,2),url);assert.equal(order.length,3);
});
test("a slow binary transfer cannot block a different verified disk hit",async()=>{
 let finish,entry;
 const disk={read:async()=>[entry],save:async rows=>{entry=rows[0];}};
 await get(setup(async()=>image(),{disk}),2);
 const wait=new Promise(resolve=>{finish=resolve;});
 const store=setup(async()=>{await wait;return image();},{disk});
 const slow=get(store,1);
 assert.equal(await get(store,2),url);
 finish();assert.equal(await slow,url);
});
test("aborting one reader does not cancel its neighbour or populate obsolete work",async()=>{
 const old=new AbortController(),live=new AbortController();
 const store=setup(async()=>image());
 const first=store.read(row(1),old.signal),also=store.read(row(1),live.signal);
 old.abort();assert.equal(await first,undefined);assert.equal(await also,url);
 const gone=new AbortController(),cancelled=store.read(row(2),gone.signal);
 gone.abort();assert.equal(await cancelled,undefined);assert.equal(store.peek(row(2)),undefined);
});
test("persistent artwork is reverified, corrupt entries refetch and changed digests never use earlier images",async()=>{
 let calls=0,entry;
 const disk={read:async()=>[entry],save:async rows=>{entry=rows[0];}};
 const fresh=()=>setup(async()=>{calls++;return image();},{disk});
 assert.equal(await get(fresh(),1),url);assert.ok(entry);
 assert.equal(await get(fresh(),1),url);assert.equal(calls,1);
 entry.bytes[31]^=1;
 const store=fresh();
 assert.equal(await get(store,1),url);assert.equal(calls,2);
 const changed={...row(1),assetSha256:"b".repeat(64)};
 assert.equal(await store.read(changed,new AbortController().signal),undefined);
 assert.equal(calls,3);assert.equal(store.peek(changed),undefined);
});
test("a transient gateway error backs off and a permanent failure can be retried manually",async()=>{
 let calls=0;
 const store=setup(async()=>++calls<4?new Response(null,{status:503}):image());
 assert.equal(await get(store,1),undefined);assert.equal(calls,3);
 assert.equal(await get(store,1),url);assert.equal(calls,4);
});
test("pack snapshots keep attribution without copying private designs, paths or account data",async()=>{
 const flag=packMember({name:"Latvia",dataUrl:url,design:{private:true},author:"creator",
  source:{community:true,licenseReference:"CC0",flagId:row(2).flagId,account:"hidden"}});
 const pack=await makePack(" Baltic ",[flag],async()=>url);
 assert.equal(pack.title,"Baltic");assert.equal(pack.flags[0].licenseReference,"CC0");
 assert.equal(libraryCopy(pack.flags[0]).source.community,true);
 assert.doesNotMatch(JSON.stringify(pack),/private|hidden/);
 await assert.rejects(makePack("X",[flag,flag],async()=>url));
 await assert.rejects(makePack("X",Array(129).fill(flag)));
 await assert.rejects(makePack("X",[{...flag,dataUrl:"data:image/svg+xml;base64,AAAA"}]));
 await assert.rejects(makePack("X",[{...flag,dataUrl:"data:image/png;base64,AAAA"}]));
 await assert.rejects(makePack("X",[{...flag,unexpected:"x"}]));
 await assert.rejects(importPack({size:packBytes+1}));
 await assert.rejects(importPack(new Blob([JSON.stringify({...pack,schema:"invalid"})])));
});

test("a cached thumbnail cannot authorize a new copy after moderation",async()=>{
 let entry,visible=true,calls=0;
 const disk={read:async()=>[entry],save:async rows=>{entry=rows[0];}};
 const store=setup(async()=>{calls++;return visible?image():new Response(null,{status:404});},{disk});
 await get(store,1);
 assert.ok(entry);
 assert.equal(await store.originalBase64(row(1)),png);
 visible=false;
 await assert.rejects(store.originalBase64(row(1)));
 assert.equal(calls,3);
});

test("a page of twelve cached flags opens with one disk read and no downloads",async()=>{
 const saved=new Map(),reads=[];
 const disk={read:async keys=>{reads.push(keys.length);return keys.map(k=>saved.get(k));},save:async entries=>{for(const entry of entries)saved.set(entry.key,entry);}};
 const page=store=>Promise.all(Array.from({length:12},(_,i)=>get(store,i+1)));
 await page(setup(async()=>image(),{disk}));assert.equal(saved.size,12);reads.length=0;
 let downloads=0;
 const store=setup(async()=>{downloads++;return image();},{disk});
 assert.deepEqual(await page(store),Array(12).fill(url));
 assert.deepEqual(reads,[12]);assert.equal(downloads,0);
 await page(store);assert.deepEqual(reads,[12]);assert.equal(downloads,0);
});
