import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createWorkshopCreatorClient} from '../client/workshopCreatorClient.mjs';
import {createCommunityReadService} from '../api/communityReadService.mjs';
const origin='https://alpha.invalid',target={scenarioId:randomUUID(),versionId:randomUUID(),creatorId:randomUUID()},creatorUsername='Fixture_Creator';
const row=(t=target)=>({...t,creatorUsername,ordinal:1,title:'Fixture',packageBytes:1000,firstPublishedAt:'2026-12-11T00:00:00.000Z',updatedAt:'2026-12-11T00:00:01.000Z',ratingCount:2,averageRating:4.5,weightedRating:3.7,verifiedDownloadAccounts:3,trendingDownloadAccounts:1,categories:['historical'],tags:['fixture']});
const profile=(t=target)=>({schemaVersion:1,scenarioId:t.scenarioId,versionId:t.versionId,creatorUsername,scenarioCount:1,ratingCount:2,scenarioDownloadSignals:3,items:[row(t)]});
const json=(v,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'no-store'}});
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
test('real creator service response binds observed identity; guest request carries no credentials',async()=>{
 const p=profile(),calls=[];
 const handle=createCommunityReadService({searchWorkshop(){},listFeatured(){},searchFlags(){},async getCreator(s,v){assert.equal(s,target.scenarioId);assert.equal(v,target.versionId);return p;}});
 const client=createWorkshopCreatorClient({origin,request:r=>{calls.push(r);return handle(r);}});
 const result=await client.load(target);assert.deepEqual(result,{phase:'ready',profile:p});assert.equal(client.getState(),result);
 assert.ok(Object.isFrozen(result.profile.items[0].tags));
 assert.equal(calls.length,1);const r=calls[0];assert.equal(r.method,'GET');assert.equal(r.credentials,'omit');assert.equal(r.redirect,'error');assert.equal(r.cache,'no-store');assert.equal(r.headers.get('authorization'),null);assert.ok(!r.url.includes(target.creatorId));
});
test('wrong creator, version, totals, duplicates, unknown fields and malformed metadata rejected',async()=>{
 const p=profile();
 for(const v of [{...p,scenarioId:randomUUID()},{...p,versionId:randomUUID()},{...p,ratingCount:3},{...p,scenarioDownloadSignals:2},{...p,private:'fixture'},{...p,items:[{...row(),creatorId:randomUUID()}]},{...p,items:[{...row(),versionId:randomUUID()}]},{...p,items:[{...row(),title:''}]},{...p,items:[{...row(),updatedAt:null}]},{...p,items:[{...row(),averageRating:null}]},{...p,items:[{...row(),privateReason:'fixture'}]},{...p,scenarioCount:2,ratingCount:4,scenarioDownloadSignals:6,items:[row(),row()]}]){
  const client=createWorkshopCreatorClient({origin,request:async()=>json(v)});
  assert.deepEqual(await client.load(target),{phase:'unavailable',profile:null});
 }
});
test('bounded partial page may omit selected scenario but must retain canonical owner',async()=>{
 const p=profile();p.scenarioCount=25;p.ratingCount=50;p.scenarioDownloadSignals=75;
 p.items=Array.from({length:24},()=>row({...target,scenarioId:randomUUID(),versionId:randomUUID()}));
 const client=createWorkshopCreatorClient({origin,request:async()=>json(p)});
 assert.equal((await client.load(target)).phase,'ready');
});
test('selection change and explicit invalidation cannot restore old profile',async()=>{
 const pending=deferred(),started=deferred(),next={...target,scenarioId:randomUUID(),versionId:randomUUID()};
 const client=createWorkshopCreatorClient({origin,request:r=>{if(r.url.includes(target.scenarioId)){started.resolve(r);return pending.promise;}return Promise.resolve(json(profile(next)));}});
 const first=client.load(target),r=await started.promise;
 const second=await client.load(next);assert.equal(second.phase,'ready');assert.equal(r.signal.aborted,true);
 pending.resolve(json(profile()));assert.equal((await first).phase,'selection_changed');assert.equal(client.getState(),second);
 assert.deepEqual(client.invalidate(),{phase:'idle',profile:null});
});
test('hidden version and unavailable transport clear selected profile, invalid input never sends',async()=>{
 let calls=0;
 const client=createWorkshopCreatorClient({origin,request:async()=>{calls++;return calls===1?json(profile()):calls===2?json({error:{code:'SCENARIO_VERSION_NOT_PUBLIC'}},404):new Response('bad');}});
 assert.equal((await client.load(target)).phase,'ready');
 assert.deepEqual(await client.load(target),{phase:'not_public',profile:null});
 assert.deepEqual(await client.load(target),{phase:'unavailable',profile:null});
 assert.deepEqual(await client.load({...target,actorId:randomUUID()}),{phase:'invalid_input',profile:null});assert.equal(calls,3);
});
