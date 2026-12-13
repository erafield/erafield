import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {createInspectionDatabase} from '../admin/inspectionDatabase.mjs';
import {createSyntheticSessions} from '../api/syntheticSessions.mjs';
import {createPostgresCommunityWriteRepository} from '../api/postgresCommunityWriteRepository.mjs';
import {createPostgresFlagPackReadRepository} from '../api/postgresFlagPackRepository.mjs';
import {createFlagPackService} from '../api/flagPackService.mjs';
import {createMemoryPublicObjectStore} from '../contracts/memoryPublicObjectStore.mjs';
import {createPublicContentDelivery} from '../api/publicContentDelivery.mjs';
import {createPostgresPublicDeliveryRepository} from '../api/postgresPublicDeliveryRepository.mjs';
import {startLocalFlagIntakeServer} from '../api/localCommunityReadServer.mjs';
import {fixturePng,publishFixtureFlag} from './publicContentFixture.mjs';
const png=fixturePng(),evidence=createHash('sha256').update('QA ONLY pack rights assertion').digest('hex');
let db,owner,other,mod,reader,s,v,a,b,missing,store,sessions,writeRepository,readRepository,token,handle,pack,first,second;
const one=async(s,p=[])=>(await db.query(s,p)).rows[0];
async function issue(id,claims={}){
 const row=await one('SELECT governance_revision::text AS rev FROM erafield_private.accounts WHERE account_id=$1',[id]);
 return sessions.issue({accountId:id,governanceRevision:row.rev,...claims});
}
const policy=c=>({decision:'allow',binding:c.binding,policyEvidenceSha256:evidence});
const make=(p=policy,st=store,wr=writeRepository)=>createFlagPackService({fallback:async()=>Response.json({error:{code:'NOT_FOUND'}},{status:404}),readRepository,writeRepository:wr,sessions,store:st,...(p===null?{}:{policy:p})});
const payload=()=>({packId:randomUUID(),requestId:randomUUID(),scenarioId:s,scenarioVersionId:v,expectedPackVersionId:null,title:'QA actual byte pack',flagIds:[b.flagId,a.flagId]});
const scope=()=>'?scenarioId='+s+'&scenarioVersionId='+v;
const manifest=(p=pack,pv=first)=>'/v1/flag-packs/'+p+'/versions/'+pv+'/manifest'+scope();
const req=(h,path,method='GET',t=null,data=undefined,headers={})=>h(new Request('http://127.0.0.1:4190'+path,{method,headers:{...(t?{Authorization:'Bearer '+t}:{}),...(data!==undefined?{'Content-Type':'application/json'}:{}),...headers},...(data!==undefined?{body:typeof data==='string'?data:JSON.stringify(data)}:{})}));
const post=(h,action,p,t=token)=>req(h,'/v1/flag-packs/'+action,'POST',t,p);
async function expect(r,status,code){const x=await r,b=await x.json();assert.equal(x.status,status,JSON.stringify(b));if(code)assert.equal(b.error.code,code);return b;}
const count=async()=>(await one('SELECT count(*)::int AS n FROM erafield_private.flag_pack_versions')).n;
before(async()=>{
 ({db}=await createInspectionDatabase());store=createMemoryPublicObjectStore();sessions=createSyntheticSessions();
 const id=async n=>(await one('SELECT account_id FROM erafield_private.accounts WHERE username=$1',[n])).account_id;
 owner=await id('Atlas_Creator');other=await id('History_Creator');mod=await id('Demo_Moderator');reader=await id('Demo_Reader');
 const row=await one("SELECT scenario_id,version_id FROM erafield_private.workshop_publications WHERE title LIKE '1912%'");s=row.scenario_id;v=row.version_id;
 a=await publishFixtureFlag(db,store,owner,png,'QA first member');
 b=await publishFixtureFlag(db,store,other,png,'QA third party member');
 missing=(await one("SELECT flag_id FROM erafield_private.flag_catalogue WHERE title='Demonstration republican flag'")).flag_id;
 writeRepository=createPostgresCommunityWriteRepository(db);readRepository=createPostgresFlagPackReadRepository(db);
 token=await issue(owner);handle=make();
});
after(async()=>{sessions?.clear();if(db)await db.close();});
test('default deny, exact trusted policy binding, no client approval or forged actor',async()=>{
 const p=payload(),n=await count();
 for(const h of [make(null),make(c=>({...policy(c),binding:'f'.repeat(64)})),make(c=>({...policy(c),decision:'deny'}))])await expect(post(h,'publish',p),403,'PACK_POLICY_NOT_ADMITTED');
 await expect(post(handle,'publish',{...p,actorId:other}),400,'INVALID_BODY');
 await expect(post(handle,'publish',{...p,policySha256:evidence}),400,'INVALID_BODY');
 assert.equal(await count(),n);
});
test('session, verified account, staff MFA and scenario ownership enforced',async()=>{
 const p=payload();
 await expect(post(handle,'publish',p,null),401,'SESSION_INVALID');
 await expect(post(handle,'publish',p,await issue(owner,{emailVerified:false})),403,'EMAIL_VERIFICATION_REQUIRED');
 await expect(post(handle,'publish',p,await issue(mod)),403,'STAFF_MFA_REQUIRED');
 await expect(post(handle,'publish',p,await issue(other)),403,'FLAG_PACK_SCENARIO_NOT_OWNED');
 const t=await issue(owner);sessions.revoke(t);await expect(post(handle,'publish',p,t),401,'SESSION_INVALID');
});
test('strict request bounds and actual member storage, receipt mismatch fail closed',async()=>{
 const n=await count(),p=payload();
 for(const change of [{flagIds:[]},{flagIds:[a.flagId,a.flagId]},{flagIds:Array.from({length:129},()=>randomUUID())},{expectedPackVersionId:'bad'},{title:'\n'}])await expect(post(handle,'publish',{...p,...change}),400,'INVALID_BODY');
 await expect(post(handle,'publish',JSON.stringify(p).replace('"title":','"title":"duplicate","title":')),400,'INVALID_BODY');
 await expect(post(handle,'publish',{...p,flagIds:[randomUUID()]}),404,'FLAG_PACK_MEMBER_NOT_PUBLIC');
 await expect(post(handle,'publish',{...p,flagIds:[missing]}),503,'COMMUNITY_UNAVAILABLE');
 await expect(post(make(policy,{readFlag:r=>{const x=store.readFlag(r);return {...x,bytes:Buffer.alloc(x.bytes.length)};}}),'publish',p),503,'COMMUNITY_UNAVAILABLE');
 await expect(post(make(policy,{readFlag:r=>{const x=store.readFlag(r);return {...x,receipt:{...x.receipt,simulation:false}};}}),'publish',p),503,'COMMUNITY_UNAVAILABLE');
 assert.equal(await count(),n);
});
test('exact ordered pack publication and replay, dedup physical reads, guest manifest and attribution',async()=>{
 const p=payload();pack=p.packId;let reads=0;
 const h=make(c=>{assert.deepEqual(c.members.map(m=>m.flagId),p.flagIds);assert.ok(c.members.every(m=>m.policySha256&&m.licenseReference));return policy(c);},{readFlag:r=>{reads++;return store.readFlag(r);}});
 const r=await expect(post(h,'publish',p),200);first=r.packVersionId;assert.equal(reads,1);
 assert.deepEqual(await expect(post(handle,'publish',p),200),r);
 await expect(post(handle,'publish',{...p,title:'Changed'}),409,'IDEMPOTENCY_CONFLICT');
 const list=await expect(req(handle,'/v1/flag-packs'+scope()),200);assert.equal(list.items[0].packVersionId,first);
 const m=await expect(req(handle,manifest()),200);assert.deepEqual(m.members.map(x=>x.flagId),p.flagIds);
 assert.deepEqual(m.members.map(x=>x.memberOrdinal),[1,2]);assert.equal(m.members[0].assetSha256,m.members[1].assetSha256);
 assert.ok(m.members.every(x=>x.attribution&&x.licenseReference&&!Object.hasOwn(x,'storageSha256')&&!Object.hasOwn(x,'policySha256')&&!Object.hasOwn(x,'objectKey')));
 assert.equal((await one("SELECT count(*)::int AS n FROM erafield_private.community_audit_projection WHERE target_id=$1 AND event_kind='flag-pack-publication'",[pack])).n,1);
});
test('guest manifest requires every stored member; malformed scope and old version denied',async()=>{
 await expect(req(make(policy,createMemoryPublicObjectStore()),manifest()),503,'CONTENT_UNAVAILABLE');
 await expect(req(handle,manifest(pack,randomUUID())),404,'NOT_PUBLIC');
 await expect(req(handle,manifest()+'&limit=1'),400,'INVALID_QUERY');
 await expect(req(handle,'/v1/flag-packs'+scope()+'&scenarioId='+s),400,'INVALID_QUERY');
 await expect(req(handle,'/v1/flag-packs'+scope()+'&limit=51'),400,'INVALID_QUERY');
 await expect(req(handle,manifest(),'GET',null,undefined,{Range:'bytes=0-1'}),400,'INVALID_REQUEST');
});
test('exact CAS update and stale manifest denial',async()=>{
 const p={...payload(),packId:pack,expectedPackVersionId:randomUUID()};
 await expect(post(handle,'publish',p),409,'FLAG_PACK_VERSION_CONFLICT');
 const r=await expect(post(handle,'publish',{...p,expectedPackVersionId:first,flagIds:[a.flagId]}),200);second=r.packVersionId;
 await expect(req(handle,manifest()),404,'NOT_PUBLIC');
 assert.deepEqual((await expect(req(handle,manifest(pack,second)),200)).members.map(x=>x.flagId),[a.flagId]);
});
test('real loopback report, moderation hold, exact report replay and withdrawal',async()=>{
 const server=await startLocalFlagIntakeServer(createPublicContentDelivery({fallback:handle,repository:createPostgresPublicDeliveryRepository(db),store}));
 try{
  const path=server.baseUrl+'/v1/flag-packs/report',t=await issue(reader),headers={Authorization:'Bearer '+t,'Content-Type':'application/json'};
  const p={packId:pack,packVersionId:second,requestId:randomUUID(),category:'metadata',explanation:'QA report'};
  const post=()=>fetch(path,{method:'POST',headers,body:JSON.stringify(p)});
  const r=await expect(post(),200);
  const image=await fetch(server.baseUrl+'/v1/flags/'+a.flagId+'/image');assert.equal(image.status,200);assert.deepEqual(Buffer.from(await image.arrayBuffer()),png);
  await db.query("SELECT erafield_private.decide_content_report($1,$2,$3,'unlist','QA hold')",[mod,randomUUID(),r.reportId]);
  assert.deepEqual(await expect(post(),200),r);
  await expect(fetch(server.baseUrl+manifest(pack,second)),404,'NOT_PUBLIC');
  const list=await expect(fetch(server.baseUrl+'/v1/flag-packs'+scope()),200);assert.deepEqual(list.items,[]);
  await expect(fetch(path,{method:'POST',headers:{...headers,Origin:'https://example.invalid'},body:JSON.stringify(p)}),403);
  const withdraw={packId:pack,expectedPackVersionId:second,requestId:randomUUID()};
  await expect(fetch(server.baseUrl+'/v1/flag-packs/withdraw',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(withdraw)}),200);
  assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.flag_pack_withdrawals WHERE pack_id=$1',[pack])).n,1);
 }finally{await server.close();}
 await assert.rejects(fetch(server.baseUrl+'/v1/flag-packs'+scope()));
});
test('restricted owner can withdraw but not publish; revocation during policy denies write',async()=>{
 const p=payload(),r=await expect(post(handle,'publish',p),200),n=await count(),t=await issue(owner);
 const h=make(c=>{sessions.revoke(t);return policy(c);});
 await expect(post(h,'publish',payload(),t),401,'SESSION_INVALID');assert.equal(await count(),n);
 await db.query("UPDATE erafield_private.accounts SET publishing_restricted_until=clock_timestamp()+interval '1 hour' WHERE account_id=$1",[owner]);
 await expect(post(handle,'publish',payload()),401,'SESSION_INVALID');
 token=await issue(owner);await expect(post(handle,'publish',payload()),403,'PUBLISHING_RESTRICTED');
 await expect(post(handle,'withdraw',{packId:p.packId,expectedPackVersionId:r.packVersionId,requestId:randomUUID()}),200);
});

