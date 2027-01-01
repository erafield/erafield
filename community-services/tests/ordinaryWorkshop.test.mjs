import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir} from 'node:fs/promises';
import {randomUUID,createHash} from 'node:crypto';



const issuer='https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1',owner='erafield_migration_owner',role='erafield_content_writer';
const hash=v=>createHash('sha256').update(v).digest('hex'),h='a'.repeat(64),asset='b'.repeat(64);
let predecessor,db,actor,other,subject=randomUUID(),session=randomUUID(),otherSubject=randomUUID(),otherSession=randomUUID(),meta,first,plan,cloud,rootRevision;
const q=(sql,p=[])=>db.query(sql,p),one=async(sql,p=[])=>(await q(sql,p)).rows[0];
const as=async(r,fn)=>{await db.exec('SET ROLE '+r);try{return await fn();}finally{await db.exec('RESET ROLE');}};
const ctx=(id=actor,sub=subject,sid=session)=>[issuer,sub,sid,id,'0',false,Math.floor(Date.now()/1000)+300];
const call=(name,args=[],context=ctx())=>as(role,async()=>(await one('SELECT erafield_content_bridge.'+name+'('+Array.from({length:context.length+args.length},(_,i)=>'$'+(i+1)).join(',')+') AS result',[...context,...args])).result);
const deny=(fn,message)=>assert.rejects(fn,{code:'23514',message});
const count=async t=>(await one('SELECT count(*)::int AS n FROM erafield_private.'+t)).n;
const sqlFile=f=>readFile(new URL('../database/access/'+f,import.meta.url),'utf8');
const finalizer="erafield_private.content_finalize_ordinary_workshop(uuid,uuid,text,integer,text,text)";
const explicitGrant=`EXISTS (SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid='${finalizer}'::regprocedure AND a.grantee='postgres'::regrole AND a.privilege_type='EXECUTE')`;
async function repairFinalizerAcl(){
 // PGlite postgres is superuser; a functional call alone cannot catch the
 // missing explicit EXECUTE privilege in managed, nonsuperuser Postgres.
 assert.equal((await one('SELECT '+explicitGrant+' AS granted')).granted,false);
 const repair=await sqlFile('ordinary_workshop_finalizer_acl_candidate.sql');
 const pre="has_function_privilege('postgres',f,'EXECUTE')";
 assert.equal(repair.split(pre).length,3); // preflight and postflight
 const fixtureSql=repair.split(pre).join(explicitGrant);
 await db.exec(fixtureSql);
 assert.equal((await one('SELECT '+explicitGrant+' AS granted')).granted,true);
 for(const r of ['anon','authenticated','service_role','erafield_content_login','erafield_content_writer'])assert.equal((await one("SELECT has_function_privilege($1::name,$2::text,'EXECUTE') AS granted",[r,finalizer])).granted,false);
 console.log('Explicit private finalizer grant verified; untrusted roles denied.');
}


before(async()=>{
 db=new PGlite();
 await db.exec("CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS; CREATE ROLE erafield_migration_owner NOLOGIN NOINHERIT NOBYPASSRLS; GRANT erafield_migration_owner TO postgres WITH INHERIT FALSE,SET TRUE; GRANT CREATE ON DATABASE postgres TO erafield_migration_owner; SET ROLE erafield_migration_owner; ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;");
 for(const f of (await readdir(new URL('../database/',import.meta.url))).filter(n=>/^\d{3}_.*\.sql$/.test(n)).sort())await db.exec(await readFile(new URL('../database/'+f,import.meta.url),'utf8'));
 actor=(await one("INSERT INTO erafield_private.accounts(username) VALUES('Content_QA') RETURNING account_id")).account_id;
 other=(await one("INSERT INTO erafield_private.accounts(username) VALUES('Other_Content_QA') RETURNING account_id")).account_id;
 for(const [sub,id] of [[subject,actor],[otherSubject,other]])await q('INSERT INTO erafield_private.identity_bindings(issuer,provider_subject,account_id) VALUES($1,$2,$3)',[issuer,sub,id]);
 await db.exec('RESET ROLE; REVOKE CREATE ON DATABASE postgres FROM erafield_migration_owner;');
 const fixture=await readFile(new URL('./sessionReaderAccess.test.mjs',import.meta.url),'utf8');
 const shape=fixture.match(/await db\.exec\(("(?:[^"\\]|\\.)*CREATE SCHEMA auth;(?:[^"\\]|\\.)*")\);/);
 assert.ok(shape);await db.exec(JSON.parse(shape[1]));
 for(const [sub,sid] of [[subject,session],[otherSubject,otherSession]]){
  await q("INSERT INTO auth.users(id,aud,role,email_confirmed_at,is_anonymous,is_sso_user) VALUES($1,'authenticated','authenticated',statement_timestamp()-interval '1 minute',false,false)",[sub]);
  await q("INSERT INTO auth.sessions(id,user_id,aal,created_at,refresh_token_counter) VALUES($1,$2,'aal1',statement_timestamp()-interval '1 minute',0)",[sid,sub]);
  await q("INSERT INTO auth.mfa_amr_claims(session_id,authentication_method) VALUES($1,'password')",[sid]);
 }
 for(const f of ['catalogue_reader_candidate.sql','session_reader_candidate.sql','runtime_reader_roles_candidate.sql','social_writer_candidate.sql'])await db.exec(await sqlFile(f));
 const sql=await sqlFile('content_writer_candidate.sql');
 // Rehearse ambient privilege drift and ensure entire candidate rolls back.
 await db.exec("CREATE FUNCTION public.qa_extra() RETURNS integer LANGUAGE sql AS 'SELECT 1';");
 await assert.rejects(db.exec(sql),/Unexpected ambient content writer access/);await db.exec('ROLLBACK;');
 assert.equal((await one("SELECT count(*)::int AS n FROM pg_roles WHERE rolname IN('erafield_content_writer','erafield_content_login')")).n,0);
 await db.exec('DROP FUNCTION public.qa_extra();');
 await db.exec(sql);
 await db.exec(await sqlFile('social_writer_versioned_upgrade_candidate.sql'));await db.exec(await sqlFile('workshop_lifecycle_candidate.sql'));await db.exec(await sqlFile('saved_scenarios_candidate.sql'));await db.exec(await sqlFile('production_delivery_candidate.sql'));predecessor=await db.dumpDataDir();await db.exec(await sqlFile('ordinary_workshop_candidate.sql'));await repairFinalizerAcl();await db.exec(await sqlFile('ordinary_workshop_presentation_candidate.sql'));await db.exec(await sqlFile('ordinary_workshop_publication_artwork_candidate.sql'));
 await db.exec(await sqlFile('ordinary_workshop_discovery_candidate.sql'));
 await db.exec(await sqlFile('ordinary_workshop_download_candidate.sql'));
 await db.exec(await sqlFile('ordinary_workshop_transfer_totals_candidate.sql'));
 for(const sig of ['finalize_ordinary_with_cover(uuid,uuid,text,integer,text,text,jsonb)','workshop_own_listing(uuid,uuid,uuid)','workshop_edit_listing(uuid,jsonb,jsonb,text)']){
  const name='erafield_private.'+sig;
  assert.equal((await one("SELECT EXISTS (SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid=$1::regprocedure AND a.grantee='postgres'::regrole AND a.privilege_type='EXECUTE') AS granted",[name])).granted,true);
  for(const role of ['anon','authenticated','service_role','erafield_content_login','erafield_social_login'])assert.equal((await one("SELECT has_function_privilege($1::name,$2::text,'EXECUTE') AS granted",[role,name])).granted,false);
 }
 for(const login of ['erafield_catalogue_login','erafield_session_login','erafield_content_login','erafield_delivery_login','erafield_social_login'])await db.exec('ALTER ROLE '+login+' LOGIN');
});
after(async()=>{if(db)await db.close();});


