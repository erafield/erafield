import test from 'node:test';
import assert from 'node:assert/strict';
import {createPostgresPoolAdapter} from '../api/postgresPoolAdapter.mjs';
function fixture(handler=async()=>({rows:[]})){
 const events=[];let next=0;
 const pool={async connect(){const id=++next;events.push([id,'connect']);return {
  async query(sql,args){events.push([id,sql,args]);if(sql.startsWith('BEGIN')||sql.startsWith('SET LOCAL')||sql==='ROLLBACK')return {rows:[],command:sql.split(' ')[0]};if(sql==='COMMIT')return handler(sql,args,id);return handler(sql,args,id);},
  release(destroy){events.push([id,'release',destroy]);}
 };}};
 const db=createPostgresPoolAdapter(pool);
 return {db,events};
}
const normal=async(sql)=>({rows:[],command:sql==='COMMIT'?'COMMIT':'SELECT'});
test('queries stay on one checked-out connection through commit and release',async()=>{
 const {db,events}=fixture(normal);
 assert.equal(await db.transaction(async tx=>{await tx.query('SELECT $1',[1]);await tx.query('SELECT $1',[2]);return 42;}),42);
 assert.equal(events.every(e=>e[0]===1),true);
 assert.deepEqual(events.map(e=>e[1].split(' ')[0]),['connect','BEGIN','SELECT','SELECT','COMMIT','release']);
 assert.deepEqual(events.at(-1),[1,'release',false]);
});
test('single queries use the same bounded transaction; separate calls get separate checkouts',async()=>{
 const {db,events}=fixture(normal);await Promise.all([db.query('SELECT 1'),db.query('SELECT 2')]);
 assert.equal(events.filter(x=>x[1]==='connect').length,2);
 for(const id of [1,2])assert.deepEqual(events.filter(x=>x[0]===id).map(x=>x[1].split(' ')[0]),['connect','BEGIN','SELECT','COMMIT','release']);
});
test('SQL error retains its native identity and rolls back',async()=>{
 const error=Object.assign(Error('USERNAME_COOLDOWN'),{code:'23514'});
 const {db,events}=fixture(async()=>{throw error;});
 await assert.rejects(db.transaction(tx=>tx.query('UPDATE x')),e=>e===error);
 assert.deepEqual(events.slice(-2).map(x=>x.slice(1)),[['ROLLBACK',undefined],['release',false]]);
});
test('caught SQL error cannot silently commit an aborted transaction',async()=>{
 const error=Error('failed SQL');const {db,events}=fixture(async()=>{throw error;});
 await assert.rejects(db.transaction(async tx=>{try{await tx.query('SELECT x');}catch{}return 'false success';}),e=>e===error);
 assert.equal(events.some(x=>x[1]==='COMMIT'),false);
});
test('callback failure rolls back; stale transaction handle cannot query',async()=>{
 const {db,events}=fixture(normal);let saved;
 await assert.rejects(db.transaction(async tx=>{saved=tx;await tx.query('SELECT 1');throw Error('callback');}),/callback/);
 await assert.rejects(saved.query('SELECT 2'),/TRANSACTION_CLOSED/);
 assert.equal(events.some(x=>x[1]==='SELECT 2'),false);
});
test('uncertain commit destroys connection without retry',async()=>{
 const {db,events}=fixture(async sql=>{if(sql==='COMMIT')throw Error('connection lost');return {rows:[]};});
 await assert.rejects(db.transaction(tx=>tx.query('SELECT 1')),/connection lost/);
 assert.equal(events.filter(x=>x[1]==='COMMIT').length,1);
 assert.deepEqual(events.at(-1),[1,'release',true]);
});
test('COMMIT command reporting ROLLBACK cannot be reported as success',async()=>{
 const {db,events}=fixture(async()=>({rows:[],command:'ROLLBACK'}));
 await assert.rejects(db.transaction(async()=>42),/TRANSACTION_NOT_COMMITTED/);
 assert.deepEqual(events.at(-1),[1,'release',true]);
});
test('rollback failure discards checkout and preserves original error',async()=>{
 const failure=Error('original');let released;
 const db=createPostgresPoolAdapter({async connect(){return {async query(sql){if(sql==='ROLLBACK')throw Error('lost');return {rows:[]};},release(v){released=v;}};}});
 await assert.rejects(db.transaction(async()=>{throw failure;}),e=>e===failure);assert.equal(released,true);
});
test('BEGIN failure discards checkout',async()=>{
 let released;const db=createPostgresPoolAdapter({async connect(){return {async query(){throw Error('lost');},release(v){released=v;}};}});
 await assert.rejects(db.query('SELECT 1'),/lost/);assert.equal(released,true);
});
test('parallel query poisons transaction even if caller catches rejection',async()=>{
 let finish;const {db,events}=fixture(sql=>sql==='SELECT slow'?new Promise(r=>{finish=r;}):normal(sql));
 await assert.rejects(db.transaction(async tx=>{const p=tx.query('SELECT slow');await assert.rejects(tx.query('SELECT other'),/CONCURRENT_TRANSACTION_QUERY/);finish({rows:[]});await p;}),/CONCURRENT_TRANSACTION_QUERY/);
 assert.equal(events.some(x=>x[1]==='SELECT other'||x[1]==='COMMIT'),false);
});
test('unawaited in-flight query prevents commit and is drained before release',async()=>{
 const {db,events}=fixture(async sql=>{if(sql==='SELECT slow')await new Promise(r=>setImmediate(r));return normal(sql);});
 await assert.rejects(db.transaction(async tx=>{void tx.query('SELECT slow');}),/UNAWAITED_TRANSACTION_QUERY/);
 assert.equal(events.some(x=>x[1]==='COMMIT'),false);
});
test('invalid input fails closed',async()=>{
 assert.throws(()=>createPostgresPoolAdapter(null),/INVALID_POSTGRES_POOL/);const {db,events}=fixture(normal);
 await assert.rejects(db.transaction(null),/INVALID_TRANSACTION_CALLBACK/);
 await assert.rejects(db.query('',[]),/INVALID_TRUSTED_QUERY/);
 assert.equal(events.some(x=>x[1]==='COMMIT'),false);
});

