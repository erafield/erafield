import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {createClient} from '@supabase/supabase-js';
import {readFile,readdir,mkdtemp,rm,writeFile,link,unlink,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID as uid,createHash} from 'node:crypto';
import {previewErasure,executeErasure,verifyErasure} from '../admin/accountErasure.mjs';

const db = new PGlite(), users = new Set(), deletions = [];
const query = async (s,args=[]) => (await db.query(s,args)).rows;
const one = async (...args) => (await query(...args))[0];
const sql = name => readFile(new URL('../database/'+name+'.sql',import.meta.url),'utf8');
const sha = value => createHash('sha256').update(value).digest('hex');
const h = 'a'.repeat(64), origin = 'https://fixture.supabase.co', issuer = origin+'/auth/v1';
let root, fault;
const supabase = createClient(origin,'fixture-only',{
  auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
  global:{fetch:async(url,init)=>{
    assert.equal(new URL(url).origin,origin);
    const id = new URL(url).pathname.split('/').at(-1);
    assert.equal(url,issuer+'/admin/users/'+id);
    if (init.method==='DELETE') {
      assert.strictEqual(JSON.parse(init.body).should_soft_delete,false);
      assert.ok(users.has(id));
      deletions.push(id);
      if (fault==='unavailable') return Response.json({code:'temporarily_unavailable'},{status:503});
      if (fault==='still-present') return Response.json({id});
      users.delete(id);
      if (fault==='lost') return Response.json({code:'unavailable'},{status:503});
      return Response.json({id});
    }
    assert.equal(init.method,'GET');
    if (users.has(id)) return Response.json({id});
    return Response.json({code:fault==='ambiguous'?'unknown':'user_not_found',message:'Missing'},
      {status:404,headers:{'X-Supabase-Api-Version':'2024-01-01'}});
  }}
});
before(async()=>{
  root = await realpath(await mkdtemp(join(tmpdir(),'erafield-erasure-test-')));
  await db.exec(`CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE ROLE erafield_migration_owner NOLOGIN NOINHERIT NOBYPASSRLS;
    GRANT erafield_migration_owner TO postgres WITH INHERIT FALSE,SET TRUE;
    GRANT CREATE ON DATABASE postgres TO erafield_migration_owner;
    SET ROLE erafield_migration_owner;
    ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;`);
  for(const name of (await readdir(new URL('../database/',import.meta.url))).sort()) {
    if (/^\d{3}_.*\.sql$/.test(name)) await db.exec(await sql(name.slice(0,-4)));
  }
  await db.exec('RESET ROLE; REVOKE CREATE ON DATABASE postgres FROM erafield_migration_owner;');
  const fixture = await readFile(new URL('./sessionReaderAccess.test.mjs',import.meta.url),'utf8');
  const shape = fixture.match(/await db\.exec\(("(?:[^"\\]|\\.)*CREATE SCHEMA auth;(?:[^"\\]|\\.)*")\);/);
  assert.ok(shape);
  await db.exec(JSON.parse(shape[1]));
  await db.exec('CREATE TABLE auth.identities(user_id uuid REFERENCES auth.users(id),provider text); ALTER TABLE auth.identities ENABLE ROW LEVEL SECURITY;');
  for (const name of ['catalogue_reader','session_reader','runtime_reader_roles','social_writer',
    'production_identity','account_management','social_writer_versioned_upgrade','workshop_lifecycle',
    'session_control','session_recovery','account_erasure']) {
    await db.exec(await sql('access/'+name+'_candidate'));
  }
  // Existing authenticated ingress is unrelated to this private migration.
  // Load the shipped private flag functions, both upgrades and moderation DDL.
  const deploy = name => readFile(new URL('../deploy/'+name+'.sql',import.meta.url),'utf8');
  const flagSql = await deploy('flagPublishing');
  await db.exec('SET ROLE erafield_migration_owner;'+flagSql.slice(flagSql.indexOf('INSERT INTO'),
    flagSql.indexOf('REVOKE ALL'))+'RESET ROLE;');
  for (const name of ['flagDiscovery','flagCollections']) await db.exec(await deploy(name));
  await db.exec(await sql('access/community_content'));
});
after(async()=>{ await db.close(); if (root) await rm(root,{recursive:true,force:true}); });

