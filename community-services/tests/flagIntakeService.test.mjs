import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {request as httpRequest} from 'node:http';
import {createInspectionDatabase} from '../admin/inspectionDatabase.mjs';
import {createCommunityReadService} from '../api/communityReadService.mjs';
import {createPostgresCommunityReadRepository} from '../api/postgresCommunityReadRepository.mjs';
import {createPostgresCommunityWriteRepository} from '../api/postgresCommunityWriteRepository.mjs';
import {createAuthenticatedCommunityService} from '../api/authenticatedCommunityService.mjs';
import {createSyntheticSessions} from '../api/syntheticSessions.mjs';
import {createFlagIntakeService,FLAG_INTAKE_BODY_LIMIT} from '../api/flagIntakeService.mjs';
import {createMemoryPublicObjectStore} from '../contracts/memoryPublicObjectStore.mjs';
import {createPostgresPublicDeliveryRepository} from '../api/postgresPublicDeliveryRepository.mjs';
import {createPublicContentDelivery} from '../api/publicContentDelivery.mjs';
import {startLocalFlagIntakeServer} from '../api/localCommunityReadServer.mjs';
import {fixturePng} from './publicContentFixture.mjs';
const png=fixturePng(),sha=createHash('sha256').update(png).digest('hex');
const evidence=createHash('sha256').update('QA ONLY synthetic policy decision').digest('hex');
const qaPolicy=c=>({decision:'allow',binding:c.binding,policyEvidenceSha256:evidence});
let db,store,sessions,repo,base,handle,actor,other,mod,subject,token,first;
const one=async(s,p=[])=>(await db.query(s,p)).rows[0];
async function issue(id,claims={}){
 const row=await one('SELECT governance_revision::text AS rev FROM erafield_private.accounts WHERE account_id=$1',[id]);
 return sessions.issue({accountId:id,governanceRevision:row.rev,...claims});
}
const payload=()=>({requestId:randomUUID(),subjectId:subject,title:'QA only flag',classification:'historical',flagType:'national',governmentKey:'republic',validFromYear:1918,validToYear:1940,tags:['national','history','fixture'],attribution:'QA only',sourceReference:'Private synthetic image',licenseReference:'QA only; no external publication',imageBase64:png.toString('base64')});
const make=policy=>createFlagIntakeService({fallback:base,repository:repo,sessions,store,...(policy===undefined?{}:{policy})});
const req=(h,v,t=token,headers={})=>h(new Request('http://127.0.0.1:4190/v1/flags/publish',{method:'POST',headers:{'Content-Type':'application/json',...(t?{Authorization:'Bearer '+t}:{}),...headers},body:typeof v==='string'?v:JSON.stringify(v)}));
async function deny(h,v,t,status,code,headers){const r=await req(h,v,t,headers),b=await r.json();assert.equal(r.status,status,JSON.stringify(b));assert.equal(b.error.code,code);}
async function publish(v,t=token){const r=await req(handle,v,t),b=await r.json();assert.equal(r.status,200,JSON.stringify(b));return b;}
const flagsCount=async()=>(await one('SELECT count(*)::int AS n FROM erafield_private.community_flags')).n;
before(async()=>{
 ({db}=await createInspectionDatabase());store=createMemoryPublicObjectStore();sessions=createSyntheticSessions();repo=createPostgresCommunityWriteRepository(db);
 const id=async n=>(await one('SELECT account_id FROM erafield_private.accounts WHERE username=$1',[n])).account_id;
 actor=await id('Demo_Player');other=await id('Demo_Reader');mod=await id('Demo_Moderator');
 subject=(await one("SELECT subject_id FROM erafield_private.flag_subjects WHERE subject_key='demo-polity'")).subject_id;
 token=await issue(actor);
 base=createAuthenticatedCommunityService({readService:createCommunityReadService(createPostgresCommunityReadRepository(db)),repository:repo,sessions});
 handle=make(qaPolicy);
});
after(async()=>{sessions?.clear();if(db)await db.close();});
test('default deny and exact bound policy required; no storage or DB write',async()=>{
 const n=await flagsCount(),v=payload();
 for(const h of [make(),make(()=>({decision:'allow',binding:'f'.repeat(64),policyEvidenceSha256:evidence})),make(c=>({...qaPolicy(c),extra:'x'})),make(c=>({...qaPolicy(c),decision:'deny'})),make(c=>({...qaPolicy(c),policyEvidenceSha256:'not-a-digest'}))])await deny(h,v,token,403,'FLAG_POLICY_NOT_ADMITTED');
 assert.equal(await flagsCount(),n);assert.deepEqual(store.stats(),{bytes:0,objects:0,bindings:0});
});
test('only current verified session can publish; no forged actor, cookie or client policy',async()=>{
 const v=payload();await deny(handle,v,null,401,'SESSION_INVALID');
 await deny(handle,v,'a'.repeat(64),401,'SESSION_INVALID');
 await deny(handle,v,await issue(actor,{emailVerified:false}),403,'EMAIL_VERIFICATION_REQUIRED');
 await deny(handle,v,await issue(actor,{profileComplete:false}),403,'PROFILE_REQUIRED');
 await deny(handle,v,await issue(mod),403,'STAFF_MFA_REQUIRED');
 await deny(handle,{...v,actorId:other},token,400,'INVALID_BODY');
 await deny(handle,{...v,policyDigest:evidence},token,400,'INVALID_BODY');
 await deny(handle,v,token,400,'INVALID_REQUEST',{Cookie:'ambient=1'});
 assert.equal(store.stats().objects,0);
});
test('mandatory unique normalized tags, metadata/date/subject and byte validity',async()=>{
 const v=payload();
 for(const change of [{tags:['history','national']},{tags:['history','history','national']},{tags:['History','national','fixture']},{validFromYear:1941},{validFromYear:0},{governmentKey:'Republic'},{licenseReference:''},{classification:'other'},{flagType:'unknown'},{subjectId:'bad'},{title:'\n'}])await deny(handle,{...v,...change},token,400,'INVALID_BODY');
 await deny(handle,{...v,subjectId:randomUUID()},token,404,'SUBJECT_NOT_FOUND');
 await deny(handle,{...v,imageBase64:v.imageBase64+'\n'},token,400,'INVALID_IMAGE_ENCODING');
 await deny(handle,{...v,imageBase64:Buffer.from('not PNG').toString('base64')},token,400,'INVALID_FLAG_IMAGE');
 await deny(handle,JSON.stringify(v).replace('"title":','"title":"duplicate","title":'),token,400,'INVALID_BODY');
 assert.equal(store.stats().objects,0);
});
test('actual PNG upload creates immutable asset and metadata, canonical tags, exact own replay',async()=>{
 const v=payload(),n=await flagsCount();first=await publish(v);
 assert.equal(first.assetSha256,sha);assert.equal(await flagsCount(),n+1);
 assert.deepEqual(await publish({...v,tags:[...v.tags].reverse()}),first);
 assert.equal(await flagsCount(),n+1);assert.deepEqual(store.stats(),{bytes:png.length,objects:1,bindings:1});
 const r=await one('SELECT owner_id,tags,asset_sha256 FROM erafield_private.community_flags WHERE flag_id=$1',[first.flagId]);
 assert.equal(r.owner_id,actor);assert.deepEqual(r.tags,['fixture','history','national']);assert.equal(r.asset_sha256,sha);
 const asset=await one('SELECT image_bytes,width_px,height_px,media_type FROM erafield_private.flag_assets WHERE asset_sha256=$1',[sha]);
 assert.deepEqual(asset,{image_bytes:png.length,width_px:2,height_px:1,media_type:'image/png'});
 await deny(handle,{...v,title:'Changed'},token,409,'IDEMPOTENCY_CONFLICT');
 const a=await publish({...v,title:'Another owner'},await issue(other));
 assert.notEqual(a.flagId,first.flagId);assert.equal(a.assetSha256,first.assetSha256);
 assert.deepEqual(store.stats(),{bytes:png.length,objects:1,bindings:1});
});
test('restricted or banned accounts cannot publish and stale session cannot replay',async()=>{
 const t=await issue(other);
 await db.query("UPDATE erafield_private.accounts SET publishing_restricted_until=clock_timestamp()+interval '1 hour' WHERE account_id=$1",[other]);
 await deny(handle,payload(),t,401,'SESSION_INVALID');
 await deny(handle,payload(),await issue(other),403,'PUBLISHING_RESTRICTED');
 await db.query("UPDATE erafield_private.accounts SET status='banned' WHERE account_id=$1",[other]);
 await deny(handle,payload(),await issue(other),403,'ACCOUNT_INACTIVE');
 await db.query("UPDATE erafield_private.accounts SET status='active',publishing_restricted_until=NULL WHERE account_id=$1",[other]);
});
test('revoked during trusted policy callback cannot stage or publish',async()=>{
 const t=await issue(actor),n=await flagsCount(),stats=store.stats();
 const h=make(c=>{sessions.revoke(t);return qaPolicy(c);});
 await deny(h,payload(),t,401,'SESSION_INVALID');assert.equal(await flagsCount(),n);assert.deepEqual(store.stats(),stats);
});
test('real loopback authenticated publish then guest image GET byte identical; metadata body cap unchanged',async()=>{
 const combined=createPublicContentDelivery({fallback:handle,repository:createPostgresPublicDeliveryRepository(db),store});
 const server=await startLocalFlagIntakeServer(combined);
 try{
  const path=server.baseUrl+'/v1/flags/publish',v=payload(),headers={'Content-Type':'application/json',Authorization:'Bearer '+token};
  const r=await fetch(path,{method:'POST',headers,body:JSON.stringify(v)});assert.equal(r.status,200,await r.clone().text());
  const result=await r.json(),img=await fetch(server.baseUrl+'/v1/flags/'+result.flagId+'/image');
  assert.equal(img.status,200);assert.equal(img.headers.get('x-content-sha256'),sha);assert.deepEqual(Buffer.from(await img.arrayBuffer()),png);
  assert.equal((await fetch(path,{method:'POST',headers:{...headers,Origin:'https://example.invalid'},body:JSON.stringify(v)})).status,403);
  // Send headers only: rejection precedes body ingestion. A client already
  // streaming a huge body may instead see connection closure/reset.
  const oversize=await new Promise((resolve,reject)=>{
   const req=httpRequest(path,{method:'POST',headers:{...headers,'Content-Length':String(FLAG_INTAKE_BODY_LIMIT+1)},agent:false},res=>{res.resume();res.on('end',()=>{resolve(res.statusCode);req.destroy();});});
   req.on('error',reject);req.setTimeout(3000,()=>req.destroy(Error('timeout')));req.flushHeaders();
  });
  assert.equal(oversize,413);
  assert.equal((await fetch(server.baseUrl+'/v1/reports',{method:'POST',headers,body:'x'.repeat(16385)})).status,413);
  assert.equal((await fetch(server.baseUrl+'/v1/flags')).status,200);
 }finally{await server.close();}
 await assert.rejects(fetch(server.baseUrl+'/v1/flags'));
});
test('exact receipt conflict fails closed and rolls back database metadata',async()=>{
 const v=payload(),n=await flagsCount();
 // Disposable fixture only: create valid distinct PNG via filter choice.
 // Instead exercise existing trusted repo with deliberately mismatched receipt
 // and verify transaction rollback. HTTP cannot supply these digests.
 await assert.rejects(repo.withAccount(actor,async(_account,ops)=>{
  const t=store.stageFlag(png).technical;
  const {imageBase64,...metadata}=v;
  metadata.tags.sort();
  const id=await ops.reserveFlagUpload(metadata,t,'0','f'.repeat(64),evidence);
  return ops.finalizeFlagUpload(id,'e'.repeat(64));
 }),{code:'23514',message:'ASSET_RECEIPT_CONFLICT'});
 assert.equal(await flagsCount(),n);
});
