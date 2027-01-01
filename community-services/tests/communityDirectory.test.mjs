import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID as uuid} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {issuer,predecessor} from './fixtures/communityManagedPredecessor.mjs';
import {communityMigration} from '../deploy/prepareCommunityAdministration.mjs';
import {actionInput,actionProjection,mutation} from '../api/workshopLifecycleContract.mjs';

const directory=(query='',after=null)=>({operation:'directory',query,after});
const command=payload=>({operation:'community',payload});
const row=(username='Someone')=>({accountId:uuid(),username,role:'player',status:'active',until:null,badges:[]});
const read=name=>readFile(new URL('../database/access/'+name+'.sql',import.meta.url),'utf8');

test('directory command, continuation and minimal row projections are bound to the query',()=>{
 const first=row('Player_1'),second=row('Player_2');
 for(const p of [directory(),directory('_'),directory('plaY','player_1'),directory(first.accountId)]){
  actionInput(command(p));
  assert.equal(mutation(command(p)),false);
 }
 for(const p of [directory(null),directory(0),directory(' '),directory('%'),directory('a'.repeat(25)),
  directory('zero\n'),directory('a',{}),directory('a','bbb'),directory('','AAA'),
  directory(first.accountId,'player_1'),directory(first.accountId.slice(0,35)),
  {...directory(),limit:100},{...directory(),role:'administrator'},{operation:'directory'}]){
  assert.throws(()=>actionInput(command(p)),/INVALID_BODY/);
 }
 const project=(items,next=null,p=directory())=>actionProjection({items,next},command(p));
 assert.deepEqual(project([first],null,directory(first.accountId)),{items:[first],next:null});
 assert.deepEqual(project([second],null,directory('Pla','player_1')),{items:[second],next:null});
 for(const items of [[first,first],[second,first],[first,{...second,accountId:first.accountId}],
  [null],[{...first,email:'private'}],[{...first,badges:['moderator']}],[{...first,status:'disabled'}],
  [{...first,until:'invalid'}],[{...first,role:'operator'}],Array.from({length:26},(_,i)=>row('User'+(100+i)))]){
  assert.throws(()=>project(items));
 }
 for(const p of [directory(second.accountId),directory('players'),directory('','player_1')]){
  assert.throws(()=>project([first],null,p));
 }
 assert.throws(()=>project([first],'player_1'));
 assert.throws(()=>project([],{}));
 assert.throws(()=>actionProjection({items:[],next:null,count:10},command(directory())));
});

test('setup hints are opt-in and never grant a role',()=>{
 const legacy=command({operation:'self'}),opt=command({operation:'self',staffSetup:true});
 const self={accountId:uuid(),role:null,badges:[],displayed:[],badgeRevision:'0',notices:[],sanctions:[]};
 actionInput(opt);
 assert.equal(mutation(opt),false);
 assert.deepEqual(actionProjection(self,opt),self);
 for(const value of [false,null,1,'true'])assert.throws(()=>actionInput(command({operation:'self',staffSetup:value})));
 assert.throws(()=>actionProjection({...self,staffSetup:true},legacy));
 assert.throws(()=>actionProjection({...self,staffSetup:1},opt));
 assert.throws(()=>actionProjection({...self,role:'administrator',staffSetup:true},opt));
});

