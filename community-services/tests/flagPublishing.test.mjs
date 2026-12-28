import {createCommunityReadService} from '../api/communityReadService.mjs';
import {createPostgresCommunityReadRepository} from '../api/postgresCommunityReadRepository.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createInspectionDatabase} from '../admin/inspectionDatabase.mjs';
import {createFilesystemObjectStore} from '../contracts/filesystemObjectStore.mjs';
import {createFlagPublishing} from '../api/flagIntakeService.mjs';
import {contentWriteRoute} from '../api/contentWriteRoutes.mjs';
import {fixturePng} from './publicContentFixture.mjs';

for(const memory of [false,true])test(memory?'flag collections and owner changes through disposable PostgreSQL with an in-memory object store':'flag publication through durable storage and disposable PostgreSQL',async t=>{
 const path='/v1/flags/publish';
 assert.equal(contentWriteRoute(path),null);
 assert.equal(contentWriteRoute(path,true).method,'POST');
 assert.equal(contentWriteRoute(path+'/other',true),null);
 const {db}=await createInspectionDatabase();
 t.after(()=>db.close());
 const root=await mkdtemp(join(tmpdir(),'erafield-flags-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const objects=new Map();
 const store=memory?{
  stageFlag(technical,bytes){
   const receipt={sha256:technical.sha256,bytes:technical.bytes,storageVerified:true};
   objects.set(technical.sha256,{technical,bytes,receipt});
   return {technical,receipt};
  },
  readFlag:t=>objects.get(t.sha256),close:()=>objects.clear(),
 }:await createFilesystemObjectStore({root,kind:'public',ordinaryWorkshop:true});
 const sql=await readFile(new URL('../deploy/flagPublishing.sql',import.meta.url),'utf8');
 await db.exec(sql.slice(sql.indexOf('INSERT INTO'),sql.indexOf('REVOKE ALL')));
 // A reinstated flag must reappear. Preserve the baseline moderation predicate.
 const visibility=async()=>{
  const {rows}=await db.query("SELECT pg_get_viewdef('erafield_private.flag_catalogue'::regclass) AS sql");
  return rows[0].sql.slice(rows[0].sql.indexOf('FROM erafield_private.flag_unlistings')).replace(/\s+/g,' ');
 };
 const originalVisibility=await visibility();
 assert.match(originalVisibility,/content_reinstatements/);
 const upgrade=await readFile(new URL('../deploy/flagDiscovery.sql',import.meta.url),'utf8');
 await db.exec(upgrade.slice(upgrade.indexOf('CREATE TABLE'),upgrade.indexOf('REVOKE ALL ON FUNCTION')).replace(/REVOKE ALL ON erafield_private.flag_contexts[^;]+;/,''));
 assert.equal(await visibility(),originalVisibility);
 const upgradePacks=await readFile(new URL('../deploy/flagCollections.sql',import.meta.url),'utf8');
 await db.exec(upgradePacks.slice(upgradePacks.indexOf('CREATE TABLE'),upgradePacks.indexOf('REVOKE ALL ON FUNCTION')).replace(/REVOKE ALL ON erafield_private.flag_withdrawals[^;]+;/,''));
 const one=async(q,p=[])=>(await db.query(q,p)).rows[0];
 const a=await one("SELECT account_id, governance_revision::text AS rev FROM erafield_private.accounts WHERE username='Demo_Player'");
 const s={accountId:a.account_id,governanceRevision:a.rev,emailVerified:true,profileComplete:true,mfaSatisfied:false};
 const account={...s,role:'player',status:'active',publishingRestricted:false,discordMembershipCurrent:false};
 let current=true;
 const sessionAuthority={resolve:async()=>s,currentWriteContext:async()=>s,isCurrent:async()=>current};
 const reader={withSession:async(_,run)=>run(account)};
 const writer={withSession:async(ctx,run)=>run({flagSubmission:async(op,input)=>
  (await one('SELECT erafield_private.flag_submission($1,$2,$3,$4) AS id',[ctx.accountId,ctx.governanceRevision,op,JSON.stringify(input)])).id})};
 const handler=createFlagPublishing({sessionAuthority,reader,writer,store});
 const body={context:{countries:[{key:'iso-it',name:'Italy'}],aliases:[],ideologies:[],usage:'national',description:'First fixture'},requestId:randomUUID(),subjectId:'c6bf56b4-30f0-477c-9b29-267db73f2304',title:'Private fixture',
  classification:'fictional',flagType:'national',governmentKey:null,validFromYear:null,validToYear:null,
  tags:['qa','fiction','fixture'],attribution:'QA',sourceReference:'Original work',licenseReference:'CC BY 4.0',
  imageBase64:fixturePng().toString('base64'),rightsAcknowledged:true};
 const send=(extra={},token='Bearer stub.stub.stub')=>handler(new Request('https://localhost'+path,{method:'POST',
  headers:{authorization:token,'content-type':'application/json'},body:JSON.stringify({...body,...extra})}));
 assert.equal((await send({},'')).status,401);
 assert.equal((await send({rightsAcknowledged:false})).status,400);
 assert.equal((await send({licenseReference:'unknown'})).status,403);
 assert.equal((await send({imageBase64:'YQ=='})).status,400);
 assert.equal((await send({tags:['qa']})).status,400);
 for(const context of [undefined,{...body.context,description:'   '},{...body.context,countries:[]}]){
  assert.equal((await send({context})).status,400);
 }
 assert.equal((await send({ownerId:randomUUID()})).status,400);
 assert.equal((await send({subjectId:randomUUID()})).status,400);
 account.publishingRestricted=true;
 assert.equal((await send()).status,403);
 account.publishingRestricted=false;
 current=false;
 assert.equal((await send()).status,401);
 current=true;
 const first=await (await send()).json();
 assert.ok(first.flagId,JSON.stringify(first));
 assert.deepEqual(await (await send()).json(),first);
 assert.equal((await send({title:'Different'})).status,409);
 const second=await (await send({requestId:randomUUID()})).json();
 assert.ok(second.flagId&&first.flagId!==second.flagId);
 assert.equal(first.assetSha256,second.assetSha256);
 assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.community_flags WHERE asset_sha256=$1',[first.assetSha256])).n,2);
 const context={countries:[{key:'iso-lv',name:'Latvia'}],aliases:['Latvija'],ideologies:['liberalism'],usage:'national',description:'Original fixture'};
 const next={requestId:randomUUID(),context,validFromYear:1918,validToYear:1940,governmentKey:'republic'};
 assert.equal((await send({...next,context:{...context,identity:123}})).status,400);
 const added=await (await send(next)).json();
 assert.ok(added.flagId,JSON.stringify(added));
 assert.equal((await send({...next,context:{...context,description:'Other'}})).status,409);
 const read=createCommunityReadService(createPostgresCommunityReadRepository(db));
 const browse=async q=>{
  const r=await read(new Request('https://localhost/v1/flags?limit=12&v=2&page=0&'+q));
  const result=await r.json();assert.equal(r.status,200,JSON.stringify(result));
  const {parsePublicCatalogueTarget,projectPublicCatalogue}=await import('../../server/erafieldPublicCatalogueContract.js');
  const target=parsePublicCatalogueTarget('/v1/flags?limit=12&v=2&page=0&'+q);
  assert.deepEqual(projectPublicCatalogue(result,target),result);
  return result.items;
 };
 const filter='country=iso-lv&q=Latvija&ideology=liberalism&type=national&government=republic&tag=fixture&year=1921';
 const rows=await browse(filter);
 assert.equal(rows.length,1);assert.deepEqual(rows[0].context,context);
 assert.equal((await browse(filter.replace('1921','1950'))).length,0);
 const activity=(action,rating=null)=>handler(new Request('https://localhost/v1/flags/activity',{method:'POST',
  headers:{authorization:'Bearer stub.stub.stub','content-type':'application/json'},
  body:JSON.stringify({action,rating,flagId:added.flagId})}));
 assert.equal((await activity('rate',4)).status,400);
 const other=await one("SELECT account_id, governance_revision::text AS rev FROM erafield_private.accounts WHERE username='Demo_Reader'");
 Object.assign(s,{accountId:other.account_id,governanceRevision:other.rev});Object.assign(account,s);
 for(const cmd of [['save'],['save'],['rate',3],['rate',5]])assert.equal((await activity(...cmd)).status,200);
 const best=(await browse('sort=rating'))[0];
 assert.equal(best.flagId,added.flagId);
 assert.deepEqual([best.downloads,best.votes,best.score],[1,1,5]);
 const manage=data=>handler(new Request('https://localhost'+path,{method:'POST',
  headers:{authorization:'Bearer stub.stub.stub','content-type':'application/json'},body:JSON.stringify(data)}));
 const pack={action:'publish-pack',title:'European flags',packId:randomUUID(),flagIds:[added.flagId,first.flagId]};
 const remove={action:'withdraw',flagId:added.flagId};
 const revision={requestId:randomUUID(),replaces:added.flagId,context,title:'New title'};
 assert.equal((await manage(remove)).status,403);
 assert.equal((await manage(pack)).status,403);
 assert.equal((await send(revision)).status,403);
 Object.assign(s,{accountId:a.account_id,governanceRevision:a.rev});Object.assign(account,s);
 assert.equal((await manage({...pack,flagIds:[first.flagId,first.flagId]})).status,400);
 assert.equal((await manage({...pack,ownerId:other.account_id})).status,400);
 assert.equal((await manage(pack)).status,200);
 assert.equal((await manage(pack)).status,200);
 assert.equal((await manage({...pack,title:'Conflict'})).status,409);
 assert.equal((await browse('packs=1'))[0].size,2);
 assert.equal((await browse('creator=Demo_Player')).length,3);
 assert.deepEqual((await browse('pack='+pack.packId)).map(r=>r.flagId),pack.flagIds);
 assert.equal((await send({...next,replaces:first.flagId})).status,409);
 const revised=await (await send(revision)).json();
 assert.equal((await send({...revision,replaces:first.flagId})).status,409);
 assert.ok(revised.flagId,JSON.stringify(revised));
 assert.deepEqual(await (await send(revision)).json(),revised);
 assert.equal((await send({...revision,requestId:randomUUID()})).status,403);
 const live=await browse('pack='+pack.packId);
 assert.deepEqual(live.map(r=>r.flagId),[revised.flagId,first.flagId]);
 assert.equal(live[0].title,'New title');
 assert.equal((await browse('creator=Demo_Player')).some(r=>r.flagId===added.flagId),false);
 assert.equal((await manage({...remove,flagId:first.flagId})).status,200);
 assert.equal((await browse('packs=1'))[0].size,1);
 const drop={action:'withdraw-pack',packId:pack.packId};
 Object.assign(s,{accountId:other.account_id,governanceRevision:other.rev});Object.assign(account,s);
 assert.equal((await manage(drop)).status,403);
 Object.assign(s,{accountId:a.account_id,governanceRevision:a.rev});Object.assign(account,s);
 assert.equal((await manage(drop)).status,200);
 assert.deepEqual(await browse('packs=1'),[]);
 assert.deepEqual(await browse('pack='+pack.packId),[]);
 assert.equal((await browse('creator=Demo_Player')).length,2);
 const single={...pack,packId:randomUUID(),flagIds:[revised.flagId]};
 assert.equal((await manage(single)).status,200);
 assert.equal((await browse('packs=1'))[0].cover.flagId,revised.flagId);
 assert.equal((await manage({...remove,flagId:revised.flagId})).status,200);
 assert.deepEqual(await browse('packs=1'),[]);
 assert.equal((await manage(single)).status,403);
 await store.close();
});