import {createFilesystemObjectStore} from '../contracts/filesystemObjectStore.mjs';
import {createPostgresContentWriterRepository} from '../api/postgresContentWriterRepository.mjs';
import {createContentWriterCoordinator} from '../api/contentWriterService.mjs';
import {createContentWriterRequestHandler} from '../api/contentWriterRequestHandler.mjs';
import {createProductionBridge} from '../api/productionBridge.mjs';
import {createProductionDeliveryRepository} from '../api/productionRepositories.mjs';
import {createPublicContentDelivery} from '../api/publicContentDelivery.mjs';
import {createAlphaReadSurfaces} from '../api/alphaReadSurfaces.mjs';
import {createAlphaContentReadHandler} from '../api/contentReadRoutes.mjs';
import {workshopDownloadAction} from '../../electron/erafieldOrdinaryWorkshopLane.mjs';
import {createWorkshopLifecycleClient} from '../client/workshopLifecycleClient.mjs';
import {createProductionWorkshopLifecycleService,createDownloadVerifier} from '../api/productionWorkshopLifecycleService.mjs';
import {createAlphaNodeReadIngress} from '../api/alphaNodeReadIngress.mjs';
import {inspectOrdinaryWorkshopZip,inspectZipEnvelope} from '../validation/zipEnvelope.mjs';
import {inspectOrdinaryWorkshopFile} from '../validation/ordinaryWorkshopFile.mjs';
import {parseProductionDeployment} from '../deploy/productionDeploymentConfig.mjs';
import {crc32} from 'node:zlib';
import {mkdtemp,mkdir,rm} from 'node:fs/promises';import {join} from 'node:path';import {tmpdir} from 'node:os';import {Readable} from 'node:stream';import {EventEmitter} from 'node:events';
const origin='https://api.erafield.net';
function zip(items){
 const local=[],central=[];let offset=0,centralSize=0;
 for(const [name,text] of items){const n=Buffer.from(name),d=Buffer.from(text),l=Buffer.alloc(30),c=Buffer.alloc(46),crc=crc32(d);
 l.writeUInt32LE(0x04034b50);l.writeUInt16LE(20,4);l.writeUInt32LE(crc,14);l.writeUInt32LE(d.length,18);l.writeUInt32LE(d.length,22);l.writeUInt16LE(n.length,26);
 c.writeUInt32LE(0x02014b50);c.writeUInt16LE(0x0314,4);c.writeUInt16LE(20,6);c.writeUInt32LE(crc,16);c.writeUInt32LE(d.length,20);c.writeUInt32LE(d.length,24);c.writeUInt16LE(n.length,28);c.writeUInt32LE(offset,42);
 local.push(l,n,d);central.push(c,n);offset+=l.length+n.length+d.length;centralSize+=c.length+n.length;}
 const end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(items.length,8);end.writeUInt16LE(items.length,10);end.writeUInt32LE(centralSize,12);end.writeUInt32LE(offset,16);return Buffer.concat([...local,...central,end]);
}
const polygon=(x,y)=>[[x,y],[x+4,y],[x+4,y+4],[x,y+4],[x,y]];
const geo=n=>({type:'FeatureCollection',features:Array.from({length:n},(_,i)=>({type:'Feature',properties:{id:'moon-'+i,gid0:'Luna',owner:'Luna'},geometry:i===0?{type:'MultiPolygon',coordinates:[[polygon(0,0)],[polygon(10,10)]]}:{type:'Polygon',coordinates:[polygon(i/100,2)]}}))});
const bundle=n=>({schema:'open-historia-scenario-bundle/2',version:2,mode:'full',scenario:{id:'moon',name:'Moon Republics'},data:{actions:{},advisor:{},chat:{},events:{},game:{},prompts:{},world:{customRegions:true}},assets:{regionsGeojson:{mode:'embedded',fileName:'regions.geojson',data:geo(n)}}});
import sharp from 'sharp';
const artwork=await sharp({create:{width:800,height:600,channels:3,background:'#7f452d'}}).png().toBuffer(),artwork2=await sharp({create:{width:700,height:400,channels:3,background:'#285ea0'}}).jpeg().toBuffer();
const noise=Buffer.alloc(320*240*3);for(let i=0;i<noise.length;i+=32)createHash('sha256').update(String(i)).digest().copy(noise,i);
const editArtwork=await sharp(noise,{raw:{width:320,height:240,channels:3}}).jpeg({quality:65}).toBuffer();
assert.ok(editArtwork.length>16384&&editArtwork.length<64000);
const withCover=bundle(2);withCover.assets.cover={mode:'embedded',contentType:'image/png',data:artwork.toString('base64')};
const plain=Buffer.from(JSON.stringify(withCover));
const lifted=bundle(500);lifted.assets.regionsGeojson={mode:'file',file:'assets/regions.geojson',fileName:'regions.geojson',format:'json'};
lifted.assets.cover={mode:'file',file:'assets/cover-image.bin',format:'base64',contentType:'image/jpeg'};
const archive=zip([['scenario.json',JSON.stringify(lifted)],['assets/regions.geojson',JSON.stringify(geo(500))],['assets/cover-image.bin',artwork2]]);
const reserve=(b,m,patch={})=>({requestId:randomUUID(),scenarioId:null,expectedVersionId:null,title:'Moon republics',description:'Fictional map.',sha256:hash(b),bytes:b.length,mediaType:m,categories:[],tags:['moon'],rightsAcknowledged:true,...patch});
test('ordinary file recognition, optional notice and existing envelope security',async()=>{
 assert.deepEqual(await inspectOrdinaryWorkshopFile(plain,'application/json'),{bytes:plain.length,sha256:hash(plain),mediaType:'application/json'});
 const i=await inspectOrdinaryWorkshopZip(archive);assert.equal(i.entries.length,3);assert.equal(i.sha256,hash(archive));await assert.rejects(inspectZipEnvelope(archive),/MISSING_REQUIRED_ENTRY/);
 const withNotice=zip([['scenario.json',JSON.stringify(bundle(2))],['LICENSE.txt','Creator notice']]);assert.equal((await inspectOrdinaryWorkshopZip(withNotice)).entries.length,2);
 for(const [b,m] of [[Buffer.from('{}'),'application/json'],[plain,'application/zip'],[archive,'application/json'],[Buffer.from('{"schema":"x-scenario-bundle","scenario":{},"data":{},"__proto__":{}}'),'application/json'],[zip([['scenario.json',JSON.stringify(bundle(2))],['../bad','x']]),'application/zip'],[zip([['scenario.json',JSON.stringify(lifted)]]),'application/zip'],[zip([['scenario.json',JSON.stringify(bundle(2))],['SCENARIO.JSON','x']]),'application/zip']])await assert.rejects(inspectOrdinaryWorkshopFile(b,m),{code:'INVALID_SCENARIO_FILE'});
 const bad=Buffer.from(archive);bad[44]^=1;await assert.rejects(inspectOrdinaryWorkshopFile(bad,'application/zip'),{code:'INVALID_SCENARIO_FILE'});
});
test('production ordinary deployment config requires no admission or issuer profile',()=>{
 const v={schema:'erafield-production-deployment/10',origin,mode:'community-full',publishableKey:'sb_publishable_fixture',storage:{publicRoot:'D:\\qa\\public',privateRoot:'D:\\qa\\private',publicMaxBytes:10000000,privateMaxBytes:10000000,maxObjects:100},admission:null,authProviders:['email','google','discord'],accountManagement:true,staffModeration:false,savedScenarios:true,socialOnboarding:true,ordinaryWorkshop:true};
 // portable absolute paths for Linux test runners
 if(process.platform!=='win32'){v.storage.publicRoot='/tmp/qa-public';v.storage.privateRoot='/tmp/qa-private';}
 const cfg=parseProductionDeployment(v);assert.equal(cfg.ordinaryWorkshop,true);assert.equal(cfg.admission,null);assert.ok(cfg.roles.includes('writer'));assert.ok(!cfg.roles.includes('dependency'));assert.ok(!cfg.distribution);
 assert.equal(cfg.portableSaves,undefined);
 const next={...v,schema:'erafield-production-deployment/11',portableSaves:true};
 assert.equal(parseProductionDeployment(next).portableSaves,true);
 assert.throws(()=>parseProductionDeployment({...v,portableSaves:true}));
 assert.throws(()=>parseProductionDeployment({...next,ordinaryWorkshop:false}));
 assert.throws(()=>parseProductionDeployment({...v,admission:{}}));assert.throws(()=>parseProductionDeployment({...v,ordinaryWorkshop:false}));
});
test('actual migrated restricted writer, catalogue, delivery, ownership, updates and withdrawal with no reviewer credentials',async()=>{
 const root=await mkdtemp(join(tmpdir(),'erafield-ordinary-')),stores=[];let tail=Promise.resolve(),broken;
 const idle=async()=>{await tail;if(broken)throw broken;};
 const pool=login=>({async connect(){const before=tail;let unlock;tail=new Promise(r=>unlock=r);await before;try{if(broken)throw broken;await db.exec('SET SESSION AUTHORIZATION '+login);}catch(e){unlock();throw e;}let released=false;return {async query(sql,args=[]){if(!args.length&&(sql.startsWith('SET LOCAL statement_timeout')||sql.startsWith('BEGIN ISOLATION LEVEL ')&&sql.includes('; SET LOCAL statement_timeout'))){await db.exec(sql);return {rows:[]};}const r=await db.query(sql,args);return sql==='COMMIT'?{...r,command:'COMMIT'}:r;},release(){if(!released){released=true;db.exec('SET SESSION AUTHORIZATION postgres').catch(e=>{broken=e;}).finally(unlock);}}};}});
 try{
  for(const name of ['public','private'])await mkdir(join(root,name));
  const pub=await createFilesystemObjectStore({root:join(root,'public'),kind:'public',ordinaryWorkshop:true,maxBytes:10000000,maxObjects:100});stores.push(pub);
  const priv=await createFilesystemObjectStore({root:join(root,'private'),kind:'private',maxBytes:10000000,maxObjects:100});stores.push(priv);
  const ownerCtx=Object.fromEntries(['issuer','subject','sessionId','accountId','governanceRevision','aal2','expiresEpoch'].map((k,i)=>[k,ctx()[i]])),otherCtx={...ownerCtx,subject:otherSubject,sessionId:otherSession,accountId:other};
  const snapshots={'qa.owner.token':{accountId:actor,governanceRevision:'0'},'qa.other.token':{accountId:other,governanceRevision:'0'}},authority={resolve:async t=>snapshots[t]??null,isCurrent:async(t,s)=>snapshots[t]===s,currentWriteContext:async(t,s)=>snapshots[t]===s?(t==='qa.owner.token'?ownerCtx:otherCtx):null};
  const repo=createPostgresContentWriterRepository(pool('erafield_content_login'),{ordinaryWorkshop:true});await repo.probe();await idle();
  const writer=createContentWriterRequestHandler({origin,ordinaryWorkshop:true,writer:createContentWriterCoordinator({repository:repo,sessionAuthority:authority,publicStore:pub,privateStore:priv,ordinaryWorkshop:true,assessCloud:async()=>{throw Error('CLOUD_DISABLED');}})});
  const surfaces=createAlphaReadSurfaces({cataloguePool:pool('erafield_catalogue_login'),sessionPool:pool('erafield_session_login'),auth:{getClaims:async()=>({error:{status:401}})},admission:'public-verified',ordinaryWorkshop:true});await surfaces.probe();await idle();
  const deliveryBridge=createProductionBridge(pool('erafield_delivery_login'),'deliveryOrdinary');await deliveryBridge.probe();await idle();
  const social=createProductionWorkshopLifecycleService({origin,fallback:surfaces.readService,sessionAuthority:authority,pool:pool('erafield_social_login'),savedScenarios:true,ordinaryWorkshop:true,verifyDownload:createDownloadVerifier(createProductionDeliveryRepository(deliveryBridge),pub)});await social.probe();await idle();
  const delivery=createPublicContentDelivery({fallback:social.handle,repository:createProductionDeliveryRepository(deliveryBridge),store:pub});
  const reader=createAlphaContentReadHandler({origin,fallback:social.handle,publicDelivery:delivery,cloudRead:async()=>new Response(null,{status:404})});
  const totals=createProductionDeliveryRepository(deliveryBridge);
  await assert.rejects(createProductionBridge(pool('erafield_delivery_login'),'delivery').probe(),/UNSAFE_RUNTIME_DATABASE_ROLE/);
  await idle();
  for(const name of ['anon','authenticated','service_role','erafield_catalogue_login','erafield_social_login','erafield_content_login','erafield_delivery_login']){
   const rights=await one("SELECT has_function_privilege($1::name,'erafield_production_delivery.completed_workshop_transfer(uuid,uuid)','EXECUTE') AS record, has_table_privilege($1::name,'erafield_private.workshop_transfer_totals','SELECT,INSERT,UPDATE,DELETE') AS direct",[name]);
   assert.equal(rights.direct,false,name);assert.equal(rights.record,name==='erafield_delivery_login',name);
  }
  const ingress=createAlphaNodeReadIngress({origin,handle:reader,completedTransfer:totals.completedTransfer,contentRead:true,contentWriter:writer,production:true,ordinaryWorkshop:true});
  let guestAddress='203.0.113.3',ownerAddress='203.0.113.1';
  async function req(path,method='GET',b=null,media='application/json',token='qa.owner.token'){
   const headers=['Host','api.erafield.net',...(token?['Authorization','Bearer '+token]:[]),...(b===null?[]:['Content-Type',media,'Content-Length',String(b.length)])];
   const r=Object.assign(Readable.from(b===null?[]:[b],{objectMode:false}),{url:path,method,rawHeaders:headers,socket:{encrypted:true,remoteAddress:token?ownerAddress:guestAddress},httpVersion:'1.1',complete:true});
   const res=Object.assign(new EventEmitter(),{destroyed:false,writableEnded:false,headersSent:false,writableFinished:false,writeHead(status,headers){this.status=status;this.headers=headers;this.headersSent=true;},end(body){this.body=Buffer.from(body);this.writableEnded=true;this.writableFinished=true;this.emit('finish');}});
   await ingress(r,res);await idle();return res;
  }
  const parse=r=>JSON.parse(r.body),post=(path,m,t)=>req(path,'POST',Buffer.from(JSON.stringify(m)),'application/json',t);
  const base='/v1/workshop/publications',catalogue=()=>req('/v1/workshop','GET',null,'application/json',null),download=r=>req('/v1/workshop/'+r.scenarioId+'/versions/'+r.versionId+'/package','GET',null,'application/json',null);
  const m=reserve(plain,'application/json');
  assert.equal((await post(base+'/reserve',m,null)).status,401);
  let rr=await post(base+'/reserve',m);assert.equal(rr.status,200,rr.body.toString());const first=parse(rr);assert.equal(first.phase,'reserved');
  assert.deepEqual(parse(await post(base+'/reserve',m)),first);
  assert.equal(parse(await catalogue()).items.length,0);assert.equal((await download(first)).status,404);
  assert.equal((await req(base+'/'+first.reservationId+'/package','PUT',plain,'application/json','qa.other.token')).status,404);
  assert.equal((await req(base+'/'+first.reservationId+'/package','PUT',plain,'application/zip')).status,415);
  const changed=Buffer.from(plain);changed[changed.length-2]^=1;assert.equal((await req(base+'/'+first.reservationId+'/package','PUT',changed,'application/json')).status,409);
  rr=await req(base+'/'+first.reservationId+'/package','PUT',plain,'application/json');assert.equal(rr.status,200,rr.body.toString());const committed=parse(rr);assert.equal(committed.phase,'committed');
  assert.deepEqual(parse(await req(base+'/attempts/'+m.requestId)),committed);
  const items=parse(await catalogue()).items;assert.equal(items.length,1);assert.equal(items[0].scenarioId,first.scenarioId);assert.equal(items[0].mediaType,'application/json');assert.equal(items[0].sha256,hash(plain));assert.equal(items[0].description,m.description);
  let got=await download(first);assert.equal(got.status,200,got.body.toString());assert.equal(got.headers['Content-Type'],'application/json');assert.equal(got.headers['X-Content-SHA256'],hash(plain));assert.ok(got.body.equals(plain));assert.ok(!Object.keys(got.headers).some(k=>k.toLowerCase().includes('proof')));
  const receipt=workshopDownloadAction(first,got.body,other);
  const ack=(v,t='qa.other.token')=>post('/v1/workshop/actions',v,t);
  assert.equal(parse(await catalogue()).items[0].verifiedDownloadAccounts,1,'guest delivery before any account receipt');
  assert.equal((await download(first)).status,200);
  assert.equal((await req('/v1/workshop/'+first.scenarioId+'/versions/'+first.versionId+'/package')).status,200);
  assert.equal(parse(await catalogue()).items[0].verifiedDownloadAccounts,3,'repeat and creator deliveries count');
  assert.equal((await ack(receipt,null)).status,401);
  assert.equal((await ack({...receipt,proof:hash(plain)})).status,400);
  assert.equal((await ack(receipt,'qa.owner.token')).status,400);
  assert.equal((await ack(workshopDownloadAction(first,plain,actor),'qa.owner.token')).status,403);
  assert.equal(await count('workshop_download_receipts'),0);
  const downloader={phase:'verified',account:{accountId:other,emailVerified:true,profileComplete:true}};
  const lifecycle=createWorkshopLifecycleClient({getAccountState:()=>downloader,ordinaryWorkshop:true,
   getSession:async()=>({data:{session:{access_token:'qa.other.token'}}}),
   request:async r=>{
    if(r.method==='GET')return Response.json({schemaVersion:1,...downloader.account,mfaSatisfied:false},{headers:{'Cache-Control':'no-store'}});
    assert.equal(r.headers.get('authorization'),'Bearer qa.other.token');
    const response=await ack(await r.json());
    return new Response(response.body,{status:response.status,headers:response.headers});
   }});
  assert.deepEqual(await lifecycle.action(receipt),{phase:'accepted',value:true});
  assert.equal((await ack(receipt)).status,200);
  assert.equal((await ack(workshopDownloadAction(first,plain,other))).status,200);
  assert.equal(await count('workshop_download_receipts'),1);
  assert.equal(parse(await catalogue()).items[0].verifiedDownloadAccounts,3,'no double counting signed-in acknowledgements');
  assert.equal(parse(await catalogue()).items[0].trendingDownloadAccounts,1);
  const cover=r=>req('/v1/workshop/cover?scenarioId='+r.scenarioId+'&versionId='+r.versionId,'GET',null,'application/json',null);
  const own=r=>post('/v1/workshop/actions',{operation:'ownListing',scenarioId:r.scenarioId,versionId:r.versionId});
  const firstCover=parse(await cover(first)).cover;assert.equal(firstCover.mediaType,'image/jpeg');assert.equal(hash(Buffer.from(firstCover.base64,'base64')),firstCover.sha256);assert.equal(firstCover.width,640);assert.equal(firstCover.height,480);
  const originalListing=parse(await own(first)).result;assert.deepEqual(originalListing.cover,firstCover);assert.equal(originalListing.metadataRevision,'0');
  const edit={operation:'editListing',requestId:randomUUID(),scenarioId:first.scenarioId,versionId:first.versionId,visibilityRevision:originalListing.visibilityRevision,metadataRevision:originalListing.metadataRevision,title:'Edited Moon',description:'Revised description',categories:['fictional'],tags:['moon'],coverMode:'replace',coverBase64:editArtwork.toString('base64'),rightsAcknowledged:true};
  assert.equal((await post('/v1/workshop/actions',edit,'qa.other.token')).status,404);
  rr=await post('/v1/workshop/actions',edit);assert.equal(rr.status,200,rr.body.toString());const edited=parse(rr);assert.equal(edited.result.metadataRevision,'1');assert.deepEqual(parse(await post('/v1/workshop/actions',edit)),edited);
  assert.equal((await post('/v1/workshop/actions',{...edit,title:'Another'})).status,409);
  assert.equal((await post('/v1/workshop/actions',{...edit,requestId:randomUUID()})).status,409);
  assert.equal(parse(await catalogue()).items[0].title,'Edited Moon');assert.equal(parse(await catalogue()).items[0].versionId,first.versionId);assert.notEqual(parse(await cover(first)).cover.sha256,firstCover.sha256);
  const editCover=parse(await cover(first)).cover;
  const keep={...edit,requestId:randomUUID(),metadataRevision:'1',coverMode:'keep',coverBase64:null};
  assert.equal((await post('/v1/workshop/actions',keep)).status,200);assert.deepEqual(parse(await cover(first)).cover,editCover);
  const remove={...keep,requestId:randomUUID(),metadataRevision:'2',coverMode:'remove'};
  assert.equal((await post('/v1/workshop/actions',remove)).status,200);assert.equal(parse(await cover(first)).cover,null);
  assert.equal((await post('/v1/workshop/actions',{...edit,requestId:randomUUID(),metadataRevision:'3',coverBase64:Buffer.from('not an image').toString('base64')})).status,400);
  assert.equal(await count('scenario_versions'),1);assert.equal(await count('scenario_admissions'),1);assert.deepEqual(parse(await req(base+'/attempts/'+m.requestId)),committed);assert.ok((await download(first)).body.equals(plain));
  guestAddress='203.0.113.2'; // second guest, independent production IP budget
  const upd=reserve(archive,'application/zip',{scenarioId:first.scenarioId,expectedVersionId:first.versionId,title:'Moon republics updated',categories:['fictional']});
  assert.equal((await post(base+'/reserve',upd,'qa.other.token')).status,404);
  rr=await post(base+'/reserve',upd);assert.equal(rr.status,200,rr.body.toString());const second=parse(rr);assert.equal(second.scenarioId,first.scenarioId);assert.notEqual(second.versionId,first.versionId);assert.equal(parse(await catalogue()).items[0].versionId,first.versionId);
  rr=await req(base+'/'+second.reservationId+'/package','PUT',archive,'application/zip');assert.equal(rr.status,200,rr.body.toString());const updated=parse(rr);assert.equal(updated.phase,'committed');assert.deepEqual(parse(await req(base+'/'+second.reservationId+'/package','PUT',archive,'application/zip')),updated);
  const current=parse(await catalogue()).items;assert.equal(current.length,1);assert.equal(current[0].versionId,second.versionId);assert.equal(current[0].mediaType,'application/zip');assert.equal(current[0].sha256,hash(archive));assert.equal((await download(first)).status,404);
  assert.equal((await cover(first)).status,404);const batch=await req('/v1/workshop/covers?targets='+first.scenarioId+'.'+first.versionId+','+second.scenarioId+'.'+second.versionId,'GET',null,'application/json',null);assert.equal(batch.status,200,batch.body.toString());assert.deepEqual(parse(batch).items.map(x=>x.versionId),[second.versionId]);const secondCover=parse(await cover(second)).cover;assert.equal(secondCover.mediaType,'image/jpeg');assert.equal(hash(Buffer.from(secondCover.base64,'base64')),secondCover.sha256);
  got=await download(second);assert.equal(got.status,200);assert.ok(got.body.equals(archive));assert.equal(got.headers['Content-Type'],'application/zip');assert.equal(got.headers['X-Content-SHA256'],hash(archive));
  assert.equal((await ack(receipt)).status,400);
  assert.equal((await ack(workshopDownloadAction(second,archive,other))).status,200);
  assert.equal(parse(await catalogue()).items[0].verifiedDownloadAccounts,5,'previous releases count and stale targets do not');
  assert.equal((await post(base+'/reserve',{...upd,requestId:randomUUID()})).status,409);
  rr=await post('/v1/reports',{requestId:randomUUID(),scenarioId:second.scenarioId,versionId:second.versionId,category:'rights',explanation:'Disposable moderation report'},'qa.other.token');assert.equal(rr.status,200,rr.body.toString());assert.equal(typeof parse(rr).reportId,'string');
  rr=await post('/v1/workshop/actions',{operation:'bookmark',scenarioId:second.scenarioId,versionId:second.versionId,enabled:true},'qa.other.token');assert.equal(rr.status,200,rr.body.toString());
  rr=await post('/v1/workshop/actions',{operation:'savedScenarios',afterId:null,limit:10},'qa.other.token');assert.equal(rr.status,200,rr.body.toString());assert.ok(parse(rr).result.items.some(x=>x.scenarioId===second.scenarioId&&x.versionId===second.versionId));
  const ownRows=parse(await post('/v1/workshop/actions',{operation:'ownPublications',afterId:null,limit:10})).result;assert.ok(ownRows.items.some(x=>x.scenarioId===first.scenarioId&&x.versionId===second.versionId));
  const row=ownRows.items.find(x=>x.scenarioId===first.scenarioId);
  rr=await post('/v1/workshop/actions',{operation:'withdraw',requestId:randomUUID(),scenarioId:first.scenarioId,versionId:second.versionId,visibilityRevision:row.visibilityRevision});assert.equal(rr.status,200,rr.body.toString());
  const afterWithdraw=await catalogue();assert.equal(afterWithdraw.status,200,afterWithdraw.body.toString());assert.equal(parse(afterWithdraw).items.length,0);assert.equal((await download(second)).status,404);assert.equal((await cover(second)).status,404);
  assert.equal(await count('scenario_versions'),2);assert.equal(await count('scenario_admissions'),2);assert.equal(await count('scenario_dependency_bindings'),0);assert.equal(await count('creator_source_attempts'),0);
  const rows=(await q('SELECT admission_kind,validation_receipt_sha256,policy_receipt_sha256 FROM erafield_private.scenario_admissions')).rows;assert.ok(rows.every(x=>x.admission_kind==='ordinary-file'&&x.validation_receipt_sha256===null&&x.policy_receipt_sha256===null));
  assert.equal((await one("SELECT count(*)::int AS n FROM pg_roles WHERE rolname LIKE 'erafield_workshop_%_login'")).n,0);
  assert.equal(pub.stats().objects,2);
  ownerAddress='203.0.113.4';guestAddress='203.0.113.5';
  const custom=reserve(plain,'application/json',{coverBase64:editArtwork.toString('base64')});
  assert.equal((await post(base+'/reserve',custom)).status,413);
  assert.equal((await post(base+'/reserve-artwork',m)).status,400);
  assert.equal((await post(base+'/reserve-artwork',{...custom,coverBase64:Buffer.from([255,216,255,217]).toString('base64')})).status,400);
  assert.equal(await count('workshop_publication_artwork'),0);
  rr=await post(base+'/reserve-artwork',custom);assert.equal(rr.status,200,rr.body.toString());const third=parse(rr);
  assert.deepEqual(parse(await post(base+'/reserve-artwork',custom)),third);
  assert.equal((await post(base+'/reserve-artwork',{...custom,coverBase64:artwork2.toString('base64')})).status,409);
  assert.equal(parse(await catalogue()).items.length,0);
  assert.equal((await cover(third)).status,404);
  assert.equal((await req(base+'/'+third.reservationId+'/package','PUT',plain,'application/json','qa.other.token')).status,404);
  rr=await req(base+'/'+third.reservationId+'/package','PUT',plain,'application/json');assert.equal(rr.status,200,rr.body.toString());
  const thirdDone=parse(rr);assert.equal(thirdDone.phase,'committed');
  const customCover=parse(await cover(third)).cover;
  assert.notEqual(customCover.sha256,firstCover.sha256);assert.deepEqual(customCover,await normalizeWorkshopCover(editArtwork));
  assert.ok((await download(third)).body.equals(plain));
  assert.deepEqual(parse(await req(base+'/attempts/'+custom.requestId)),thirdDone);
  assert.deepEqual(parse(await req(base+'/'+third.reservationId+'/package','PUT',plain,'application/json')),thirdDone);
  const customUpdate=reserve(archive,'application/zip',{scenarioId:third.scenarioId,expectedVersionId:third.versionId,coverBase64:editArtwork.toString('base64')});
  const journalRoot=join(root,'journal');await mkdir(journalRoot);
  const selected=Object.freeze({phase:'verified',account:Object.freeze({accountId:actor,emailVerified:true,profileComplete:true,mfaSatisfied:false})});
  const getAccountState=()=>selected,dispatches=[];let lost=true;
  const writerClient=()=>createContentWriterClient({origin,ordinaryWorkshop:true,getAccountState,getSession:async()=>({data:{session:{access_token:'qa.owner.token'}}}),
   verifyRequest:async()=>Response.json({schemaVersion:1,accountId:actor,emailVerified:true,profileComplete:true,mfaSatisfied:false},{headers:{'Cache-Control':'no-store'}}),
   writeRequest:async request=>{
    const route=new URL(request.url).pathname,body=request.body?Buffer.from(await request.arrayBuffer()):null;
    dispatches.push({route,body});
    const response=await req(route,request.method,body,request.headers.get('content-type')??'application/json');
    if(lost&&route===base+'/reserve-artwork'){lost=false;assert.equal(response.status,200,response.body.toString());throw Error('Synthetic lost reserve acknowledgement');}
    return new Response(response.body,{status:response.status,headers:response.headers});
   }});
  async function openLane(){
   const journal=await createContentOperationJournal({root:journalRoot,ordinaryWorkshop:true}),client=writerClient();
   const durable=createDurableContentClient({journal,client,getAccountState,ordinaryWorkshop:true,workshopOnly:true});
   const host=createOrdinaryWorkshopHost({ownerEpoch:'b'.repeat(32),assertCurrent:()=>true});
   const worker=serveOrdinaryWorkshop({port:host.transfer().port,ownerEpoch:'b'.repeat(32),getAccountState,assertCustody:()=>true,canWrite:()=>true,
    content:{stageWorkshop:async()=>assert.fail(),takeArchive:()=>assert.fail(),stageUpload:durable.stage,listOperations:durable.list,reserve:durable.reserve,upload:durable.upload,reconcile:durable.reconcile,checkAttempt:async()=>assert.fail()}});
   return {host,journal,async close(){host.dispose();worker.dispose();durable.dispose();client.dispose();await journal.close();}};
  }
  let lane=await openLane();
  try{
   assert.equal((await lane.host.publish(actor,customUpdate,archive,()=>true)).phase,'outcome_unknown');
   assert.equal(dispatches.length,1);assert.equal(dispatches[0].route,base+'/reserve-artwork');
   assert.equal(parse(await catalogue()).items[0].versionId,third.versionId);
   await lane.close();lane=null;lane=await openLane();
   assert.equal((await lane.journal.read(customUpdate.requestId)).header.metadata.coverBase64,customUpdate.coverBase64);
   assert.equal((await lane.host.retry(actor,customUpdate.requestId,()=>true)).phase,'committed');
   assert.equal(dispatches.length,4);assert.equal(dispatches[1].route,base+'/attempts/'+customUpdate.requestId);
   assert.equal(dispatches[2].route,base+'/reserve-artwork');assert.ok(dispatches[2].body.equals(dispatches[0].body));assert.ok(dispatches[3].body.equals(archive));
  }finally{if(lane)await lane.close();}
  const fourth=parse(await req(base+'/attempts/'+customUpdate.requestId));assert.equal(fourth.phase,'committed');
  assert.deepEqual(parse(await cover(fourth)).cover,customCover);
  assert.ok((await download(fourth)).body.equals(archive));assert.equal(await count('workshop_publication_artwork'),2);
  assert.equal(await count('scenario_versions'),4);assert.equal(pub.stats().objects,4);
  for(const role of ['anon','authenticated','service_role','erafield_content_writer','erafield_social_writer'])assert.equal((await one("SELECT has_table_privilege($1::name,'erafield_private.workshop_publication_artwork','SELECT,INSERT,UPDATE,DELETE') AS allowed",[role])).allowed,false);
  console.log('Independent first publication and update artwork verified against exact package bytes.');
  console.log(JSON.stringify({ordinaryPublication:true,exactJson:plain.length,exactZip:archive.length,versions:2,reviewers:0,dependencyBindings:0,guestDownload:true,ownerUpdate:true,withdrawal:true,actualRestrictedSql:true,actualFilesystem:true,actualIngressAdapter:true}));
 }finally{await idle();for(const s of stores.reverse())await s.close();await rm(root,{recursive:true,force:true});}
});
import {fixtureScenarioZip} from './publicContentFixture.mjs';
test('successor migration retains legacy reviewed publications and existing cloud history and authorization',async()=>{
 const original=db;db=new PGlite({loadDataDir:predecessor});
 try{
  await db.waitReady;
  const b=fixtureScenarioZip(),m={requestId:randomUUID(),scenarioId:null,expectedVersionId:null,title:'Legacy fixture',sha256:hash(b),bytes:b.length,categories:['historical'],tags:['fixture'],profileId:randomUUID(),localScenarioId:'fixture-world',nativeSourceId:randomUUID(),reviewId:randomUUID(),localProjectionSha256:h,licenseDeclarationSha256:h,licenseNoticeSha256:h,submissionEvidenceSha256:h};
  const r=await call('reserve_workshop',[m]);
  const profile=JSON.stringify({schema:'erafield-runtime-default-profile/1',target:'desktop-nondefault-import'}),profileHash=hash(profile);
  await as(owner,async()=>{
   await q('INSERT INTO erafield_private.runtime_default_profiles(profile_sha256,profile_json) VALUES($1,$2)',[profileHash,profile]);
   await q("INSERT INTO erafield_private.scenario_dependency_assets(asset_sha256,asset_kind,asset_bytes,technical_sha256,policy_sha256,storage_sha256) VALUES($1,'tiled-map',1000,$2,$2,$2)",[asset,h]);
  });
  const plan=JSON.stringify({schema:'erafield-runtime-dependency-plan/1',packageSha256:m.sha256,packageBytes:m.bytes,profileSha256:profileHash,defaults:[],tiled:[{requirement:{slot:'background',kind:'hash',sha256:asset},status:'byte-match',registry:{sha256:asset,bytes:1000,technicalSha256:h,policySha256:h,storageSha256:h},asset:{status:'byte-match',kind:'tiled-map',sha256:asset,bytes:1000,formatCheck:'pmtiles-v3-header-only'}}],unsupported:[],declaredReferencesByteChecked:true,dependenciesVerified:false,admissionAllowed:false});
  assert.equal((await call('finalize_workshop',[r.reservationId,profileHash,hash(plan),plan,h,h,h])).finalized,true);
  const c={requestId:randomUUID(),campaignId:randomUUID(),baseRevisionId:null,saveSha256:h,saveBytes:1000,saveSchemaVersion:1,gameVersion:'fixture-build',dependencyKind:'workshop',scenarioId:r.scenarioId,scenarioVersionId:r.versionId};
  const root=await call('reserve_cloud',[c]),presentation={name:'Fixture campaign',scenarioName:'Fixture world',gameDate:'2026-01-01',round:1};
  assert.equal((await call('finalize_cloud',[root.revisionId,h,1000,h,h,presentation])).outcome,'advanced');
  const dep=await call('cloud_dependency',[c.campaignId,null,r.scenarioId,r.versionId]);
  await db.exec(await sqlFile('ordinary_workshop_candidate.sql'));await repairFinalizerAcl();await db.exec(await sqlFile('ordinary_workshop_presentation_candidate.sql'));await db.exec(await sqlFile('ordinary_workshop_publication_artwork_candidate.sql'));
  await db.exec(await sqlFile('ordinary_workshop_discovery_candidate.sql'));
  await db.exec(await sqlFile('ordinary_workshop_download_candidate.sql'));
  const historical=()=>as(owner,()=>q('SELECT erafield_private.record_workshop_download($1,$2,$3,$4)',[other,r.scenarioId,r.versionId,randomUUID()]));
  await historical();await historical();
  const publishedTotal=async()=>Number((await one('SELECT verified_download_accounts FROM erafield_private.workshop_catalogue WHERE scenario_id=$1',[r.scenarioId])).verified_download_accounts);
  assert.equal(await publishedTotal(),1);
  await db.exec(await sqlFile('ordinary_workshop_transfer_totals_candidate.sql'));
  assert.equal(await publishedTotal(),1,'preserve the displayed baseline once');
  await as('erafield_delivery',()=>q('SELECT erafield_production_delivery.completed_workshop_transfer($1,$2)',[r.scenarioId,r.versionId]));
  await historical();
  assert.equal(await publishedTotal(),2,'future acknowledgements cannot inflate the baseline');
  await deny(()=>as('erafield_delivery',()=>q('SELECT erafield_production_delivery.completed_workshop_transfer($1,$2)',[r.scenarioId,randomUUID()])),'UNKNOWN_WORKSHOP_TRANSFER');
  assert.equal(await publishedTotal(),2);
  assert.equal(await count('workshop_distributable_publications'),1);
  assert.equal(await count('scenario_dependency_bindings'),1);
  assert.deepEqual(await one('SELECT admission_kind,validation_receipt_sha256,policy_receipt_sha256 FROM erafield_private.scenario_admissions'),{admission_kind:'legacy-reviewed',validation_receipt_sha256:h,policy_receipt_sha256:h});
  assert.deepEqual(await call('cloud_attempt',[root.revisionId,false]),{...root,live:false,outcome:'advanced'});
  assert.deepEqual(await call('cloud_dependency',[c.campaignId,null,r.scenarioId,r.versionId]),dep);
  const next=await call('reserve_cloud',[{...c,requestId:randomUUID(),baseRevisionId:root.revisionId}]);
  assert.equal((await call('finalize_cloud',[next.revisionId,h,1000,h,h,presentation])).outcome,'advanced');
  assert.equal(await call('cloud_attempt',[next.revisionId,false],ctx(other,otherSubject,otherSession)),null);
  assert.equal(await count('cloud_revision_receipts'),2);
  assert.equal(await count('cloud_revision_presentations'),2);
  const discover=()=>as('erafield_catalogue_reader',async()=>
   (await q("SELECT scenario_id,version_id FROM erafield_private.search_distributable_workshop('new','',NULL,NULL,24)")).rows);
  assert.deepEqual(await discover(),[{scenario_id:r.scenarioId,version_id:r.versionId}]);
  await as(owner,()=>q("INSERT INTO erafield_private.scenario_dependency_revocations(asset_sha256,reason,evidence_sha256) VALUES($1,'QA hold',$2)",[asset,h]));
  assert.deepEqual(await discover(),[]);
 }finally{await db.close();db=original;}
});