async function player() {
  const subject=uid(),accountId=uid();
  await query('INSERT INTO erafield_private.accounts(account_id,username) VALUES($1,$2)',
    [accountId,'Q'+uid().slice(0,8)]);
  await query('INSERT INTO erafield_private.identity_bindings VALUES($1,$2,$3,now())',[issuer,subject,accountId]);
  users.add(subject);
  return {accountId,requestId:uid(),subject};
}
const context = () => ({db,supabase,privateRoot:root});
const profile = t => one('SELECT username,status FROM erafield_private.accounts WHERE account_id=$1',[t.accountId]);
const bound = t => one('SELECT account_id FROM erafield_private.identity_bindings WHERE account_id=$1',[t.accountId]);
const preview = t => previewErasure(context(),t);
const approve = (t,plan) => ({
  confirm:`ERASE ${t.accountId} FOR ${t.requestId}`,review:plan.review,verifiedAt:Date.now(),
  ownershipVerified:true,exportOffered:true,retentionReviewed:true,noHold:true,writersDrained:true,sessionsControlled:true
});
const execute = (t,a) => executeErasure(context(),t,a);
const verify = (t,a) => verifyErasure(context(),t,a.review);

async function save(t,campaign=uid(),base=null,commit=true) {
  const bytes = Buffer.from('synthetic-'+uid());
  const digest = sha(bytes);
  const {revision} = await one(`SELECT erafield_private.reserve_cloud_revision(
    $1,$2,$3,$4,$5,$6,1,'qa','embedded',null,null) AS revision`,
    [t.accountId,campaign,uid(),base,digest,bytes.length]);
  const file=join(root,`save-${t.accountId}-${campaign}-${revision}.zip`);
  await writeFile(file,bytes,{flag:'wx',mode:0o600});
  if (commit) {
    await query('SELECT erafield_private.finalize_cloud_revision($1,$2,$3,$4,$5,$5)',
      [t.accountId,revision,digest,bytes.length,h]);
    await query('SELECT erafield_private.record_cloud_presentation($1,$2,$3,$4,$5,null,null,null)',
      [t.accountId,revision,digest,bytes.length,'Synthetic Campaign']);
  }
  return {bytes,campaign,revision,file};
}

test('no client or runtime execution rights on the case table and completion function',async()=>{
  for (const role of ['anon','authenticated','service_role','erafield_social_login']) {
    const row=await one(`SELECT has_table_privilege($1,'erafield_private.account_erasure_cases',
      'SELECT,INSERT,UPDATE,DELETE') AS access,has_function_privilege($1,
      'erafield_private.settle_erasure_revision(uuid,uuid,uuid,text)','execute') AS run`,[role]);
    assert.deepEqual(row,{access:false,run:false});
  }
});

test('verified account without history can be removed entirely and retried',async()=>{
  const t=await player(), plan=await preview(t), approval=approve(t,plan);
  assert.equal(plan.profile,'remove');
  assert.equal((await profile(t)).status,'active');
  assert.ok(users.has(t.subject));
  const result=await execute(t,approval);
  assert.equal(result.profile,'removed');
  assert.equal(await profile(t),undefined);
  assert.equal(await bound(t),undefined);
  assert.equal(users.has(t.subject),false);
  assert.deepEqual(await execute(t,approval),result);
  assert.deepEqual(await verify(t,approval),result);
  assert.equal(deletions.filter(x=>x===t.subject).length,1);
  assert.ok(!JSON.stringify(result).includes(t.subject));
});

