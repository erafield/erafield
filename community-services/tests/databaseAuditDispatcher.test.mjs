import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {createAuditDispatcher,buildAuditMessage,classifyAuditResponse} from '../contracts/auditDispatcher.mjs';
let db,seq=0,admin,held;
const h='a'.repeat(64),routes={'moderation-logs':'100000000000000001','staff-logs':'100000000000000002','publication-logs':'100000000000000003','editorial-logs':'100000000000000004'};
const q=(sql,p=[])=>db.query(sql,p),one=async(sql,p=[])=>(await q(sql,p)).rows[0];
async function account(role='player'){
 const a=(await one('INSERT INTO erafield_private.accounts(username) VALUES($1) RETURNING account_id',['Dispatcher_'+(++seq)])).account_id;
 if(role!=='player'){
  await q('UPDATE erafield_private.accounts SET role=$1 WHERE account_id=$2',[role,a]);
  await q('SELECT erafield_private.record_staff_discord_observation($1,$2,$3,true,$4)',[a,String(920000000000000000n+BigInt(seq)),randomUUID(),h]);
 }return a;
}
async function event(){
 const a=await account();
 return (await one("SELECT erafield_private.apply_account_governance($1,$2,$3,'restrict_publishing','player','active',NULL,0,7,'SECRET REASON') AS id",[admin,randomUUID(),a])).id;
}
const claim=()=>one('SELECT * FROM erafield_private.claim_community_dispatch()');
const read=(e,l)=>one('SELECT * FROM erafield_private.read_community_dispatch($1,$2)',[e,l]);
const finish=async(e,l,o,id=null,delay=null)=>(await one('SELECT erafield_private.finish_community_dispatch($1,$2,$3,$4,$5) AS outcome',[e,l,o,id,delay])).outcome;
const repo={claim,read,finish};
const job=e=>one('SELECT * FROM erafield_private.moderation_delivery_jobs WHERE event_id=$1',[e]);
const gate=()=>one('SELECT enabled,paused_until FROM erafield_private.community_dispatch_gate');
const enable=()=>q("UPDATE erafield_private.community_dispatch_gate SET enabled=true,paused_until='-infinity' WHERE singleton"); // disposable fixture ONLY
const success=async x=>({status:200,id:'123456789012345678',channelId:x.channelId});
const dispatch=(send=success,timeoutMs=10000,repository=repo)=>createAuditDispatcher({repository,send,routes,timeoutMs});
const deny=(promise,message)=>assert.rejects(promise,e=>e.code==='23514'&&e.message===message);
before(async()=>{
 db=new PGlite();await db.exec('CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;');
 const dir=new URL('../database/',import.meta.url),names=(await readdir(dir)).filter(n=>/^\d{3}_.*\.sql$/.test(n)).sort();
 for(const n of names.filter(n=>Number(n.slice(0,3))<=18))await db.exec(await readFile(new URL(n,dir),'utf8'));
 console.log('SQL_ENGINE',(await one('SELECT version() AS version')).version);
 admin=await account('administrator');held=await event();
 for(const n of names.filter(n=>Number(n.slice(0,3))>=19))await db.exec(await readFile(new URL(n,dir),'utf8'));
});
after(async()=>{if(db)await db.close();});
test('default disabled, historical queue held and not mutated; new event dispatched only after synthetic enable',async()=>{
 const e=await event();assert.equal((await gate()).enabled,false);assert.equal(await claim(),undefined);
 assert.ok(await one('SELECT * FROM erafield_private.community_dispatch_holds WHERE event_id=$1',[held]));
 await enable();let sent=0;
 const run=dispatch(async x=>{sent++;assert.equal(x.channelKey,'moderation-logs');assert.equal(x.channelId,routes['moderation-logs']);assert.equal(x.wait,true);assert.deepEqual(x.body.allowed_mentions,{parse:[]});assert.ok(!x.body.content.includes('SECRET'));assert.ok(x.body.content.includes(e));return success(x);});
 assert.deepEqual(await run(),{state:'delivered',eventId:e,retrySeconds:null});assert.equal(sent,1);
 assert.equal((await job(e)).state,'delivered');assert.equal((await job(held)).state,'pending');assert.deepEqual(await run(),{state:'idle'});
});
test('rate limit honors fractional Retry-After rounded up, blocks all routes and preserves original retry on replay',async()=>{
 const e=await event(),other=await event();
 const run=dispatch(async()=>({status:429,retryAfterSeconds:90.1}));
 const r=await run();assert.equal(r.eventId,e);assert.equal(r.state,'retryable');assert.equal(r.retrySeconds,91);
 const g=await gate(),j=await job(e);assert.equal(j.state,'pending');assert.ok(new Date(g.paused_until).getTime()-Date.now()>88000);assert.ok(new Date(j.available_at)>=new Date(g.paused_until));assert.equal(await claim(),undefined);assert.equal((await job(other)).attempts,0);
 const l=(await one('SELECT lease_id FROM erafield_private.moderation_delivery_attempts WHERE event_id=$1',[e])).lease_id;
 assert.equal(await finish(e,l,'retryable',null,91),'retryable');assert.deepEqual(await gate(),g);assert.deepEqual(await job(e),j);
 await deny(finish(e,l,'retryable',null,92),'DISPATCH_RESULT_CONFLICT');
 // disposable clock simulation; no real waiting, then drain other and retry.
 await enable();await q("UPDATE erafield_private.moderation_delivery_jobs SET available_at=clock_timestamp()-interval '1 second' WHERE event_id=$1",[e]);
 const ok=dispatch();await ok();await ok();assert.equal((await job(e)).state,'delivered');assert.equal((await job(other)).state,'delivered');
});
test('one active claim globally; invalid lease or retry delay denied; exact success replay',async()=>{
 const e=await event(),other=await event(),l=await claim();assert.equal(l.event_id,e);assert.equal(await claim(),undefined);
 await deny(read(e,randomUUID()),'DISPATCH_NOT_AUTHORIZED');
 await deny(finish(e,randomUUID(),'delivered','123456789012345678'),'DISPATCH_LEASE_INVALID');
 await deny(finish(e,l.lease_id,'retryable',null,0),'INVALID_DISPATCH_RETRY_DELAY');
 await deny(finish(e,l.lease_id,'delivered','123456789012345678',1),'INVALID_DISPATCH_RETRY_DELAY');
 assert.equal(await finish(e,l.lease_id,'delivered','123456789012345678'),'delivered');
 assert.equal(await finish(e,l.lease_id,'delivered','123456789012345678'),'delivered');
 await deny(finish(e,l.lease_id,'delivered','123456789012345679'),'DISPATCH_RESULT_CONFLICT');
 assert.equal((await dispatch()()).eventId,other);
});
test('ambiguous 5xx halts gate, does not automatically retry; permanent error also halts',async()=>{
 for(const [status,state] of [[503,'uncertain'],[403,'permanent_failure']]){
  await enable();const e=await event();let sent=0;const run=dispatch(async()=>{sent++;return {status};});
  assert.equal((await run()).state,state);assert.equal((await gate()).enabled,false);assert.deepEqual(await run(),{state:'idle'});assert.equal(sent,1);
  assert.equal((await job(e)).state,state==='permanent_failure'?'dead_letter':state);
 }
});
test('timeout aborts signal and quarantines outcome; no retry or leaked error',async()=>{
 await enable();const e=await event();let aborted=false;
 const run=dispatch(({signal})=>new Promise(()=>{signal.addEventListener('abort',()=>{aborted=true;},{once:true});}),5);
 assert.equal((await run()).state,'uncertain');assert.equal(aborted,true);assert.equal((await job(e)).state,'uncertain');assert.equal((await gate()).enabled,false);
});
test('expired lease quarantines and disables gate, no second send',async()=>{
 await enable();const e=await event(),l=await claim();assert.equal(l.event_id,e);
 await q("UPDATE erafield_private.moderation_delivery_jobs SET lease_until=clock_timestamp()-interval '1 second' WHERE event_id=$1",[e]);
 assert.equal(await claim(),undefined);assert.equal((await gate()).enabled,false);assert.equal((await job(e)).state,'uncertain');
 await deny(finish(e,l.lease_id,'delivered','123456789012345678'),'DISPATCH_LEASE_ALREADY_SETTLED');
});
test('failed acknowledgement stops local dispatcher; DB lease prevents another claim',async()=>{
 await enable();const e=await event();let sends=0;
 const run=dispatch(async x=>{sends++;return success(x);},10000,{...repo,finish:async()=>{throw Error('SECRET');}});
 await assert.rejects(run(),{message:'DISPATCH_ACK_UNCONFIRMED'});await assert.rejects(run(),{message:'DISPATCH_REVIEW_REQUIRED'});
 assert.equal(sends,1);assert.equal((await job(e)).state,'leased');assert.equal(await claim(),undefined);
});
test('strict message allowlist and fixed route mapping; no arbitrary prose, mentions or destinations',()=>{
 const p={event_id:randomUUID(),channel_key:'editorial-logs',event_kind:'featured-editorial',target_kind:'scenario',target_id:randomUUID(),version_id:randomUUID(),action:'scheduled',recorded_at:new Date()};
 assert.deepEqual(buildAuditMessage(p).allowed_mentions,{parse:[]});
 for(const change of [{action:'@everyone'},{channel_key:'https://example.invalid'},{channel_key:'staff-logs'},{target_id:p.target_id+'\n'},{version_id:null},{reason:'SECRET'},{recorded_at:'not a date'}])assert.throws(()=>buildAuditMessage({...p,...change}),/INVALID_AUDIT/);
 assert.throws(()=>createAuditDispatcher({repository:repo,send:success,routes:{...routes,'staff-logs':routes['moderation-logs']}}),/INVALID_AUDIT_ROUTES/);
});
test('only confirmed matching channel message succeeds, valid 429 retryable, malformed/unknown ambiguous',()=>{
 const c=routes['staff-logs'];
 assert.equal(classifyAuditResponse({status:200,id:'123456789012345678',channelId:c},c).outcome,'delivered');
 for(const x of [{status:204},{status:200,id:'123456789012345678',channelId:routes['moderation-logs']},{status:200,id:'123456789012345678\n',channelId:c},{status:200,id:'99999999999999999999',channelId:c},{status:429,retryAfterSeconds:0},{status:429,retryAfterSeconds:86401},{status:429,retryAfterSeconds:'5'},{status:500},{status:302},null])assert.equal(classifyAuditResponse(x,c).outcome,'uncertain');
 assert.equal(classifyAuditResponse({status:429,retryAfterSeconds:.1},c).retrySeconds,1);
 assert.equal(classifyAuditResponse({status:404},c).outcome,'permanent_failure');
});
test('gate and claim/finish functions ungranted to client/service roles',async()=>{
 for(const role of ['anon','authenticated','service_role']){
  for(const name of ['community_dispatch_gate','community_dispatch_holds','community_dispatch_claims','community_dispatch_results'])assert.equal((await one("SELECT has_table_privilege($1,$2,'SELECT') AS allowed",[role,'erafield_private.'+name])).allowed,false);
  for(const name of ['claim_community_dispatch()','read_community_dispatch(uuid,uuid)','finish_community_dispatch(uuid,uuid,text,text,integer)'])assert.equal((await one("SELECT has_function_privilege($1,$2,'EXECUTE') AS allowed",[role,'erafield_private.'+name])).allowed,false);
 }
});