import {normalizeWorkshopCover} from '../api/ordinaryWorkshopCover.mjs';
import {createContentOperationJournal} from '../client/contentOperationJournal.mjs';
test('custom artwork durable intent reopens without altering package or legacy intent',async()=>{
 const root=await mkdtemp(join(tmpdir(),'erafield-artwork-journal-'));let j;
 try{
  const ownerId=randomUUID(),legacy=reserve(plain,'application/json'),custom=reserve(archive,'application/zip',{coverBase64:editArtwork.toString('base64')});
  j=await createContentOperationJournal({root,ordinaryWorkshop:true});
  await j.stage({kind:'workshop',ownerId,metadata:legacy},plain);
  await j.stage({kind:'workshop',ownerId,metadata:custom},archive);
  await j.close();j=null;
  j=await createContentOperationJournal({root,ordinaryWorkshop:true});
  const restored=await j.read(custom.requestId);
  assert.deepEqual(restored.header.metadata,custom);assert.ok(restored.bytes.equals(archive));
  assert.deepEqual((await j.read(legacy.requestId)).header.metadata,legacy);
  await assert.rejects(j.stage({kind:'workshop',ownerId,metadata:{...custom,coverBase64:artwork2.toString('base64')}},archive),/CONTENT_INTENT_CONFLICT/);
 }finally{if(j)await j.close();await rm(root,{recursive:true,force:true});}
});