test('all backups, including past heads and previously queued revisions, are verified independently',async()=>{
  const t=await player(),other=await player(), foreign=await save(other);
  const a=await save(t),b=await save(t,a.campaign,a.revision),c=await save(t);
  await query('SELECT erafield_private.request_cloud_revision_deletion($1,$2,$3,true)',[t.accountId,a.revision,uid()]);
  const name=(await profile(t)).username;
  const plan=await preview(t), approval=approve(t,plan);
  assert.equal(plan.campaigns,2); assert.equal(plan.revisions,3);
  assert.equal(plan.profile,'disabled-pseudonym');
  const result=await execute(t,approval);
  assert.equal(result.verifiedAbsent,3);
  assert.equal((await profile(t)).status,'disabled');
  assert.match((await profile(t)).username,/^Closed_[0-9a-f]{16}$/);
  assert.notEqual((await profile(t)).username,name);
  for (const r of [a,b,c]) await assert.rejects(readFile(r.file),{code:'ENOENT'});
  assert.equal(await bound(t),undefined);
  assert.equal((await query('SELECT 1 FROM erafield_private.cloud_revision_presentations WHERE owner_id=$1',[t.accountId])).length,0);
  assert.equal((await query('SELECT 1 FROM erafield_private.cloud_reclamations WHERE owner_id=$1 AND completed_at IS NOT NULL AND absence_receipt_sha256 IS NOT NULL',[t.accountId])).length,3);
  assert.deepEqual(await readFile(foreign.file),foreign.bytes);
  assert.equal((await profile(other)).status,'active');
  assert.ok(users.has(other.subject));
  assert.deepEqual(await execute(t,approval),result);
  await writeFile(b.file,b.bytes,{mode:0o600});
  await assert.rejects(verify(t,approval),/STORAGE_MISMATCH/);
  assert.deepEqual(await readFile(b.file),b.bytes);
  await unlink(b.file);
  users.add(t.subject);
  await assert.rejects(verify(t,approval),/AUTH_RESTORED/);
  users.delete(t.subject);
  assert.deepEqual(await verify(t,approval),result);
});

test('wrong player, extra binding, missing approval and unreviewed save all stop before a write',async()=>{
  const t=await player(),other=await player(),plan=await preview(t),approval=approve(t,plan);
  await assert.rejects(preview({...t,subject:other.subject}),/IDENTITY_MISMATCH/);
  await assert.rejects(execute(other,approval),/APPROVAL_REQUIRED/);
  for (const patch of [{verifiedAt:0},{noHold:false},{confirm:'yes'},{ownershipVerified:false},
    {writersDrained:false},{retentionReviewed:false},{sessionsControlled:false},{exportOffered:false}]) {
    await assert.rejects(execute(t,{...approval,...patch}),/APPROVAL_REQUIRED/);
  }
  const r=await save(t);
  await assert.rejects(execute(t,approval),/STALE_PREVIEW/);
  await query('INSERT INTO erafield_private.identity_bindings VALUES ($1,$2,$3,now())',[issuer,uid(),t.accountId]);
  await assert.rejects(preview(t),/IDENTITY_MISMATCH/);
  assert.deepEqual(await readFile(r.file),r.bytes);
  assert.equal((await profile(t)).status,'active');
  assert.ok(users.has(t.subject));
  assert.ok(users.has(other.subject));
  await assert.rejects(verify(t,approval),/RECONCILIATION_REQUIRED/);
});