test('managed upgrade preserves privileged access boundaries, pagination and real account actions',async t=>{
 const db=new PGlite();
 t.after(()=>db.close());
 const subject=uuid(),session=uuid();
 const {actor,revision}=await predecessor(db,subject,session,uuid());
 const one=async(sql,params=[])=>Object.values((await db.query(sql,params)).rows[0])[0];
 await db.exec(await communityMigration());
 for(const name of ['community_badge_catalog','community_editorial','community_editorial_admin'])await db.exec(await read(name));
 const migration=await read('community_directory');
 await assert.rejects(db.exec(migration.replace('COMMIT;','SELECT 1/0; COMMIT;')),/division by zero/);
 await db.exec('ROLLBACK;');
 await db.exec(migration);
 await assert.rejects(db.exec(migration),/predecessor/);
 await db.exec('ROLLBACK;');
 const invoke=async(payload,aal2=true)=>{
  await db.exec('BEGIN; SET LOCAL SESSION AUTHORIZATION erafield_community_login;');
  try{
   const input=command(payload);
   actionInput(input);
   const value=await one('SELECT erafield_community_bridge.perform_action($1,$2,$3,$4,$5,$6,$7,$8)',
    [issuer,subject,session,actor,revision,aal2,Math.floor(Date.now()/1000)+180,payload]);
   return actionProjection(value,input);
  }finally{await db.exec('ROLLBACK;');}
 };
 assert.equal((await invoke({operation:'self'})).role,'moderator');
 assert.deepEqual((await invoke(directory())).items.map(x=>x.username),['LocalFixture']);
 await assert.rejects(invoke(directory(),false),/SESSION_INVALID/);
 await db.exec('SET ROLE erafield_migration_owner;');
 const dispatch=(payload,who=actor,rev=revision,assured=true)=>one(
  'SELECT erafield_private.community_dispatch($1,$2,$3,false,$4::jsonb)',[who,rev,assured,payload]);
 const call=async(payload,...args)=>{
  const input=command(payload);
  actionInput(input);
  return actionProjection(await dispatch(payload,...args),input);
 };
 const opt={operation:'self',staffSetup:true};
 const admin=await one("INSERT INTO erafield_private.accounts(username) VALUES('Appointer') RETURNING account_id");
 const adminRev=await one("UPDATE erafield_private.accounts SET role='administrator' WHERE account_id=$1 RETURNING governance_revision",[admin]);
 await db.exec("INSERT INTO erafield_private.accounts(username) SELECT 'Page_'||i FROM generate_series(100,150) i");
 const target=await one("SELECT account_id FROM erafield_private.accounts WHERE username='Page_126'");
 const hidden=await one("UPDATE erafield_private.accounts SET status='disabled' WHERE username='Page_127' RETURNING account_id");
 await db.exec("UPDATE erafield_private.accounts SET status='banned' WHERE username='Page_150'");
 await db.exec("INSERT INTO erafield_private.accounts(username) VALUES('PageX126')");
 await assert.rejects(dispatch(directory(),actor,revision,false),/COMMUNITY_FORBIDDEN/);
 await assert.rejects(dispatch(directory(),actor,'99'),/SESSION_INVALID/);
 await assert.rejects(dispatch(directory(),target,'0'),/STAFF_REQUIRED/);
 for(const malformed of [directory('%'),directory({},null),directory('','x'),directory('abc','other'),
   directory(target,'page_125'),{...directory(),actor},{operation:'directory'}]){
  await assert.rejects(dispatch(malformed),/COMMUNITY_INVALID/);
 }
 for(const [id,rev] of [[actor,revision],[admin,adminRev]]){
  const need=await call(opt,id,rev,false);
  assert.equal(need.staffSetup,true);
  assert.equal(need.role,null);
  assert.equal((await call(opt,id,rev,true)).staffSetup,false);
  assert.equal((await call({operation:'self'},id,rev,false)).role,null);
 }
 assert.equal((await call(opt,target,'0',false)).staffSetup,false);
 const first=await call(directory('pAgE_'));
 assert.equal(first.items.length,25);
 assert.equal(first.next,'page_124');
 const second=await call(directory('page_',first.next));
 assert.equal(second.items.length,25);
 assert.equal(second.next,null);
 assert.equal(second.items.at(-1).status,'banned');
 assert.equal(new Set([...first.items,...second.items].map(x=>x.accountId)).size,50);
 assert.deepEqual(await call(directory(hidden)),{items:[],next:null});
 assert.deepEqual(await call(directory('ge_126')),{items:[second.items[1]],next:null});
 const targetRow=async()=>(await call(directory(target))).items[0];
 assert.deepEqual(await targetRow(),second.items[1]);
 const badge={operation:'badge',badge:'developer',action:'award',requestId:uuid(),accountId:target,revision:'0',reason:'Fixture'};
 await assert.rejects(call(badge),/ADMIN_REQUIRED/);
 await call(badge,admin,adminRev);
 assert.deepEqual((await targetRow()).badges,['developer']);
 const appointment={operation:'govern',action:'appoint_moderator',accountId:target,requestId:uuid(),revision:'0',reason:'Fixture'};
 await assert.rejects(call(appointment),/ADMIN_REQUIRED/);
 await call(appointment,admin,adminRev);
 assert.equal((await targetRow()).role,'moderator');
 assert.equal((await call(opt,target,'1',false)).staffSetup,true);
 await call({...appointment,action:'revoke_moderator',revision:'1',requestId:uuid()},admin,adminRev);
 await assert.rejects(call(directory(),target,'2'),/STAFF_REQUIRED/);
 assert.equal((await call(opt,target,'2',false)).staffSetup,false);
 assert.equal(await one("SELECT count(*)::int FROM erafield_private.community_receipts WHERE operation IN ('directory','self')"),0);
});
