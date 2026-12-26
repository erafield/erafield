import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,readdir,readFile,writeFile,link} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {crc32} from 'node:zlib';
import {createFilesystemObjectStore} from '../contracts/filesystemObjectStore.mjs';
import {createInspectionDatabase} from '../admin/inspectionDatabase.mjs';
import {createPostgresPublicDeliveryRepository} from '../api/postgresPublicDeliveryRepository.mjs';
import {createPublicContentDelivery} from '../api/publicContentDelivery.mjs';
import {createPostgresCloudReadRepository} from '../api/postgresCloudReadRepository.mjs';
import {createCloudReadService} from '../api/cloudReadService.mjs';
import {createPackageReadClient} from '../client/packageReadClient.mjs';
import {fixturePng,fixtureScenarioZip,publishFixtureVersion} from './publicContentFixture.mjs';
import {createMemoryPublicObjectStore} from '../contracts/memoryPublicObjectStore.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const zip=fixtureScenarioZip(),png=fixturePng();
const scenario=(b=zip,s=randomUUID(),v=randomUUID())=>({scenarioId:s,versionId:v,sha256:hash(b),bytes:b.length});
const flag={sha256:hash(png),bytes:png.length,widthPx:2,heightPx:1,mediaType:'image/png'};
const origin='https://alpha.invalid';
const pathOf=r=>'/v1/workshop/'+r.scenarioId+'/versions/'+r.versionId+'/package';
const savePath=r=>'/v1/me/cloud/revisions/'+r.revisionId+'/package';
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
async function roots(run){
 const root=await mkdtemp(join(tmpdir(),'erafield-filesystem-qa-')),p=join(root,'public'),c=join(root,'private');
 await mkdir(p);await mkdir(c);
 const stores=[];
 const open=async(kind,options={})=>{const s=await createFilesystemObjectStore({root:kind==='public'?p:c,kind,...options});stores.push(s);return s;};
 try{return await run({p,c,open});}finally{for(const s of stores)await s.close();await rm(root,{recursive:true,force:true});}
}
// Minimal STORE ZIP fixture: no production archive writer or actual save.
function archive(entries){
 const l=[],c=[];let offset=0,centralSize=0;
 for(const [name,value] of entries){
  const n=Buffer.from(name),d=Buffer.from(JSON.stringify(value)),a=Buffer.alloc(30),b=Buffer.alloc(46),crc=crc32(d);
  a.writeUInt32LE(0x04034b50);a.writeUInt16LE(20,4);a.writeUInt32LE(crc,14);a.writeUInt32LE(d.length,18);a.writeUInt32LE(d.length,22);a.writeUInt16LE(n.length,26);
  b.writeUInt32LE(0x02014b50);b.writeUInt16LE(0x0314,4);b.writeUInt16LE(20,6);b.writeUInt32LE(crc,16);b.writeUInt32LE(d.length,20);b.writeUInt32LE(d.length,24);b.writeUInt16LE(n.length,28);b.writeUInt32LE(offset,42);
  l.push(a,n,d);c.push(b,n);offset+=a.length+n.length+d.length;centralSize+=b.length+n.length;
 }
 const e=Buffer.alloc(22);e.writeUInt32LE(0x06054b50);e.writeUInt16LE(entries.length,8);e.writeUInt16LE(entries.length,10);e.writeUInt32LE(centralSize,12);e.writeUInt32LE(offset,16);return Buffer.concat([...l,...c,e]);
}
function save(ownerId,scenarioId,scenarioVersionId,campaignId=randomUUID(),baseRevisionId=null,revisionId=randomUUID(),extra={}){
 const m={schema:'erafield-cloud-save/1',version:1,campaignId,baseRevisionId,gameVersion:'qa-build',dependency:{kind:'workshop',scenarioId,scenarioVersionId}};
 const g={schema:'open-historia-game-bundle/1',exportedAt:'2026-12-12T00:00:00Z',game:{accentColor:'',createdAt:'',features:{},description:'',eyebrow:'',heroSubtitle:'',heroTitle:'',name:'Synthetic fixture',subtitle:'',updatedAt:''},data:{actions:[],advisor:[],chat:[],events:[],game:{},prompts:{},world:{...extra}},scenarioRef:{scenarioId,scenarioName:'Synthetic fixture'}};
 const b=archive([['cloud.json',m],['game.json',g]]);
 return {b,r:{ownerId,campaignId,revisionId,baseRevisionId,saveSha256:hash(b),saveBytes:b.length,saveSchemaVersion:1,gameVersion:m.gameVersion,dependencyKind:'workshop',scenarioId,scenarioVersionId,expiresAt:Date.now()+60_000}};
}
test('real filesystem scenario and flag validation, exact replay, input/read isolation and restart persistence',()=>roots(async({open,p})=>{
 const s=await open('public'),e=scenario(),input=Buffer.from(zip);
 const pending=s.stageScenario(e,input);input.fill(0);
 const x=await pending;assert.equal(x.technical.structure.jsonContent.status,'partial');assert.equal(x.receipt.admissionVerified,false);
 assert.deepEqual(await s.stageScenario(e,zip),x);
 await s.stageFlag(flag,png);
 const read=await s.readScenario(e);read.bytes.fill(0);
 assert.deepEqual((await s.readScenario(e)).bytes,zip);
 assert.deepEqual((await s.readFlag(flag)).bytes,png);
 assert.deepEqual(s.stats(),{objects:2,bytes:zip.length+png.length,closed:false,poisoned:false});
 assert.ok((await readdir(p)).every(x=>!x.startsWith('.stage-')));
 await assert.rejects(open('public'),{code:'OBJECT_STORE_ALREADY_OPEN'});
 await s.close();
 const reopened=await open('public');
 assert.deepEqual((await reopened.readScenario(e)).bytes,zip);assert.deepEqual((await reopened.readFlag(flag)).bytes,png);
 assert.equal(reopened.stats().objects,2);
 assert.equal(reopened.readRevision,undefined);
}));
test('capacity, malformed archives, changed immutable binding and corruption never overwrite',()=>roots(async({open,p})=>{
 const s=await open('public',{maxObjects:1,maxBytes:zip.length}),e=scenario();
 await assert.rejects(s.stageScenario(scenario(Buffer.from('bad')),Buffer.from('bad')));
 assert.equal(s.stats().objects,0);
 await s.stageScenario(e,zip);
 const other=fixtureScenarioZip('Different');
 await assert.rejects(s.stageScenario(scenario(other,e.scenarioId,e.versionId),other));
 await assert.rejects(s.stageScenario(scenario(),zip),{code:'OBJECT_STORE_CAPACITY'});
 const [name]=await readdir(p),file=join(p,name);
 assert.deepEqual(await readFile(file),zip);
 const corrupted=Buffer.from(zip);corrupted[0]^=1;await writeFile(file,corrupted);
 await assert.rejects(s.readScenario(e),{code:'OBJECT_INTEGRITY_FAILURE'});
 await assert.rejects(s.stageScenario(e,zip),{code:'OBJECT_INTEGRITY_FAILURE'});
 assert.deepEqual(await readFile(file),corrupted);
}));
test('unknown/staging leftovers and hard-linked files block adoption rather than silently deleting',()=>roots(async({p,open})=>{
 const stray=join(p,'.stage-fixture');await writeFile(stray,'partial');
 await assert.rejects(open('public'),{code:'OBJECT_STORE_RECONCILIATION_REQUIRED'});
 assert.equal(await readFile(stray,'utf8'),'partial');await rm(stray);
 const s=await open('public'),e=scenario();await s.stageScenario(e,zip);await s.close();
 const [name]=await readdir(p);await link(join(p,name),join(p,'scenario-'+randomUUID()+'-'+randomUUID()+'.zip'));
 await assert.rejects(open('public'),{code:'OBJECT_STORE_RECONCILIATION_REQUIRED'});
 assert.equal((await readdir(p)).length,2);
}));
test('private revision validates reservation, dependency and expiry; divergent saves persist separately across reopen',()=>roots(async({open,c})=>{
 const owner=randomUUID(),scenarioId=randomUUID(),versionId=randomUUID(),first=save(owner,scenarioId,versionId),left=save(owner,scenarioId,versionId,first.r.campaignId,first.r.revisionId),right=save(owner,scenarioId,versionId,first.r.campaignId,first.r.revisionId);
 const s=await open('private');
 assert.equal(s.readScenario,undefined);
 await assert.rejects(s.stageRevision({...first.r,expiresAt:0},first.b),{code:'RESERVATION_EXPIRED'});
 await assert.rejects(s.stageRevision({...first.r,scenarioVersionId:randomUUID()},first.b),{code:'CLOUD_RESERVATION_MISMATCH'});
 const bad=save(owner,scenarioId,versionId,randomUUID(),null,randomUUID(),{apiKey:'synthetic'});
 await assert.rejects(s.stageRevision(bad.r,bad.b),{code:'CLOUD_CREDENTIAL_FIELD'});
 const a=await s.stageRevision(first.r,first.b);assert.equal(a.technical.structure.credentialExclusionVerified,false);
 await s.stageRevision(left.r,left.b);await s.stageRevision(right.r,right.b);
 assert.equal((await readdir(c)).length,3);
 await assert.rejects(s.readRevision({...first.r,ownerId:randomUUID()}),{code:'OBJECT_UNAVAILABLE'});
 await s.close();const t=await open('private');
 for(const f of [first,left,right])assert.deepEqual((await t.readRevision(f.r)).bytes,f.b);
}));
test('public package client uses canonical exact path and validates bytes, length and digest',async()=>{
 const e=scenario(),calls=[];
 const repository={withScenario(s,v,run){assert.equal(s,e.scenarioId);assert.equal(v,e.versionId);return run(e);},withFlag(){assert.fail();}};
 await roots(async({open})=>{
  const store=await open('public');await store.stageScenario(e,zip);
  const handle=createPublicContentDelivery({fallback:()=>new Response(null,{status:404}),repository,store});
  const client=createPackageReadClient({origin,publicRequest:r=>{calls.push(r);return handle(r);},privateRequest:()=>assert.fail()});
  const r=await client.workshop({...e,packageBytes:e.bytes});assert.equal(r.phase,'verified_bytes');assert.deepEqual(r.bytes,zip);assert.equal(r.sha256,e.sha256);
  assert.equal(calls[0].url,origin+pathOf(e));assert.equal(calls[0].headers.get('authorization'),null);
  const bad=createPackageReadClient({origin,publicRequest:async()=>new Response(zip,{headers:{'Cache-Control':'no-store','Content-Type':'application/zip','Content-Length':String(zip.length),'X-Content-SHA256':'f'.repeat(64)}}),privateRequest:()=>assert.fail()});
  assert.equal((await bad.workshop({...e,packageBytes:e.bytes})).phase,'unavailable');
  assert.equal((await client.workshop({...e,packageBytes:e.bytes+1})).phase,'unavailable');
 });
});
test('public bound delivery never reads storage for unbound or withdrawn versions; real local SQL repository',()=>roots(async({open})=>{
 const {db}=await createInspectionDatabase();try{
  const owner=(await db.query("SELECT account_id FROM erafield_private.accounts WHERE username='Atlas_Creator'")).rows[0].account_id;
  const e=await publishFixtureVersion(db,createMemoryPublicObjectStore(),owner,zip),store=await open('public');await store.stageScenario(e,zip);
  let reads=0;
  const delivery=createPublicContentDelivery({fallback:()=>new Response(null,{status:404}),repository:createPostgresPublicDeliveryRepository(db,{requireDependencyBinding:true}),store:{readScenario:r=>{reads++;return store.readScenario(r);},readFlag:r=>store.readFlag(r)}});
  assert.equal((await delivery(new Request(origin+pathOf(e)))).status,404);assert.equal(reads,0);
 }finally{await db.close();}
}));
test('actual SQL private list and recovery: committed vs pending, exact owner, revocation after bytes, queued/deleted denial',()=>roots(async({open})=>{
 const {db}=await createInspectionDatabase();
 try{
  const one=async(s,p=[]) => (await db.query(s,p)).rows[0];
  const owner=(await one("SELECT account_id FROM erafield_private.accounts WHERE username='Atlas_Creator'")).account_id;
  const other=(await one("SELECT account_id FROM erafield_private.accounts WHERE username='History_Creator'")).account_id;
  const e=await publishFixtureVersion(db,createMemoryPublicObjectStore(),owner,zip),store=await open('private');
  const first=save(owner,e.scenarioId,e.versionId);
  async function reserve(f){
   const r=f.r,id=(await one('SELECT erafield_private.reserve_cloud_revision($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) AS id',[owner,r.campaignId,randomUUID(),r.baseRevisionId,r.saveSha256,r.saveBytes,1,r.gameVersion,'workshop',r.scenarioId,r.scenarioVersionId])).id;
   r.revisionId=id;await store.stageRevision(r,f.b);
  }
  async function finalize(f){const r=f.r;return (await one('SELECT erafield_private.finalize_cloud_revision($1,$2,$3,$4,$5,$6) AS outcome',[owner,r.revisionId,r.saveSha256,r.saveBytes,'b'.repeat(64),'c'.repeat(64)])).outcome;}
  await reserve(first);
  let current=true,reads=0,revocationOnRead=false;
  const tokens=new Map([['owner.fixture.token',{accountId:owner,governanceRevision:'0',emailVerified:true,profileComplete:true,mfaSatisfied:false}],['other.fixture.token',{accountId:other,governanceRevision:'0',emailVerified:true,profileComplete:true,mfaSatisfied:false}]]);
  const authority={resolve:async token=>current?tokens.get(token)??null:null,isCurrent:async(token,s)=>current&&tokens.get(token)===s};
  const handle=createCloudReadService({origin,repository:createPostgresCloudReadRepository(db),sessionAuthority:authority,store:{async readRevision(r){reads++;const v=await store.readRevision(r);if(revocationOnRead)current=false;return v;}}});
  const req=(p,token='owner.fixture.token',options={})=>handle(new Request(origin+p,{headers:{Authorization:'Bearer '+token},...options}));
  assert.equal((await req(savePath(first.r))).status,404);assert.equal(reads,0);
  assert.equal(await finalize(first),'advanced');
  const left=save(owner,e.scenarioId,e.versionId,first.r.campaignId,first.r.revisionId);await reserve(left);assert.equal(await finalize(left),'advanced');
  const right=save(owner,e.scenarioId,e.versionId,first.r.campaignId,first.r.revisionId);await reserve(right);assert.equal(await finalize(right),'conflict');
  const listing=await (await req('/v1/me/cloud/saves')).json();
  assert.equal(listing.campaigns.find(x=>x.campaignId===first.r.campaignId).headRevisionId,left.r.revisionId);
  assert.equal(listing.revisions.filter(x=>x.campaignId===first.r.campaignId).length,3);
  assert.ok(!JSON.stringify(listing).includes(owner));assert.ok(!JSON.stringify(listing).includes('objectKey'));
  assert.equal((await req(savePath(first.r),'other.fixture.token')).status,404);assert.equal(reads,0);
  const client=createPackageReadClient({origin,publicRequest:()=>assert.fail(),privateRequest:r=>handle(new Request(r,{headers:{...Object.fromEntries(r.headers),Authorization:'Bearer owner.fixture.token'}}))});
  const got=await client.cloud(listing.revisions.find(x=>x.revisionId===right.r.revisionId));assert.equal(got.phase,'verified_bytes');assert.deepEqual(got.bytes,right.b);
  revocationOnRead=true;assert.equal((await req(savePath(first.r))).status,401);revocationOnRead=false;current=true;
  const prior=reads;assert.equal((await req(savePath(first.r)+'?ownerId='+other)).status,400);
  assert.equal((await req(savePath(first.r),'owner.fixture.token',{method:'PUT'})).status,405);assert.equal(reads,prior);
  // Queue a non-head revision via the real retention/deletion ledger.
  await db.query('SELECT erafield_private.request_cloud_revision_deletion($1,$2,$3,true)',[owner,right.r.revisionId,randomUUID()]);
  assert.equal((await req(savePath(right.r))).status,404);assert.equal(reads,prior);
  const after=await (await req('/v1/me/cloud/saves')).json();assert.ok(!after.revisions.some(r=>r.revisionId===right.r.revisionId));
  assert.deepEqual((await store.readRevision(right.r)).bytes,right.b); // storage != access authority
  await db.query('SELECT erafield_private.request_cloud_campaign_deletion($1,$2,$3,$4,3,3,true)',[owner,first.r.campaignId,randomUUID(),left.r.revisionId]);
  assert.equal((await req(savePath(left.r))).status,404);assert.equal(reads,prior);
  const deleted=await (await req('/v1/me/cloud/saves')).json();assert.ok(!deleted.campaigns.some(c=>c.campaignId===first.r.campaignId));
  assert.deepEqual((await store.readRevision(left.r)).bytes,left.b);
 }finally{await db.close();}
}));
test('package receive invalidation fences a delayed response and rejects overlapping operations',async()=>{
 const e=scenario(),p=deferred(),started=deferred();
 const c=createPackageReadClient({origin,publicRequest:r=>{started.resolve(r);return p.promise;},privateRequest:()=>assert.fail()});
 const args={...e,packageBytes:e.bytes},pending=c.workshop(args),req=await started.promise;
 assert.equal((await c.workshop(args)).phase,'busy');c.invalidate();assert.equal(req.signal.aborted,true);
 p.resolve(new Response(zip,{headers:{'Cache-Control':'no-store','Content-Type':'application/zip','Content-Length':String(zip.length),'X-Content-SHA256':e.sha256}}));
 assert.equal((await pending).phase,'selection_changed');
 c.dispose();assert.equal((await c.workshop(args)).phase,'unavailable');
});