test('a provider outage after unlink leaves a disabled, bound, retryable case with no false receipts',async()=>{
  const t=await player(), r=await save(t), a=approve(t,await preview(t));
  fault='unavailable';
  try { await assert.rejects(execute(t,a),/AUTH_DELETE_UNVERIFIED/); } finally { fault=undefined; }
  assert.equal((await profile(t)).status,'disabled');
  assert.ok(await bound(t));
  assert.ok(users.has(t.subject));
  await assert.rejects(readFile(r.file),{code:'ENOENT'});
  assert.equal((await one('SELECT completed_at FROM erafield_private.cloud_reclamations WHERE revision_id=$1',[r.revision])).completed_at,null);
  await assert.rejects(verify(t,a),/RECONCILIATION_REQUIRED/);
  const wrong=await realpath(await mkdtemp(join(tmpdir(),'erafield-wrong-')));
  try {
    await assert.rejects(executeErasure({...context(),privateRoot:wrong},t,a),/STORAGE_MISMATCH/);
  } finally { await rm(wrong,{recursive:true}); }
  await assert.rejects(execute(t,{...a,review:'0'.repeat(64)}),/CASE_CONFLICT/);
  assert.equal((await execute(t,a)).verifiedAbsent,1);
});

test('lost Auth acknowledgement plus ambiguous 404 never counts as success',async()=>{
  const t=await player(), a=approve(t,await preview(t));
  try {
    fault='lost';
    await assert.rejects(execute(t,a),/AUTH_DELETE_UNVERIFIED/);
    assert.ok(!users.has(t.subject));
    fault='ambiguous';
    await assert.rejects(execute(t,a),/AUTH_UNVERIFIED/);
    assert.equal((await profile(t)).status,'disabled');
    assert.ok(await bound(t));
  } finally { fault=undefined; }
  assert.equal((await execute(t,a)).profile,'removed');
  assert.equal(deletions.filter(x=>x===t.subject).length,1);
});

test('upload leases, quarantine, cooldown and staff never silently bypass safeguards',async()=>{
  const t=await player(), other=await player(),staff=await player();
  await save(t,uid(),null,false);
  await assert.rejects(preview(t),/save_upload/);
  await save(other);
  await query('UPDATE erafield_private.accounts SET username=$1 WHERE account_id=$2',['NewName',other.accountId]);
  await assert.rejects(preview(other),/rename_cooldown/);
  await query("UPDATE erafield_private.accounts SET role='moderator' WHERE account_id=$1",[staff.accountId]);
  await assert.rejects(preview(staff),/REVIEW_ACCOUNT/);
  assert.ok(users.has(staff.subject));
  await assert.rejects(query('SELECT erafield_private.settle_erasure_revision($1,$2,$3,$4)',
    [t.requestId,t.accountId,uid(),h]),/CASE_REQUIRED/);
});

test('a modified, missing, aliased or orphaned save stops the entire request',async()=>{
  const t=await player(), first=await save(t), r=await save(t), a=approve(t,await preview(t));
  await writeFile(r.file,Buffer.alloc(r.bytes.length));
  await assert.rejects(execute(t,a),/STORAGE_MISMATCH/);
  await unlink(r.file);
  await assert.rejects(execute(t,a),/STORAGE_MISMATCH/);
  await writeFile(r.file,r.bytes,{mode:0o600});
  const alias=join(root,`save-${uid()}-${uid()}-${uid()}.zip`);
  await link(r.file,alias);
  try { await assert.rejects(execute(t,a),/STORAGE_MISMATCH/); } finally { await unlink(alias); }
  const orphan=join(root,`save-${t.accountId}-${uid()}-${uid()}.zip`);
  await writeFile(orphan,first.bytes,{mode:0o600});
  try { await assert.rejects(execute(t,a),/STORAGE_MISMATCH/); } finally { await unlink(orphan); }
  assert.equal((await profile(t)).status,'active');
  assert.deepEqual(await readFile(first.file),first.bytes);
  assert.ok(!deletions.includes(t.subject));
});