import {createContentWriterClient} from '../client/contentWriterClient.mjs';
import {createDurableContentClient} from '../client/durableContentClient.mjs';
import {createOrdinaryWorkshopHost,serveOrdinaryWorkshop} from '../../electron/erafieldOrdinaryWorkshopLane.mjs';

import {createPortableSaves} from '../api/portableSaves.mjs';
import {createProductionCloudRepository} from '../api/productionRepositories.mjs';

test('private portable saves on the ordinary Workshop database',async()=>{
 const root=await mkdtemp(join(tmpdir(),'erafield-ordinary-')),stores=[];let tail=Promise.resolve(),broken;
 const idle=async()=>{await tail;if(broken)throw broken;};
 const pool=login=>({async connect(){const before=tail;let unlock;tail=new Promise(r=>unlock=r);await before;try{if(broken)throw broken;await db.exec('SET SESSION AUTHORIZATION '+login);}catch(e){unlock();throw e;}let released=false;return {async query(sql,args=[]){if(!args.length&&(sql.startsWith('SET LOCAL statement_timeout')||sql.startsWith('BEGIN ISOLATION LEVEL ')&&sql.includes('; SET LOCAL statement_timeout'))){await db.exec(sql);return {rows:[]};}const r=await db.query(sql,args);return sql==='COMMIT'?{...r,command:'COMMIT'}:r;},release(){if(!released){released=true;db.exec('SET SESSION AUTHORIZATION postgres').catch(e=>{broken=e;}).finally(unlock);}}};}});
 try{
  await db.exec(await sqlFile('portable_cloud_candidate.sql'));
  await db.exec('ALTER ROLE erafield_cloud_read_login LOGIN');
  const priv=await createFilesystemObjectStore({root,kind:'private',portableSaves:true});stores.push(priv);
  const ownerCtx=Object.fromEntries(['issuer','subject','sessionId','accountId','governanceRevision','aal2','expiresEpoch'].map((k,i)=>[k,ctx()[i]])),otherCtx={...ownerCtx,subject:otherSubject,sessionId:otherSession,accountId:other};
  const snapshots={'qa.owner.token':{accountId:actor,governanceRevision:'0'},'qa.other.token':{accountId:other,governanceRevision:'0'}},authority={resolve:async t=>snapshots[t]??null,isCurrent:async(t,s)=>snapshots[t]===s,currentWriteContext:async(t,s)=>snapshots[t]===s?(t==='qa.owner.token'?ownerCtx:otherCtx):null};
  for(const s of Object.values(snapshots))Object.assign(s,{emailVerified:true,profileComplete:true,mfaSatisfied:false});
  await assert.rejects(createPostgresContentWriterRepository(pool('erafield_content_login'),{ordinaryWorkshop:true}).probe(),/UNSAFE_RUNTIME_DATABASE_ROLE/);
  const writer=createPostgresContentWriterRepository(pool('erafield_content_login'),{ordinaryWorkshop:true,portableSaves:true});
  await writer.probe();
  const reader=createProductionCloudRepository(createProductionBridge(pool('erafield_cloud_read_login'),'cloud'));
  const handle=createPortableSaves({writer,reader,sessionAuthority:authority,store:priv});
  const campaignId=randomUUID();
  function payload(round,baseRevisionId=null,extra={}){
    const game={schema:'open-historia-game-bundle/1',exportedAt:'2026-12-12T00:00:00Z',game:{accentColor:'',createdAt:'',features:{},description:'',eyebrow:'',heroSubtitle:'',heroTitle:'',name:'Synthetic fixture',subtitle:'',updatedAt:''},data:{actions:[],advisor:[],chat:[],events:[],game:{round},prompts:{},world:extra},scenarioRef:{scenarioId:'moon',scenarioName:'Moon Republics'}};
    const m={schema:'erafield-portable-save/1',campaignId,baseRevisionId,gameVersion:'0.2.1'};
    return zip(Object.entries({'cloud.json':m,'game.json':game,'scenario.json':bundle(2),'snapshots.json':[]}).map(([k,v])=>[k,JSON.stringify(v)]));
  }

  const ingress=createAlphaNodeReadIngress({origin,handle,contentWriter:handle,contentRead:true,production:true,ordinaryWorkshop:true});
  let guestAddress='203.0.113.3',ownerAddress='203.0.113.1';
  async function req(path,method='GET',b=null,media='application/json',token='qa.owner.token'){
   const headers=['Host','api.erafield.net',...(token?['Authorization','Bearer '+token]:[]),...(b===null?[]:['Content-Type',media,'Content-Length',String(b.length)])];
   const r=Object.assign(Readable.from(b===null?[]:[b],{objectMode:false}),{url:path,method,rawHeaders:headers,socket:{encrypted:true,remoteAddress:token?ownerAddress:guestAddress},httpVersion:'1.1',complete:true});
   const res=Object.assign(new EventEmitter(),{destroyed:false,writableEnded:false,headersSent:false,writableFinished:false,writeHead(status,headers){this.status=status;this.headers=headers;this.headersSent=true;},end(body){this.body=Buffer.from(body);this.writableEnded=true;this.writableFinished=true;this.emit('finish');}});
   await ingress(r,res);await idle();return res;
  }
  const request=async(id,body,token='qa.owner.token')=>{
   const r=await req('/v1/me/cloud/portable'+(id?'/'+id:''),body?'PUT':'GET',body??null,'application/zip',token);
   return new Response(r.body,{status:r.status,headers:r.headers});
  };
  const json=async(...args)=>{const r=await request(...args),data=await r.json();assert.equal(r.status,200,JSON.stringify(data));return data;};
  assert.equal((await request(null,null,'invalid')).status,401);
  assert.equal((await request(randomUUID(),payload(1,null,{apiKey:'private'}))).status,400);
  const bytes=payload(1),key=randomUUID();
  const first=await json(key,bytes);
  assert.equal(first.outcome,'advanced');
  assert.deepEqual(await json(key,bytes),first);
  assert.equal((await json()).used,bytes.length);
  assert.equal((await request(first.revisionId,null,'qa.other.token')).status,404);
  assert.deepEqual((await json(null,null,'qa.other.token')).revisions,[]);
  const a=await json(randomUUID(),payload(2,first.revisionId));
  const b=await json(randomUUID(),payload(3,first.revisionId));
  assert.equal(a.outcome,'advanced');assert.equal(b.outcome,'conflict');
  const {revisions}=await json();
  assert.equal(revisions.length,3);
  assert.deepEqual(revisions.filter(x=>x.current).map(x=>x.revisionId),[a.revisionId]);
  assert.deepEqual(Buffer.from(await (await request(first.revisionId)).arrayBuffer()),bytes);
  assert.deepEqual(Buffer.from(await (await request(b.revisionId)).arrayBuffer()),payload(3,first.revisionId));
  assert.equal(priv.stats().objects,3);
  await idle();
  await db.exec(await sqlFile('portable_cloud_rollback.sql'));
  await createPostgresContentWriterRepository(pool('erafield_content_login'),{ordinaryWorkshop:true}).probe();
  await idle();
  await db.exec(await sqlFile('portable_cloud_candidate.sql'));
  await writer.probe();
  assert.deepEqual((await json()).revisions,revisions);
  assert.deepEqual(Buffer.from(await (await request(first.revisionId)).arrayBuffer()),bytes);
 }finally{await idle();for(const s of stores.reverse())await s.close();await rm(root,{recursive:true,force:true});}
});