test('member moderation removes entire manifest; separate visible alias and scenario remain public',async()=>{
 await db.query("UPDATE erafield_private.accounts SET publishing_restricted_until=NULL WHERE account_id=$1",[owner]);
 token=await issue(owner);
 const p=payload(),r=await expect(post(handle,'publish',p),200),path=manifest(p.packId,r.packVersionId);
 await expect(req(handle,path),200);
 const report=(await one("SELECT erafield_private.submit_content_report($1,$2,NULL,NULL,$3,'metadata','QA member hold') AS id",[reader,randomUUID(),b.flagId])).id;
 await db.query("SELECT erafield_private.decide_content_report($1,$2,$3,'unlist','QA member hold')",[mod,randomUUID(),report]);
 await expect(req(handle,path),404,'NOT_PUBLIC');
 assert.ok(await one('SELECT flag_id FROM erafield_private.flag_catalogue WHERE flag_id=$1',[a.flagId]));
 assert.ok(await one('SELECT scenario_id FROM erafield_private.workshop_publications WHERE scenario_id=$1',[s]));
 assert.ok(!(await expect(req(handle,'/v1/flag-packs'+scope()),200)).items.some(x=>x.packId===p.packId));
 await expect(post(handle,'publish',p),404,'FLAG_PACK_MEMBER_NOT_PUBLIC');
});