async function publication(t) {
  const {scenario_id:s} = await one('INSERT INTO erafield_private.scenarios(owner_id) VALUES($1) RETURNING scenario_id',[t.accountId]);
  const {version_id:v} = await one(`INSERT INTO erafield_private.scenario_versions
    (scenario_id,ordinal,title,package_sha256,package_bytes) VALUES($1,1,'Fixture',$2,1000) RETURNING version_id`,[s,h]);
  const {id} = await one('SELECT erafield_private.reserve_publication($1,$2,$3,$4,null) AS id',[t.accountId,uid(),s,v]);
  await query(`INSERT INTO erafield_private.scenario_admissions
    (scenario_id,version_id,validation_receipt_sha256,policy_receipt_sha256,storage_receipt_sha256)
    VALUES($1,$2,$3,$3,$3)`,[s,v,h]);
  const json=JSON.stringify({schema:'erafield-runtime-default-profile/1',target:'desktop-nondefault-import'});
  await query('INSERT INTO erafield_private.runtime_default_profiles(profile_sha256,profile_json) VALUES($1,$2) ON CONFLICT DO NOTHING',[sha(json),json]);
  const asset=sha('fixture');
  await query(`INSERT INTO erafield_private.scenario_dependency_assets
    (asset_sha256,asset_kind,asset_bytes,technical_sha256,policy_sha256,storage_sha256)
    VALUES($1,'tiled-map',1000,$2,$2,$2) ON CONFLICT DO NOTHING`,[asset,h]);
  await query(`INSERT INTO erafield_private.scenario_dependency_bindings
    (scenario_id,version_id,owner_id,profile_sha256,package_sha256,package_bytes,plan_sha256,plan_json,asset_digests)
    VALUES($1,$2,$3,$4,$5,1000,$6,'{}',ARRAY[$7]::text[])`,[s,v,t.accountId,sha(json),h,sha('{}'),asset]);
  await query('SELECT erafield_private.finalize_publication($1,$2)',[t.accountId,id]);
  return {s,v};
}

test('scenario and pack withdrawals preserve the version and another account’s bookmarks',async()=>{
  const t=await player(),other=await player(),{s,v}=await publication(t);
  const {pack_id:pack}=await one('INSERT INTO erafield_private.flag_packs(owner_id,scenario_id) VALUES($1,$2) RETURNING pack_id',[t.accountId,s]);
  await query(`INSERT INTO erafield_private.flag_pack_versions
    (pack_id,scenario_id,scenario_version_id,request_id,ordinal,title,flag_ids,policy_sha256)
    VALUES($1,$2,$3,$4,1,'Synthetic flags',ARRAY[$5]::uuid[],$6)`,[pack,s,v,uid(),uid(),h]);
  await query('INSERT INTO erafield_private.workshop_bookmarks(account_id,scenario_id) VALUES($1,$2)',[other.accountId,s]);
  const plan=await preview(t);
  assert.equal(plan.withdrawals,1);
  assert.equal(plan.packWithdrawals,1);
  const result=await execute(t,approve(t,plan));
  assert.equal(result.profile,'disabled-pseudonym');
  assert.equal((await one('SELECT visibility FROM erafield_private.scenarios WHERE scenario_id=$1',[s])).visibility,'withdrawn');
  assert.ok(await one('SELECT 1 FROM erafield_private.scenario_versions WHERE version_id=$1',[v]));
  assert.ok(await one('SELECT 1 FROM erafield_private.flag_pack_withdrawals WHERE pack_id=$1',[pack]));
  assert.ok(await one('SELECT 1 FROM erafield_private.workshop_bookmarks WHERE account_id=$1',[other.accountId]));
});

test('open moderation cases hold both the reporter and owner, including after a preview',async()=>{
  const t=await player(),other=await player(),{s,v}=await publication(t);
  const a=approve(t,await preview(t));
  await query(`INSERT INTO erafield_private.content_reports
    (reporter_id,request_id,scenario_id,version_id,category,explanation)
    VALUES($1,$2,$3,$4,'other','Synthetic report')`,[other.accountId,uid(),s,v]);
  await assert.rejects(execute(t,a),/open_report/);
  await assert.rejects(preview(other),/open_report/);
  assert.equal((await profile(t)).status,'active');
  assert.equal((await one('SELECT visibility FROM erafield_private.scenarios WHERE scenario_id=$1',[s])).visibility,'published');
});

