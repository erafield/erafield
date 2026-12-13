import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { normalizeUsername } from '../contracts/identity.mjs';
let db;
const schema='erafield_private';
const migration=await readFile(new URL('../database/001_identity.sql',import.meta.url),'utf8');
const run=(sql,params=[])=>db.query(sql,params);
const reject=(sql,params,code,message)=>assert.rejects(run(sql,params),e=>e.code===code&&(!message||e.message===message));
async function account(name){
  return (await run('INSERT INTO erafield_private.accounts(username) VALUES ($1) RETURNING account_id,username,username_key,username_changed_at,role,status',[name])).rows[0];
}
before(async()=>{
  db=new PGlite();
  await db.exec('CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;');
  await db.exec(migration);
  console.log('SQL_ENGINE', (await run('SELECT version() AS version')).rows[0].version);
});
after(async()=>{if(db)await db.close();});
test('migration creates private tables, enables RLS, and grants no client privileges',async()=>{
  const result=await run("SELECT relname,relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1 AND c.relkind='r' ORDER BY relname",[schema]);
  assert.deepEqual(result.rows,[{relname:'accounts',relrowsecurity:true},{relname:'identity_bindings',relrowsecurity:true}]);
  for(const role of ['anon','authenticated','service_role']){
    const r=(await run("SELECT has_schema_privilege($1,$2,'USAGE') AS usage, has_table_privilege($1,$3,'SELECT') AS read, has_function_privilege($1,$4,'EXECUTE') AS execute",[role,schema,schema+'.accounts',schema+'.guard_account_identity()'])).rows[0];
    assert.deepEqual(r,{usage:false,read:false,execute:false});
  }
});
test('account default identity, role, status and canonical username',async()=>{
  const a=await account('Creator_01');
  assert.match(a.account_id,/^[0-9a-f-]{36}$/);
  assert.equal(a.username_key,normalizeUsername(a.username).key);
  assert.equal(a.username_changed_at,null);
  assert.equal(a.role,'player');assert.equal(a.status,'active');
});
test('database rejects case-insensitive collisions',async()=>{
  await account('Unique_One');
  await reject('INSERT INTO erafield_private.accounts(username) VALUES ($1)',['UNIQUE_ONE'],'23505');
});
test('database username policy agrees with JavaScript across invalid samples',async()=>{
  for(const name of ['ab','a'.repeat(25),' user','user ','foo-bar','foo.bar','_foo','foo_','föö','foo\n','ADMIN','ErAfIeLd','Support','Moderator','official']){
    assert.throws(()=>normalizeUsername(name));
    await reject('INSERT INTO erafield_private.accounts(username) VALUES ($1)',[name],'23514');
  }
});
test('initial roles, status, restriction and rename timestamp cannot be supplied',async()=>{
  for(const [col,expr] of [['role',"'administrator'"],['status',"'banned'"],['publishing_restricted_until','now()'],['username_changed_at','now()']]){
    await reject('INSERT INTO erafield_private.accounts(username,'+col+") VALUES ('InvalidInitial',"+expr+')',[],'23514');
  }
});
test('first rename preserves UUID, assigns database timestamp, and blocks second rename',async()=>{
  const a=await account('Original_01');
  const r=(await run("UPDATE erafield_private.accounts SET username='Renamed_01' WHERE account_id=$1 RETURNING account_id,username_key,username_changed_at",[a.account_id])).rows[0];
  assert.equal(r.account_id,a.account_id);assert.equal(r.username_key,'renamed_01');assert.ok(r.username_changed_at);
  await reject("UPDATE erafield_private.accounts SET username='Second_01' WHERE account_id=$1",[a.account_id],'23514','USERNAME_COOLDOWN');
  const actual=(await run('SELECT username FROM erafield_private.accounts WHERE account_id=$1',[a.account_id])).rows[0];
  assert.equal(actual.username,'Renamed_01');
});
test('case-only rename consumes cooldown; unchanged name preserves timestamp',async()=>{
  const a=await account('Case_Example');
  const first=(await run("UPDATE erafield_private.accounts SET username='CASE_EXAMPLE' WHERE account_id=$1 RETURNING username_changed_at",[a.account_id])).rows[0];
  const next=(await run("UPDATE erafield_private.accounts SET username='CASE_EXAMPLE' WHERE account_id=$1 RETURNING username_changed_at",[a.account_id])).rows[0];
  assert.deepEqual(next,first);
  await reject("UPDATE erafield_private.accounts SET username='Case_Example' WHERE account_id=$1",[a.account_id],'23514','USERNAME_COOLDOWN');
});
test('aged rename timestamp permits a later change (privileged synthetic fixture only)',async()=>{
  const a=await account('Aged_Original');
  // Simulate historical state with migration-owner fixture privileges only.
  // Never run this bypass in production or grant it to a runtime role.
  await db.exec('ALTER TABLE erafield_private.accounts DISABLE TRIGGER account_identity_guard');
  try{await run("UPDATE erafield_private.accounts SET username_changed_at=clock_timestamp()-interval '721 hours' WHERE account_id=$1",[a.account_id]);}
  finally{await db.exec('ALTER TABLE erafield_private.accounts ENABLE TRIGGER account_identity_guard');}
  const r=(await run("UPDATE erafield_private.accounts SET username='Aged_Renamed' WHERE account_id=$1 RETURNING username",[a.account_id])).rows[0];
  assert.equal(r.username,'Aged_Renamed');
});
test('identity and cooldown timestamp cannot be rewritten through ordinary SQL',async()=>{
  const a=await account('Immutable_01');
  await reject('UPDATE erafield_private.accounts SET account_id=gen_random_uuid() WHERE account_id=$1',[a.account_id],'23514','IMMUTABLE_ACCOUNT_IDENTITY');
  await reject("UPDATE erafield_private.accounts SET created_at=created_at-interval '1 hour' WHERE account_id=$1",[a.account_id],'23514','IMMUTABLE_ACCOUNT_IDENTITY');
  await reject('UPDATE erafield_private.accounts SET username_changed_at=clock_timestamp() WHERE account_id=$1',[a.account_id],'23514','RENAME_TIMESTAMP_SERVER_OWNED');
});
test('inactive account cannot rename',async()=>{
  const a=await account('Inactive_01');
  await run("UPDATE erafield_private.accounts SET status='banned' WHERE account_id=$1",[a.account_id]);
  await reject("UPDATE erafield_private.accounts SET username='Banned_Rename' WHERE account_id=$1",[a.account_id],'23514','ACCOUNT_INACTIVE');
});
test('failed rename collision does not consume cooldown',async()=>{
  const a=await account('Collision_From');await account('Collision_To');
  await reject("UPDATE erafield_private.accounts SET username='collision_to' WHERE account_id=$1",[a.account_id],'23505');
  const r=(await run("UPDATE erafield_private.accounts SET username='Collision_New' WHERE account_id=$1 RETURNING username",[a.account_id])).rows[0];
  assert.equal(r.username,'Collision_New');
});
test('identity bindings are issuer-scoped unique and cannot be reassigned',async()=>{
  const a=await account('Binding_One'),b=await account('Binding_Two');
  const sql='INSERT INTO erafield_private.identity_bindings(issuer,provider_subject,account_id) VALUES ($1,$2,$3)';
  await run(sql,['https://issuer.example.invalid','sub-1',a.account_id]);
  await reject(sql,['https://issuer.example.invalid','sub-1',b.account_id],'23505');
  await run(sql,['https://other.example.invalid','sub-1',b.account_id]);
  await reject("UPDATE erafield_private.identity_bindings SET account_id=$1 WHERE issuer='https://issuer.example.invalid' AND provider_subject='sub-1'",[b.account_id],'23514','IMMUTABLE_IDENTITY_BINDING');
  // PostgreSQL 19/PGlite reports restrict_violation (23001); older engines
  // may report foreign_key_violation (23503). Require the exact FK in both cases.
  await assert.rejects(run('DELETE FROM erafield_private.accounts WHERE account_id=$1',[a.account_id]),e=>['23001','23503'].includes(e.code)&&e.constraint==='identity_bindings_account_id_fkey');
  assert.equal((await run('SELECT account_id FROM erafield_private.accounts WHERE account_id=$1',[a.account_id])).rows.length,1);
});
test('binding requires existing account and valid opaque identifiers',async()=>{
  const a=await account('Binding_Three');
  const sql='INSERT INTO erafield_private.identity_bindings(issuer,provider_subject,account_id) VALUES ($1,$2,$3)';
  await reject(sql,['issuer','subject','10000000-0000-4000-8000-000000000001'],'23503');
  for(const [issuer,subject] of [['','subject'],['issuer',''],[' issuer','subject'],['issuer','subject\n']])await reject(sql,[issuer,subject,a.account_id],'23514');
});
test('transaction rollback removes account when binding collision aborts onboarding',async()=>{
  const a=await account('Existing_Binding');
  await run("INSERT INTO erafield_private.identity_bindings(issuer,provider_subject,account_id) VALUES ('issuer','collision',$1)",[a.account_id]);
  await assert.rejects(db.transaction(async tx=>{
    const created=(await tx.query("INSERT INTO erafield_private.accounts(username) VALUES ('Rollback_User') RETURNING account_id")).rows[0];
    await tx.query("INSERT INTO erafield_private.identity_bindings(issuer,provider_subject,account_id) VALUES ('issuer','collision',$1)",[created.account_id]);
  }),e=>e.code==='23505');
  assert.equal((await run("SELECT count(*)::int AS n FROM erafield_private.accounts WHERE username_key='rollback_user'")).rows[0].n,0);
});
test('client SQL access denied, even for BYPASSRLS role with no grants',async()=>{
  for(const role of ['anon','authenticated','service_role']){
    await db.exec('SET ROLE '+role);
    try{await reject('SELECT * FROM erafield_private.accounts',[],'42501');}
    finally{await db.exec('RESET ROLE');}
  }
});
test('RLS default deny even if ordinary role receives accidental read grant',async()=>{
  await db.exec('GRANT USAGE ON SCHEMA erafield_private TO authenticated; GRANT SELECT ON erafield_private.accounts TO authenticated; SET ROLE authenticated;');
  try{assert.deepEqual((await run('SELECT account_id FROM erafield_private.accounts')).rows,[]);}
  finally{await db.exec('RESET ROLE; REVOKE SELECT ON erafield_private.accounts FROM authenticated; REVOKE USAGE ON SCHEMA erafield_private FROM authenticated;');}
});

