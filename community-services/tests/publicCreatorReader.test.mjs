import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createPublicCreatorReader} from '../api/publicCreatorReader.mjs';
import {createCommunityReadService} from '../api/communityReadService.mjs';
const creatorId=randomUUID(),scenarioId=randomUUID(),versionId=randomUUID(),creatorUsername='Fixture_Creator';
const row=(s=randomUUID(),v=randomUUID())=>({scenarioId:s,versionId:v,creatorId,creatorUsername,ordinal:1,title:'Fixture',packageBytes:1000,firstPublishedAt:'2026-12-11T00:00:00+00:00',updatedAt:'2026-12-11T00:00:01+00:00',ratingCount:'2',averageRating:'4.5',weightedRating:'3.7',verifiedDownloadAccounts:'3',trendingDownloadAccounts:'1',categories:['historical'],tags:['fixture'],privateReason:'must not leak'});
const profile=(items=[row(scenarioId,versionId)])=>({creatorId,creatorUsername,scenarioCount:String(items.length),ratingCount:String(items.length*2),scenarioDownloadSignals:String(items.length*3),items});
const reader=v=>createPublicCreatorReader({async query(sql,args){assert.deepEqual(args,[scenarioId,versionId]);assert.ok(sql.includes('workshop_distributable_catalogue'));assert.ok(sql.includes('LIMIT 24'));assert.ok(sql.includes('owner_rows AS MATERIALIZED'));return {rows:v};}});
test('creator profile retains totals over full catalogue, not just 24 visible rows',async()=>{
 const p=profile(Array.from({length:24},()=>row()));p.scenarioCount='25';p.ratingCount='50';p.scenarioDownloadSignals='75';
 const v=await reader([p])(scenarioId,versionId);
 assert.equal(v.scenarioCount,25);assert.equal(v.ratingCount,50);assert.equal(v.scenarioDownloadSignals,75);assert.equal(v.items.length,24);
 assert.equal(v.items[0].firstPublishedAt,'2026-12-11T00:00:00.000Z');assert.equal(v.items[0].averageRating,4.5);
 assert.ok(!JSON.stringify(v).includes('must not leak'));
});
test('missing exact version returns null; inconsistent identity, counts or dates fail closed',async()=>{
 assert.equal(await reader([])(scenarioId,versionId),null);
 for(const p of [{...profile(),scenarioCount:'0'},{...profile(),ratingCount:'1'},{...profile(),ratingCount:'3'},{...profile(),scenarioDownloadSignals:'2'},{...profile(),scenarioCount:'2'},profile([row(scenarioId,randomUUID())]),profile([{...row(scenarioId,versionId),creatorId:randomUUID()}]),profile([{...row(scenarioId,versionId),updatedAt:'not a date'}]),profile([{...row(scenarioId,versionId),updatedAt:null}]),profile(Array.from({length:25},()=>row()))]){
  await assert.rejects(reader([p])(scenarioId,versionId));
 }
 await assert.rejects(reader([profile(),profile()])(scenarioId,versionId),/INVALID_CREATOR_PROFILE/);
});
test('creator HTTP surface preserves explicit fields and never returns arbitrary repository fields',async()=>{
 const selected=await reader([profile()])(scenarioId,versionId);
 let calls=0;
 const handle=createCommunityReadService({searchWorkshop(){},listFeatured(){},searchFlags(){},async getCreator(){calls++;return {...selected,privateReason:'must not leak',items:selected.items.map(x=>({...x,privateReason:'must not leak'}))};}});
 const path='https://alpha.invalid/v1/workshop/creator?scenarioId='+scenarioId+'&versionId='+versionId;
 const r=await handle(new Request(path));assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');assert.deepEqual(await r.json(),{schemaVersion:1,...selected});
 for(const u of [path+'&actorId='+creatorId,path+'&versionId='+versionId,path.replace(versionId,'bad'),path.replace(versionId,'%FF')])assert.equal((await handle(new Request(u))).status,400);
 assert.equal((await handle(new Request(path,{method:'POST'}))).status,405);assert.equal(calls,1);
});