test('private bookmarks, ratings and application session markers do not force a retained profile',async()=>{
  const t=await player(), {s}=await publication(await player());
  const production=(await sql('access/production_identity_candidate')).match(/https:\/\/[a-z0-9]+\.supabase\.co\/auth\/v1/)[0];
  await query('INSERT INTO erafield_private.workshop_ratings(scenario_id,account_id,stars) VALUES($1,$2,5)',[s,t.accountId]);
  await query('INSERT INTO erafield_private.workshop_bookmarks(account_id,scenario_id) VALUES($1,$2)',[t.accountId,s]);
  await query(`INSERT INTO erafield_private.application_session_abandonments
    VALUES($1,$2,$3,$4,now())`,[t.accountId,production,t.subject,uid()]);
  await query(`INSERT INTO erafield_private.application_session_revocations
    VALUES($1,$2,$3,$4,$5,'revokeOthers',null,now())`,[t.accountId,production,t.subject,uid(),uid()]);
  const result=await execute(t,approve(t,await preview(t)));
  assert.equal(result.profile,'removed');
  assert.deepEqual(result.retained,[]);
});

test('unknown dependencies, reused request ids and unverified auth accounts fail closed',async()=>{
  const t=await player(),a=approve(t,await preview(t)),other=await player();
  await db.exec(`CREATE TABLE erafield_private.unreviewed_dependency(
    owner_id uuid REFERENCES erafield_private.accounts(account_id));
    GRANT SELECT ON erafield_private.unreviewed_dependency TO erafield_migration_owner;`);
  await query('INSERT INTO erafield_private.unreviewed_dependency VALUES ($1)',[t.accountId]);
  await assert.rejects(execute(t,a),/review_unreviewed_dependency/);
  assert.equal((await profile(t)).status,'active');
  await db.exec('DROP TABLE erafield_private.unreviewed_dependency');
  users.delete(t.subject);
  await assert.rejects(execute(t,a),/AUTH_MISSING/);
  users.add(t.subject);
  await execute(t,a);
  await assert.rejects(preview({...other,requestId:t.requestId}),/CASE_CONFLICT/);
  assert.equal((await profile(other)).status,'active');
});

async function collection(t) {
  await query(`INSERT INTO erafield_private.flag_assets
    (asset_sha256,image_bytes,media_type,width_px,height_px,validation_sha256,storage_sha256)
    VALUES($1,1234,'image/png',300,200,$1,$1) ON CONFLICT DO NOTHING`,[h]);
  const {flag}=await one(`SELECT erafield_private.publish_community_flag($1,$2,
    (SELECT subject_id FROM erafield_private.flag_subjects WHERE subject_key='custom-polity'),
    $3,'Test','fictional','national',null,null,null,ARRAY['test','local','fixture'],
    'Creator','Synthetic','Test',$3) AS flag`,[t.accountId,uid(),h]);
  const pack=uid();
  await query(`INSERT INTO erafield_private.public_flag_packs(pack_id,owner_id,title,members)
    VALUES($1,$2,'Collection',ARRAY[$3]::uuid[])`,[pack,t.accountId,flag]);
  return {pack,flag};
}