test('client roles cannot insert accounts or read bindings',async()=>{
  for(const role of ['anon','authenticated','service_role']){
    await db.exec('SET ROLE '+role);
    try{
      await reject("INSERT INTO erafield_private.accounts(username) VALUES ('Forged_User')",[],'42501');
      await reject('SELECT * FROM erafield_private.identity_bindings',[],'42501');
    }finally{await db.exec('RESET ROLE');}
  }
});
test('ordinary role with accidental table write grant remains blocked by RLS',async()=>{
  await db.exec('GRANT USAGE ON SCHEMA erafield_private TO authenticated; GRANT INSERT ON erafield_private.accounts TO authenticated; SET ROLE authenticated;');
  try{await reject("INSERT INTO erafield_private.accounts(username) VALUES ('Forged_RLS')",[],'42501');}
  finally{await db.exec('RESET ROLE; REVOKE INSERT ON erafield_private.accounts FROM authenticated; REVOKE USAGE ON SCHEMA erafield_private FROM authenticated;');}
  assert.equal((await run("SELECT count(*)::int AS n FROM erafield_private.accounts WHERE username_key='forged_rls'")).rows[0].n,0);
});
test('username update failure leaves identity binding and original name intact',async()=>{
  const a=await account('Atomic_Original');await account('Atomic_Taken');
  await run("INSERT INTO erafield_private.identity_bindings(issuer,provider_subject,account_id) VALUES ('issuer','atomic-user',$1)",[a.account_id]);
  await reject("UPDATE erafield_private.accounts SET username='ATOMIC_TAKEN' WHERE account_id=$1",[a.account_id],'23505');
  const r=(await run("SELECT a.account_id,a.username,a.username_changed_at FROM erafield_private.accounts a JOIN erafield_private.identity_bindings b USING(account_id) WHERE b.issuer='issuer' AND b.provider_subject='atomic-user'")).rows[0];
  assert.deepEqual(r,{account_id:a.account_id,username:'Atomic_Original',username_changed_at:null});
});
