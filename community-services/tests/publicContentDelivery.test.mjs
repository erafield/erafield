import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {createInspectionDatabase} from '../admin/inspectionDatabase.mjs';
import {createCommunityReadService} from '../api/communityReadService.mjs';
import {createPostgresCommunityReadRepository} from '../api/postgresCommunityReadRepository.mjs';
import {createMemoryPublicObjectStore} from '../contracts/memoryPublicObjectStore.mjs';
import {createPostgresPublicDeliveryRepository} from '../api/postgresPublicDeliveryRepository.mjs';
import {createPublicContentDelivery} from '../api/publicContentDelivery.mjs';
import {startLocalContentDeliveryServer} from '../api/localCommunityReadServer.mjs';
import {fixturePng,fixtureScenarioZip,publishFixtureFlag,publishFixtureVersion} from './publicContentFixture.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const png=fixturePng(),zip=fixtureScenarioZip();
const expectation=(b=zip,s=randomUUID(),v=randomUUID())=>({scenarioId:s,versionId:v,sha256:hash(b),bytes:b.length});
const flagExpectation=r=>({sha256:r.sha256,bytes:r.bytes,widthPx:r.technical.widthPx,heightPx:r.technical.heightPx,mediaType:r.technical.mediaType});
const deny=(fn,code)=>assert.throws(fn,{code});
test('flag staging checks actual bytes, content dedup, immutable copies and dimensions',()=>{
 const s=createMemoryPublicObjectStore(),b=Buffer.from(png),r=s.stageFlag(b),e=flagExpectation(r);
 b.fill(0);assert.deepEqual(s.readFlag(e).bytes,png);
 const read=s.readFlag(e).bytes;read.fill(0);assert.deepEqual(s.readFlag(e).bytes,png);
 assert.deepEqual(s.stageFlag(png),r);assert.deepEqual(s.stats(),{bytes:png.length,objects:1,bindings:1});
 deny(()=>s.readFlag({...e,widthPx:3}),'OBJECT_BINDING_MISMATCH');
 deny(()=>s.readFlag({...e,mediaType:'image/webp'}),'INVALID_OBJECT_EXPECTATION');
 deny(()=>s.readFlag({...e,sha256:'f'.repeat(64)}),'OBJECT_UNAVAILABLE');
 assert.throws(()=>s.stageFlag(Buffer.alloc(100)),/FLAG_PNG/);
});
test('scenario exact identity/digest/size, partial receipt and physical dedup without alias merging',async()=>{
 const s=createMemoryPublicObjectStore(),a=expectation(),b=expectation(zip,a.scenarioId),input=Buffer.from(zip);
 const pending=s.stageScenario(a,input);input.fill(0);
 const r=await pending;assert.equal(r.technical.structure.jsonContent.status,'partial');assert.equal(r.technical.structure.jsonContent.rightsVerified,false);
 assert.deepEqual(s.readScenario(a).bytes,zip);assert.deepEqual(await s.stageScenario(a,zip),r);
 await s.stageScenario(b,zip);assert.deepEqual(s.stats(),{bytes:zip.length,objects:1,bindings:2});
 deny(()=>s.readScenario({...a,versionId:randomUUID()}),'OBJECT_UNAVAILABLE');
 deny(()=>s.readScenario({...a,bytes:a.bytes+1}),'OBJECT_BINDING_MISMATCH');
 await assert.rejects(s.stageScenario(a,fixtureScenarioZip('other')),{code:'OBJECT_BINDING_MISMATCH'});
 const other=fixtureScenarioZip('other');await assert.rejects(s.stageScenario(expectation(other,a.scenarioId,a.versionId),other),{code:'OBJECT_BINDING_CONFLICT'});
});
test('invalid archive never staged; concurrent validation, capacity and alias limits bounded',async()=>{
 const s=createMemoryPublicObjectStore({maxBytes:zip.length,maxObjects:1,maxBindings:2}),a=expectation(),pending=s.stageScenario(a,zip);
 await assert.rejects(s.stageScenario(expectation(),zip),{code:'STORE_VALIDATION_BUSY'});await pending;
 await s.stageScenario(expectation(),zip);
 await assert.rejects(s.stageScenario(expectation(),zip),{code:'STORE_BINDING_LIMIT'});
 const t=createMemoryPublicObjectStore({maxBytes:png.length});
 t.stageFlag(png);await assert.rejects(t.stageScenario(expectation(),zip),{code:'STORE_CAPACITY'});
 const invalid=Buffer.from('not zip'),u=createMemoryPublicObjectStore();
 await assert.rejects(u.stageScenario(expectation(invalid),invalid));assert.deepEqual(u.stats(),{bytes:0,objects:0,bindings:0});
});
let db,store,handle,owner,reader,mod,p,f,alias,missing,old;
const q=(sql,args=[])=>db.query(sql,args),one=async(sql,args=[])=>(await q(sql,args)).rows[0];
const scenarioPath=p=>'/v1/workshop/'+p.scenarioId+'/versions/'+p.versionId+'/package';
const flagPath=f=>'/v1/flags/'+f.flagId+'/image';
const req=(path,method='GET',headers={})=>handle(new Request('http://127.0.0.1:4190'+path,{method,headers}));
const body=async(r,expected,type)=>{
 assert.equal(r.status,200);assert.equal(r.headers.get('content-type'),type);
 assert.equal(r.headers.get('cache-control'),'no-store');assert.equal(r.headers.get('x-content-sha256'),hash(expected));
 assert.equal(Number(r.headers.get('content-length')),expected.length);assert.deepEqual(Buffer.from(await r.arrayBuffer()),expected);
};
before(async()=>{
 ({db}=await createInspectionDatabase());store=createMemoryPublicObjectStore();
 const account=async name=>(await one('SELECT account_id FROM erafield_private.accounts WHERE username=$1',[name])).account_id;
 owner=await account('Atlas_Creator');reader=await account('Demo_Reader');mod=await account('Demo_Moderator');
 p=await publishFixtureVersion(db,store,owner,zip);
 f=await publishFixtureFlag(db,store,owner,png);
 alias=await publishFixtureFlag(db,store,owner,png,'QA shared image alias');
 missing=await one("SELECT scenario_id AS \"scenarioId\",version_id AS \"versionId\" FROM erafield_private.workshop_publications WHERE title LIKE '1912%'");
 handle=createPublicContentDelivery({fallback:createCommunityReadService(createPostgresCommunityReadRepository(db)),repository:createPostgresPublicDeliveryRepository(db),store});
});
after(async()=>{if(db)await db.close();});
test('real current public registry delivers exact PNG and ZIP, missing object fails closed',async()=>{
 await body(await req(scenarioPath(p)),zip,'application/zip');await body(await req(flagPath(f)),png,'image/png');
 assert.equal((await req(scenarioPath(missing))).status,503);
 assert.equal((await req(scenarioPath({...p,versionId:randomUUID()}))).status,404);
 assert.equal((await req(flagPath({flagId:randomUUID()}))).status,404);
 assert.equal((await req('/v1/flags/'+f.sha256+'/image')).status,404);
 assert.equal((await req('/flag-assets/'+f.sha256)).status,404);
});
test('public metadata route stays functional; binary routes reject methods, queries and ranges',async()=>{
 assert.equal((await req('/v1/workshop')).status,200);
 for(const method of ['POST','HEAD','PUT','DELETE'])assert.equal((await req(flagPath(f),method)).status,405);
 assert.equal((await req(flagPath(f)+'?digest='+f.sha256)).status,400);
 assert.equal((await req(scenarioPath(p),'GET',{Range:'bytes=0-9'})).status,400);
});
test('real loopback byte delivery integrity, no new telemetry, close and foreign origin/range rejection',async()=>{
 const server=await startLocalContentDeliveryServer(handle);
 const count=async()=>(await one('SELECT count(*)::int AS n FROM erafield_private.workshop_download_receipts')).n;
 const before=await count();
 try{
  await body(await fetch(server.baseUrl+scenarioPath(p)),zip,'application/zip');
  await body(await fetch(server.baseUrl+flagPath(f)),png,'image/png');
  assert.equal((await fetch(server.baseUrl+'/v1/workshop')).status,200);
  assert.equal((await fetch(server.baseUrl+flagPath(f),{headers:{Origin:'https://example.invalid'}})).status,403);
  assert.equal((await fetch(server.baseUrl+scenarioPath(p),{headers:{Range:'bytes=0-2'}})).status,400);
 }finally{await server.close();}
 await assert.rejects(fetch(server.baseUrl+flagPath(f)));assert.equal(await count(),before);
});
test('updated scenario rejects old version even if stored; same bytes dedup retained',async()=>{
 old=p;const before=store.stats();
 p=await publishFixtureVersion(db,store,owner,zip,old.scenarioId,2,old.versionId);
 assert.equal(store.stats().bytes,before.bytes);assert.equal(store.stats().bindings,before.bindings+1);
 assert.equal((await req(scenarioPath(old))).status,404);await body(await req(scenarioPath(p)),zip,'application/zip');
});
test('unlisting one shared-image flag blocks its own route but preserves public alias',async()=>{
 const report=(await one("SELECT erafield_private.submit_content_report($1,$2,NULL,NULL,$3,'metadata','QA report') AS id",[reader,randomUUID(),f.flagId])).id;
 await q("SELECT erafield_private.decide_content_report($1,$2,$3,'unlist','QA decision')",[mod,randomUUID(),report]);
 assert.equal((await req(flagPath(f))).status,404);await body(await req(flagPath(alias)),png,'image/png');
});
test('unlisted scenario denies delivery despite exact version and retained bytes',async()=>{
 const report=(await one("SELECT erafield_private.submit_content_report($1,$2,$3,$4,NULL,'metadata','QA report') AS id",[reader,randomUUID(),p.scenarioId,p.versionId])).id;
 await q("SELECT erafield_private.decide_content_report($1,$2,$3,'unlist','QA decision')",[mod,randomUUID(),report]);
 assert.equal((await req(scenarioPath(p))).status,404);assert.deepEqual(store.readScenario(p).bytes,zip);
});
test('transport refuses mismatched digest and oversize declared payload before response',async()=>{
 for(const headers of [
  {'Content-Type':'image/png','Content-Length':String(png.length),'X-Content-SHA256':'f'.repeat(64)},
  {'Content-Type':'image/png','Content-Length':'2000001','X-Content-SHA256':hash(png)},
  {'Content-Type':'application/zip','Content-Length':'50000001','X-Content-SHA256':hash(png)},
  {'Content-Type':'image/png','Content-Length':String(png.length-1),'X-Content-SHA256':hash(png)},
  {'Content-Type':'image/svg+xml','Content-Length':String(png.length),'X-Content-SHA256':hash(png)}
 ]){
  const s=await startLocalContentDeliveryServer(async()=>new Response(png,{headers}));
  try{const r=await fetch(s.baseUrl+'/v1/flags/qa/image');assert.equal(r.status,503);assert.deepEqual(await r.json(),{error:{code:'COMMUNITY_UNAVAILABLE'}});}finally{await s.close();}
 }
});

test('cancelled public package delivery cannot return archive after storage or transaction await',async()=>{
 const b=Buffer.from('synthetic archive bytes'),scenarioId=randomUUID(),versionId=randomUUID(),record={scenarioId,versionId,sha256:hash(b),bytes:b.length};
 for(const point of ['before','storage','transaction']){
  const ctl=new AbortController();let reads=0,lookups=0;
  const service=createPublicContentDelivery({fallback:()=>assert.fail(),repository:{withScenario:async(_s,_v,fn)=>{lookups++;const response=await fn(record);if(point==='transaction')ctl.abort();return response;},withFlag:()=>assert.fail()},store:{readScenario:async()=>{reads++;if(point==='storage')ctl.abort();return {bytes:b,receipt:{sha256:record.sha256}};},readFlag:()=>assert.fail()}});
  if(point==='before')ctl.abort();
  const response=await service(new Request('https://api.erafield.net/v1/workshop/'+scenarioId+'/versions/'+versionId+'/package',{signal:ctl.signal}));assert.equal(response.status,503);assert.equal(response.headers.get('x-content-sha256'),null);assert.equal(lookups,point==='before'?0:1);assert.equal(reads,point==='before'?0:1);
 }
});
