import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID as uuid} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {issuer,predecessor} from './fixtures/communityManagedPredecessor.mjs';
import {communityMigration} from '../deploy/prepareCommunityAdministration.mjs';
import {actionProjection} from '../api/workshopLifecycleContract.mjs';

const read=name=>readFile(new URL('../database/access/'+name+'.sql',import.meta.url),'utf8');

test('existing creators retain their Workshop worlds across staff appointments',async t=>{
 const db=new PGlite();
 t.after(()=>db.close());
 const subject=uuid(),session=uuid(),factor=uuid();
 const {actor}=await predecessor(db,subject,session,factor);
 await db.exec(await communityMigration());
 for(const name of ['community_badge_catalog','community_editorial','community_editorial_admin',
  'community_directory','community_staff_setup'])await db.exec(await read(name));

 const one=async(sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];
 async function owner(fn){
  await db.exec('SET ROLE erafield_migration_owner;');
  try{return await fn();}finally{await db.exec('RESET ROLE;');}
 }
 const update=(field,value)=>owner(()=>db.query(
  'UPDATE erafield_private.accounts SET '+field+'=$1 WHERE account_id=$2',[value,actor]));
 const revision=()=>one('SELECT governance_revision::text FROM erafield_private.accounts WHERE account_id=$1',[actor]);
 async function call(name,args,options={}){
  const lane=['reserve_workshop','finalize_workshop'].includes(name)?'content':'social';
  const values=[issuer,subject,options.session??session,actor,options.revision??await revision(),
   options.aal2??true,options.expires??Math.floor(Date.now()/1000)+180,...args];
  const placeholders=values.map((_,i)=>'$'+(i+1)).join(',');
  await db.exec('BEGIN; SET LOCAL SESSION AUTHORIZATION erafield_'+lane+'_login;');
  try{
   const result=await one('SELECT erafield_'+lane+'_bridge.'+name+'('+placeholders+')',values);
   await db.exec('COMMIT;');
   return result;
  }catch(e){await db.exec('ROLLBACK;');throw e;}
 }
 const list=async options=>actionProjection(await call('own_publications',[null,25],options),
  {operation:'ownPublications',afterId:null,limit:25});
 const reserve=(prev=null)=>call('reserve_workshop',[{
  requestId:uuid(),scenarioId:prev?.scenarioId??null,expectedVersionId:prev?.versionId??null,
  title:'Test world',description:'Synthetic scenario',sha256:uuid().replaceAll('-','').repeat(2),
  bytes:1024,mediaType:'application/zip',categories:[],tags:['test'],rightsAcknowledged:true
 }]);
 const publish=async prev=>{
  const r=await reserve(prev);
  const result=await call('finalize_workshop',[r.reservationId,r.sha256,r.bytes,r.mediaType,'c'.repeat(64),null]);
  assert.equal(result.finalized,true);
  return r;
 };
 const signature='erafield_private.social_lock_player(uuid,bigint)';
 const perms=()=>one('SELECT jsonb_build_array(oid,proowner,proacl,prosecdef,proconfig) FROM pg_proc WHERE oid=$1::regprocedure',[signature]);

 await update('role','player');
 const first=await publish();
 assert.equal((await list()).items[0].versionId,first.versionId);
 const oldRevision=await revision();
 await update('role','moderator');
 await assert.rejects(list(),/SESSION_INVALID/);
 await assert.rejects(reserve(first),/SESSION_INVALID/);
 const before=await perms();
 const fix=await read('community_staff_player_access');
 await db.exec(fix);
 assert.deepEqual(await perms(),before);
 await assert.rejects(db.exec(fix),/predecessor/);
 await db.exec('ROLLBACK;');

 const foreign=await owner(async()=>{
  const id=await one("INSERT INTO erafield_private.accounts(username) VALUES('OtherCreator') RETURNING account_id");
  return one('INSERT INTO erafield_private.scenarios(owner_id) VALUES($1) RETURNING scenario_id',[id]);
 });
 let current=first;
 for(const role of ['moderator','player','administrator']){
  if(role!=='moderator')await update('role',role);
  const page=await list();
  assert.equal(page.items.length,1);
  assert.equal(page.items[0].versionId,current.versionId);
  const history=actionProjection(await call('own_versions',[first.scenarioId,null,25]),
   {operation:'ownVersions',scenarioId:first.scenarioId,beforeOrdinal:null,limit:25});
  assert.equal(history.items[0].versionId,current.versionId);
  await assert.rejects(reserve({scenarioId:foreign,versionId:uuid()}),/NOT_OWNER/);
  await assert.rejects(call('own_versions',[foreign,null,25]),/OWN_PUBLICATION_NOT_FOUND/);
  for(const options of [{revision:oldRevision},{session:uuid()},{aal2:false},{expires:1}])
   await assert.rejects(list(options),/SESSION_INVALID/);
  current=await publish(current);
  assert.equal(current.scenarioId,first.scenarioId);
  assert.equal((await list()).items[0].versionId,current.versionId);
  await assert.rejects(reserve(first),/STALE_PUBLICATION_POINTER/);
  if(role==='player'){
   await update('publishing_restricted_until',new Date(Date.now()+3600000));
   await assert.rejects(reserve(current),/PUBLISHING_RESTRICTED/);
   await update('publishing_restricted_until',null);
   for(const status of ['banned','disabled']){
    await update('status',status);
    await assert.rejects(list(),/SESSION_INVALID/);
    await assert.rejects(reserve(current),/SESSION_INVALID/);
    await update('status','active');
   }
  }
 }
});
