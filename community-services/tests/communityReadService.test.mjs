import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {createInspectionDatabase} from '../admin/inspectionDatabase.mjs';
import {createCommunityReadService} from '../api/communityReadService.mjs';
import {createPostgresCommunityReadRepository} from '../api/postgresCommunityReadRepository.mjs';
import {startLocalCommunityReadServer} from '../api/localCommunityReadServer.mjs';
import {request as httpRequest} from 'node:http';
let db,handle,repo;
const request=(path,method='GET',headers={})=>handle(new Request('http://127.0.0.1:4190'+path,{method,headers}));
const get=async path=>{const r=await request(path);assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');const b=await r.json();assert.equal(b.schemaVersion,1);return b.items;};
before(async()=>{({db}=await createInspectionDatabase());repo=createPostgresCommunityReadRepository(db);handle=createCommunityReadService(repo);});
after(async()=>{if(db)await db.close();});
test('public Workshop executes real current-version SQL and returns bounded metadata',async()=>{
 const rows=await get('/v1/workshop');
 assert.equal(rows.length,3);assert.ok(rows.every(r=>typeof r.ratingCount==='number'&&typeof r.weightedRating==='number'));
 const r=rows.find(x=>x.title.includes('1912'));assert.equal(r.ordinal,2);assert.equal(r.averageRating,4.5);
 assert.ok(r.categories.includes('historical'));assert.ok(r.tags.includes('europe'));
 assert.deepEqual(Object.keys(r).sort(),['scenarioId','versionId','creatorId','creatorUsername','ordinal','title','packageBytes','firstPublishedAt','updatedAt','ratingCount','averageRating','weightedRating','verifiedDownloadAccounts','trendingDownloadAccounts','categories','tags'].sort());
});
test('real search, ranking, category, tag, literal term and limit',async()=>{
 const rows=await get('/v1/workshop?sort=top_rated&q=1912&category=historical&tag=europe&limit=1');
 assert.equal(rows.length,1);assert.equal(rows[0].ordinal,2);
 assert.equal((await get('/v1/workshop?q=%25')).length,0);
 assert.equal((await get('/v1/workshop?q=%27%20OR%201%3D1')).length,0);
 assert.equal((await get('/v1/workshop?category=fictional')).length,1);
});
test('Featured follows latest admitted version, no private reviewed-version or decision reason',async()=>{
 const rows=await get('/v1/workshop/featured');assert.equal(rows.length,1);assert.equal(rows[0].ordinal,2);assert.equal(rows[0].featuredSlot,1);
 assert.ok(!Object.hasOwn(rows[0],'reason'));assert.ok(!Object.hasOwn(rows[0],'assignmentId'));
 const all=await get('/v1/workshop');assert.equal(all.find(x=>x.scenarioId===rows[0].scenarioId).versionId,rows[0].versionId);
});
test('flags include restored public records, omit unlisted record and private receipts',async()=>{
 const rows=await get('/v1/flags');assert.equal(rows.length,3);assert.ok(rows.some(x=>x.title==='Reinstated demonstration flag'));assert.ok(!rows.some(x=>x.title==='Flag under appeal'));
 const row=rows[0];assert.ok(row.tags.length>=3);assert.ok(row.assetSha256);assert.ok(row.licenseReference);
 for(const k of ['objectKey','storageSha256','validationSha256','policySha256','requestId','discordSubject'])assert.ok(!Object.hasOwn(row,k));
 const f=await get('/v1/flags?subject='+row.subjectId+'&classification=historical&limit=1');assert.equal(f.length,1);assert.equal(f[0].classification,'historical');
});
test('no account/cloud/moderation/download/mutation routes or client-controlled actor',async()=>{
 for(const path of ['/v1/accounts','/v1/cloud','/v1/moderation','/v1/workshop/download','/v1/flags/upload','/v1/workshop/constructor','/constructor'])assert.equal((await request(path)).status,404);
 for(const m of ['POST','PUT','PATCH','DELETE','OPTIONS','HEAD']){const r=await request('/v1/workshop',m);assert.equal(r.status,405);assert.equal(r.headers.get('allow'),'GET');}
 assert.equal((await request('/v1/workshop?actorId=anything')).status,400);
 const rows=await request('/v1/workshop','GET',{'Authorization':'Bearer fabricated','Origin':'https://example.invalid'});assert.equal(rows.status,200);assert.equal(rows.headers.get('access-control-allow-origin'),null);
});
test('malformed, duplicate, unknown and out-of-range queries fail closed',async()=>{
 for(const path of ['/v1/workshop?limit=0','/v1/workshop?limit=51','/v1/workshop?limit=01','/v1/workshop?limit=1e1','/v1/workshop?q=x&q=y','/v1/workshop?q=%ZZ','/v1/workshop?q=%FF','/v1/workshop?q=%00','/v1/workshop?q='+('x'.repeat(129)),'/v1/workshop?sort=bad','/v1/workshop?category=modern','/v1/workshop?tag=BAD','/v1/workshop?__proto__=x','/v1/workshop/featured?limit=1','/v1/flags?classification=unknown','/v1/flags?subject=bad'])assert.equal((await request(path)).status,400,path);
 assert.equal((await request('/v1/workshop?q='+('x'.repeat(4100)))).status,414);
});
test('repository exceptions and malformed shape return generic error; extra private top-level fields dropped',async()=>{
 const r=await repo.searchWorkshop('new','',null,null,1);
 const broken=createCommunityReadService({...repo,searchWorkshop:async()=>{throw Error('SECRET CONNECTION STRING');}});
 const resp=await broken(new Request('http://localhost/v1/workshop'));assert.equal(resp.status,503);assert.deepEqual(await resp.json(),{error:{code:'COMMUNITY_UNAVAILABLE'}});
 for(const rows of [[{}],Array(25).fill(r[0])]){
  const h=createCommunityReadService({...repo,searchWorkshop:async()=>rows});assert.equal((await h(new Request('http://localhost/v1/workshop'))).status,503);
 }
 const h=createCommunityReadService({...repo,searchWorkshop:async()=>[{...r[0],privateReason:'SECRET',storageKey:'SECRET'}]});
 const b=await (await h(new Request('http://localhost/v1/workshop'))).json();assert.ok(!JSON.stringify(b).includes('SECRET'));
});

test('real loopback HTTP server serves all three routes and closes after smoke test',async()=>{
 const server=await startLocalCommunityReadServer(handle);
 try{
  assert.ok(server.baseUrl.startsWith('http://127.0.0.1:'));
  for(const path of ['/v1/workshop','/v1/workshop/featured','/v1/flags']){
   const res=await fetch(server.baseUrl+path);assert.equal(res.status,200);assert.equal(res.headers.get('cache-control'),'no-store');assert.ok((await res.json()).items.length);
  }
  const forbidden=await fetch(server.baseUrl+'/v1/workshop',{headers:{Origin:'https://example.invalid'}});assert.equal(forbidden.status,403);
  const post=await fetch(server.baseUrl+'/v1/workshop',{method:'POST'});assert.equal(post.status,405);
  const notFound=await fetch(server.baseUrl+'/v1/cloud');assert.equal(notFound.status,404);
 }finally{await server.close();}
 await assert.rejects(fetch(server.baseUrl+'/v1/workshop'));
});
test('loopback transport rejects foreign Host, fetch-site, request bodies and absolute targets',async()=>{
 const server=await startLocalCommunityReadServer(handle);
 const raw=(path,headers={},body=null)=>new Promise((resolve,reject)=>{
  const u=new URL(server.baseUrl),req=httpRequest({hostname:u.hostname,port:u.port,path,method:'GET',headers,agent:false},res=>{res.resume();res.on('end',()=>resolve(res.statusCode));});
  req.on('error',reject);req.end(body);
 });
 try{
  assert.equal(await raw('/v1/workshop',{Host:'example.invalid'}),403);
  assert.equal(await raw('/v1/workshop',{'Sec-Fetch-Site':'cross-site'}),403);
  assert.equal(await raw('/v1/workshop',{'Content-Length':'1'},'x'),400);
  assert.equal(await raw('http://example.invalid/v1/workshop'),400);
  assert.equal(await raw('//example.invalid/v1/workshop'),400);
 }finally{await server.close();}
});