test('the separate public collection and flag listing disappear while other owners and ratings survive',async()=>{
  const t=await player(),other=await player(),a=await collection(t),b=await collection(other);
  await query(`INSERT INTO erafield_private.flag_activity(flag_id,actor_id,saved,rating)
    VALUES($1,$2,true,4),($3,$4,true,5)`,[b.flag,t.accountId,a.flag,other.accountId]);
  const plan=await preview(t);
  assert.equal(plan.publicCollections,1);
  assert.equal(plan.flags,1);
  await execute(t,approve(t,plan));
  assert.ok(await one('SELECT 1 FROM erafield_private.public_flag_packs WHERE pack_id=$1 AND withdrawn_at IS NOT NULL',[a.pack]));
  assert.ok(await one('SELECT 1 FROM erafield_private.public_flag_packs WHERE pack_id=$1 AND withdrawn_at IS NULL',[b.pack]));
  assert.equal(await one('SELECT 1 FROM erafield_private.flag_catalogue WHERE flag_id=$1',[a.flag]),undefined);
  assert.ok(await one('SELECT 1 FROM erafield_private.flag_catalogue WHERE flag_id=$1',[b.flag]));
  assert.equal(await one('SELECT 1 FROM erafield_private.flag_activity WHERE actor_id=$1',[t.accountId]),undefined);
  assert.ok(await one('SELECT 1 FROM erafield_private.flag_activity WHERE actor_id=$1',[other.accountId]));
});

test('open public collection report blocks withdrawal',async()=>{
  const t=await player(),reporter=await player(),{pack,flag}=await collection(t);
  await query(`INSERT INTO erafield_private.public_pack_reports
    (reporter_id,request_id,pack_id,title,members,category,explanation)
    VALUES($1,$2,$3,'Collection',ARRAY[$4]::uuid[],'other','Synthetic report')`,[reporter.accountId,uid(),pack,flag]);
  await assert.rejects(preview(t),/open_collection_report/);
  assert.ok(users.has(t.subject));
});

test('review text leaves the public feed and immutable review and download records are reported',async()=>{
  const t=await player(),{s,v}=await publication(await player());
  const revision=uid();
  await query(`INSERT INTO erafield_private.workshop_review_revisions
    (revision_id,scenario_id,reviewed_version_id,author_id,ordinal,body)
    VALUES($1,$2,$3,$4,1,'Local test')`,[revision,s,v,t.accountId]);
  await query(`INSERT INTO erafield_private.workshop_download_receipts
    (receipt_id,account_id,scenario_id,version_id) VALUES($1,$2,$3,$4)`,[uid(),t.accountId,s,v]);
  const visible=() => one('SELECT 1 FROM erafield_private.workshop_visible_reviews WHERE revision_id=$1',[revision]);
  assert.ok(await visible());
  const result=await execute(t,approve(t,await preview(t)));
  assert.equal(await visible(),undefined);
  assert.deepEqual(result.retained.map(r=>r.table).sort(),['workshop_download_receipts','workshop_review_revisions']);
});

test('a late dependency stops a retry and preserves the disabled binding',async()=>{
  const t=await player(),a=approve(t,await preview(t));
  fault='unavailable';
  try { await assert.rejects(execute(t,a),/AUTH_DELETE_UNVERIFIED/); } finally { fault=undefined; }
  const {s}=await publication(await player());
  await query('INSERT INTO erafield_private.workshop_bookmarks(account_id,scenario_id) VALUES($1,$2)',[t.accountId,s]);
  await assert.rejects(execute(t,a),/REFERENCES_CHANGED/);
  assert.ok(users.has(t.subject));
  assert.ok(await bound(t));
  assert.equal((await profile(t)).status,'disabled');
});

test('wrong project cannot even preview, and an in-flight Auth delete cannot be reported as complete',async()=>{
  const t=await player(),a=approve(t,await preview(t));
  const otherProject={...context(),supabase:{supabaseUrl:'https://another.supabase.co',auth:supabase.auth}};
  await assert.rejects(previewErasure(otherProject,t),/ERASURE_TARGET/);
  fault='still-present';
  try { await assert.rejects(execute(t,a),/AUTH_STILL_PRESENT/); } finally { fault=undefined; }
  assert.ok(users.has(t.subject));
  assert.equal((await profile(t)).status,'disabled');
  assert.ok(await bound(t));
  assert.equal((await execute(t,a)).profile,'removed');
});