test('abandoned failed query is drained without an unhandled rejection or commit',async()=>{
 const failure=Object.assign(Error('failed SQL'),{code:'23505'});
 const {db,events}=fixture(async sql=>{if(sql==='SELECT slow'){await new Promise(r=>setImmediate(r));throw failure;}return normal(sql);});
 await assert.rejects(db.transaction(async tx=>{void tx.query('SELECT slow');}),/UNAWAITED_TRANSACTION_QUERY/);
 assert.equal(events.some(x=>x[1]==='COMMIT'),false);
});
test('timeout configuration failure destroys the checkout instead of running the callback',async()=>{
 let ran=false;const events=[];const error=Error('set failure');
 const db=createPostgresPoolAdapter({async connect(){return {async query(sql){events.push(sql);if(sql.includes('SET LOCAL statement_timeout'))throw error;return {rows:[]};},release(d){events.push(d);}};}});
 await assert.rejects(db.transaction(async()=>{ran=true;}),e=>e===error);
 assert.equal(ran,false);assert.equal(events.length,2);assert.equal(events.at(-1),true);
});
test('guarded reads and production bridges require four round trips, including guard and commit',async()=>{
 for(const mode of ['reader','bridge','dependency']){
  const events=[];
  const pool={async connect(){return {async query(sql){events.push(sql);return normal(sql);},release(d){assert.equal(d,false);}};}};
  const db=createPostgresPoolAdapter(pool,mode);
  await db.transaction(async tx=>{await tx.query('SELECT guard');await tx.query('SELECT data');});
  assert.equal(events.length,4);
  assert.deepEqual(events.slice(1),['SELECT guard','SELECT data','COMMIT']);
  assert.match(events[0],/SET LOCAL statement_timeout = '15s'; SET LOCAL lock_timeout = '5s'; SET LOCAL idle_in_transaction_session_timeout = '20s'; SET LOCAL search_path = pg_catalog, pg_temp$/);
  assert.equal(events[0].includes('READ ONLY'),mode!=='bridge');
  assert.equal(events[0].includes('REPEATABLE READ'),mode==='dependency');
  assert.throws(()=>createPostgresPoolAdapter(pool,'other'),/INVALID_TRANSACTION_MODE/);
 }
});
test('malformed driver query result fails closed',async()=>{
 const {db,events}=fixture(async()=>({command:'SELECT'}));
 await assert.rejects(db.query('SELECT 1'),/INVALID_QUERY_RESULT/);
 assert.equal(events.some(x=>x[1]==='COMMIT'),false);
});
