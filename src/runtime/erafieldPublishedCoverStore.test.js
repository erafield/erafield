import test from 'node:test';import assert from 'node:assert/strict';import {createHash,randomUUID} from 'node:crypto';
import {createPublishedCoverStore} from './erafieldPublishedCoverStore.js';import {createPublicCatalogueController} from './erafieldPublicCatalogue.js';
const origin='http://127.0.0.1:4180',bytes=Buffer.from([255,216,255,217]),cover={mediaType:'image/jpeg',sha256:createHash('sha256').update(bytes).digest('hex'),width:1,height:1,base64:bytes.toString('base64')};
const row=()=>({scenarioId:randomUUID(),versionId:randomUUID(),creatorId:randomUUID(),creatorUsername:'Fixture',ordinal:1,title:'Fixture world',packageBytes:4,firstPublishedAt:'2026-12-16T00:00:00.000Z',updatedAt:'2026-12-16T00:00:00.000Z',ratingCount:0,averageRating:null,weightedRating:3,verifiedDownloadAccounts:0,trendingDownloadAccounts:0,categories:['historical'],tags:[]});
const json=(items,status=200)=>Response.json(status===200?{schemaVersion:1,items}:{error:{code:'COMMUNITY_UNAVAILABLE'}},{status,headers:{'Cache-Control':'no-store'}}),keys=r=>new URL(r.url).searchParams.get('targets').split(',').map(p=>{const [scenarioId,versionId]=p.split('.');return {scenarioId,versionId};});
const wait=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
test('real validated public batch: cold prime, immediate cache, same version reuse, new version isolated',async()=>{
 const x=row();let calls=0;const store=createPublishedCoverStore({origin,request:async r=>{calls++;assert.equal(r.credentials,'omit');assert.equal(r.headers.get('authorization'),null);return json(keys(r).map(k=>({...k,cover})));}});
 assert.equal(store.peek(x),undefined);await store.prime([x,x]);assert.deepEqual(store.peek(x),cover);assert.deepEqual(await store.read({...x,updatedAt:'different'}),cover);assert.equal(calls,1);
 assert.equal(store.peek({...x,distributable:false}),undefined);assert.equal(await store.read({...x,distributable:false}),undefined);assert.equal(calls,1);
 const changed={...x,versionId:randomUUID()};assert.equal(store.peek(changed),undefined);assert.deepEqual(await store.read(changed),cover);assert.equal(calls,2);
});
test('up to eight exact unique identities per batch; serial and duplicate in-flight requests coalesced',async()=>{
 const rows=Array.from({length:19},row);let active=0,peak=0;const sizes=[];
 const store=createPublishedCoverStore({origin,request:async r=>{active++;peak=Math.max(peak,active);const k=keys(r);sizes.push(k.length);await new Promise(r=>setTimeout(r,5));active--;return json(k.map(x=>({...x,cover})));}});
 const prime=store.prime(rows);const all=Promise.all([...rows.map(r=>store.read(r)),store.read(rows[0])]);await prime;assert((await all).every(x=>x?.sha256===cover.sha256));assert.deepEqual(sizes,[8,8,3]);assert.equal(peak,1);
});
test('only explicit null cached; omitted and failed covers retry; expired entries revalidate',async()=>{
 const x=row(),y=row();let now=0,calls=0,mode='absent';const store=createPublishedCoverStore({origin,now:()=>now,request:async r=>{calls++;const k=keys(r);return mode==='absent'?json([{...k[0],cover:null}]):mode==='bad'?json(k.map(x=>({...x,cover:{...cover,sha256:'0'.repeat(64)}}))):json(k.map(x=>({...x,cover})));}});
 const a=store.read(x),b=store.read(y);assert.equal(await a,null);assert.equal(await b,undefined);assert.equal(store.peek(x),null);assert.equal(store.peek(y),undefined);assert.equal(calls,1);
 mode='bad';assert.equal(await store.read(y),undefined);assert.equal(store.peek(y),undefined);
 mode='good';assert.deepEqual(await store.read(y),cover);assert.equal(await store.read(x),null);now=120001;assert.equal(store.peek(x),undefined);assert.deepEqual(await store.read(x),cover);assert.equal(calls,4);
});
test('prime holds first presentation only within bounded budget; slow result remains shared',async()=>{
 let calls=0;const x=row(),held=wait();const store=createPublishedCoverStore({origin,warmMs:5,request:async r=>{calls++;await held.promise;return json(keys(r).map(k=>({...k,cover})));}});
 await store.prime([x]);assert.equal(calls,1);assert.equal(store.peek(x),undefined);const joined=store.read(x);held.resolve();assert.deepEqual(await joined,cover);assert.deepEqual(store.peek(x),cover);assert.equal(calls,1);
});
test('aborted queued cover never dispatches, no cache bleed between origins, 64-entry bound',async()=>{
 let calls=0;const x=row();const loader=async r=>{calls++;return json(keys(r).map(k=>({...k,cover})));};const store=createPublishedCoverStore({origin,request:loader}),web=createPublishedCoverStore({origin:'https://erafield.net',request:loader});const abort=new AbortController();const p=store.read(x,abort.signal);abort.abort();assert.equal(await p,undefined);assert.equal(calls,0);
 const rows=Array.from({length:65},row);for(let i=0;i<rows.length;i+=8)await Promise.all(rows.slice(i,i+8).map(r=>store.read(r)));assert.equal(store.peek(rows[0]),undefined);assert.deepEqual(store.peek(rows[64]),cover);assert.equal(web.peek(rows[64]),undefined);
});
test('first meaningful catalogue render includes prefetched cover; superseded search cannot publish stale results',async()=>{
 const x=row();const y=row();const old=wait(),started=wait();let coverCalls=0;const seen=[];
 const request=async r=>{const u=new URL(r.url);if(u.pathname.endsWith('/covers')){const k=keys(r);coverCalls++;if(k.some(t=>t.scenarioId===x.scenarioId)){started.resolve();await old.promise;}return json(k.map(t=>({...t,cover})));}if(u.pathname.endsWith('/featured'))return json([]);return json([u.searchParams.get('q')==='old'?x:y]);};
 const store=createPublishedCoverStore({origin,request,warmMs:1000});const c=createPublicCatalogueController({origin,desktop:true,request,coverStore:store});c.subscribe(()=>{const s=c.getSnapshot();if(s.phase==='ready')seen.push({id:s.workshop[0].scenarioId,art:store.peek(s.workshop[0])?.sha256});});
 const prior=c.search({q:'old'});await started.promise;const next=c.search({q:'new'});old.resolve();await Promise.all([prior,next]);assert.deepEqual(seen,[{id:y.scenarioId,art:cover.sha256}]);assert.equal(coverCalls,2);c.dispose();
});