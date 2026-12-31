import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { createHash, randomUUID as id } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

// Synthetic database only. Exercise the private SQL module as its trusted
// caller. Authentication, replay and the shared audit wrapper are tested apart.
const db = new PGlite();
const sql = file => readFile(new URL('../' + file, import.meta.url), 'utf8');
const query = (statement, args = []) => db.query(statement, args);
const one = async (...args) => (await query(...args)).rows[0];
const call = async (actor, operation, input = {}) => (await one(
  'SELECT erafield_private.community_governance($1,$2::jsonb) AS result',
  [actor, JSON.stringify({ operation, ...input })]
)).result;
const write = (actor, op, values) => call(actor, op, { requestId: id(), ...values });
const reject = (promise, message) => assert.rejects(promise, { code: '23514', message });
const hash = 'a'.repeat(64);
const badge = 'closed_beta_tester';
const reason = 'Synthetic policy reason';
let admin, moderator, counter = 0;
const subjects = new Map();
const observe = (actor, present = true) => query(
  'SELECT erafield_private.record_staff_discord_observation($1,$2,$3,$4,$5)',
  [actor, subjects.get(actor), id(), present, hash]
);
async function account(role = 'player') {
  const { account_id: actor } = await one(
    'INSERT INTO erafield_private.accounts(username) VALUES($1) RETURNING account_id', ['Fixture_' + ++counter]);
  subjects.set(actor, String(900000000000000000n + BigInt(counter)));
  if (role !== 'player') {
    await query('UPDATE erafield_private.accounts SET role=$1 WHERE account_id=$2', [role, actor]);
    await observe(actor);
  }
  return actor;
}
const govern = (actor, accountId, action, revision = '0', days) =>
  write(actor, 'govern', { accountId, action, revision, days, reason });
const award = (actor, accountId, revision = '0', action = 'award') =>
  write(actor, 'badge', { accountId, action, revision, badge, reason });
const choose = (actor, revision, badges = [badge]) => write(actor, 'selectBadges', { badges, revision });
const indicators = async (key, target) => (await call(admin, 'indicators', { [key + 's']: [target] })).items;

before(async () => {
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE ROLE erafield_migration_owner NOLOGIN NOINHERIT NOBYPASSRLS;
    GRANT erafield_migration_owner TO postgres WITH INHERIT FALSE, SET TRUE;
    GRANT CREATE ON DATABASE postgres TO erafield_migration_owner;
    SET ROLE erafield_migration_owner;
  `);
  const files = await readdir(new URL('../database/', import.meta.url));
  for (const file of files.filter(name => /^\d{3}_.*\.sql$/.test(name)).sort()) {
    await db.exec(await sql('database/' + file));
  }
  await db.exec('RESET ROLE');
  // Exercise the shipped public catalogue DDL without installing the unrelated
  // credentialed writer bridge or granting a service account.
  for (const file of ['flagDiscovery.sql', 'flagCollections.sql']) {
    const source = await sql('deploy/' + file);
    const cutoff = source.indexOf('ALTER FUNCTION erafield_private.flag_submission');
    assert.ok(cutoff > 0);
    await db.exec(source.slice(0, cutoff) + 'COMMIT;');
  }
  await db.exec(await sql('database/access/community_governance.sql'));
  admin = await account('administrator');
  moderator = await account('moderator');
});
after(() => db.close());

test('no caller privileges on private functions or badge ledger', async () => {
  for (const role of ['anon', 'authenticated', 'service_role']) {
    const acl = await one(`
      SELECT has_table_privilege($1,'erafield_private.community_badge_events','SELECT,INSERT,UPDATE,DELETE') AS ledger,
        bool_or(has_function_privilege($1,p.oid,'EXECUTE')) AS functions
      FROM pg_proc p WHERE p.pronamespace='erafield_private'::regnamespace
        AND p.proname IN ('community_governance','community_indicators','community_public_owners')`, [role]);
    assert.deepEqual(acl, { ledger: false, functions: false });
  }
});

test('staff appointments and revocations are independent of Discord', async () => {
  const player = await account();
  const lookup = () => call(player, 'account', { accountId: admin });
  await reject(lookup(), 'STAFF_REQUIRED');
  await reject(govern(moderator, player, 'appoint_moderator'), 'ADMIN_REQUIRED');
  await govern(admin, player, 'appoint_moderator');
  assert.equal((await lookup()).role, 'administrator');
  assert.equal((await indicators('accountId', player))[0].staffRole, 'moderator');
  await reject(govern(admin, player, 'revoke_moderator'), 'STALE_GOVERNANCE_TARGET');
  // Only after the unlinked appointment succeeds, simulate joining and leaving.
  await observe(player, true);
  await observe(player, false);
  assert.equal((await lookup()).role, 'administrator');
  assert.equal((await indicators('accountId', player))[0].staffRole, 'moderator');
  await govern(admin, player, 'revoke_moderator', '1');
  await observe(player);
  await reject(lookup(), 'STAFF_REQUIRED');
  await reject(call(player, 'sanctionQueue'), 'STAFF_REQUIRED');
  await reject(govern(admin, player, 'appoint_moderator'), 'STALE_GOVERNANCE_TARGET');
  assert.equal((await call(player, 'self')).notices.length, 2);
  assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.discord_role_sync_intents WHERE account_id=$1', [player])).n, 1);
});

test('administrator creation, self-modification, administrator removal and staff sanctions are closed', async () => {
  const other = await account('administrator');
  await reject(govern(admin, admin, 'revoke_moderator', '1'), 'GOVERNANCE_SELF_OR_INVALID_TARGET');
  await reject(govern(admin, other, 'revoke_moderator', '1'), 'STAFF_TARGET_INELIGIBLE');
  await reject(govern(admin, other, 'ban', '1'), 'SANCTION_TARGET_INELIGIBLE');
  await reject(govern(admin, moderator, 'ban', '1'), 'SANCTION_TARGET_INELIGIBLE');
  await reject(govern(admin, await account(), 'appoint_administrator'), 'INVALID_GOVERNANCE_ACTION');
});

test('an exact restriction has a private notice, independent review, reversal and native audit', async () => {
  const player = await account(), stranger = await account();
  await reject(govern(moderator, player, 'ban'), 'ADMIN_REQUIRED');
  await reject(govern(moderator, player, 'restrict_publishing', '0', 31), 'INVALID_RESTRICTION_DURATION');
  const { eventId } = await govern(moderator, player, 'restrict_publishing', '0', 3);
  const own = await call(player, 'self');
  assert.equal(own.notices[0].reason, reason);
  assert.equal(own.sanctions[0].current, true);
  assert.equal(own.sanctions[0].revision, '1');
  assert.ok(!JSON.stringify(own).includes(moderator));
  assert.deepEqual((await call(stranger, 'self')).notices, []);
  const appeal = { eventId, revision: '1', reason: 'Correct the record' };
  await reject(write(stranger, 'sanctionAppeal', appeal), 'SANCTION_NOT_APPEALABLE');
  const { eventId: appealId } = await write(player, 'sanctionAppeal', appeal);
  await reject(write(player, 'sanctionAppeal', appeal), 'SANCTION_APPEAL_ALREADY_EXISTS');
  assert.deepEqual((await call(moderator, 'sanctionQueue')).items, []);
  const pending = (await call(admin, 'sanctionQueue')).items.find(item => item.appealId === appealId);
  assert.equal(pending.explanation, appeal.reason);
  const decision = { appealId, outcome: 'reverse', reason: 'Corrected' };
  await reject(write(moderator, 'sanctionReview', decision), 'SANCTION_APPEAL_CONFLICT_OF_INTEREST');
  const review = await write(admin, 'sanctionReview', decision);
  const resolved = (await call(player, 'self')).sanctions[0];
  assert.equal(resolved.current, false);
  assert.equal(resolved.reviewReason, 'Corrected');
  assert.equal((await call(admin, 'account', { accountId: player })).until, null);
  assert.deepEqual((await call(admin, 'sanctionQueue')).items, []);
  for (const event of [eventId, review.eventId]) {
    const audit = await one('SELECT * FROM erafield_private.community_audit_projection WHERE event_id=$1', [event]);
    assert.equal(audit.target_id, player);
    assert.ok(!JSON.stringify(audit).includes(reason));
  }
});

test('a permanent ban closes normal access, and client evidence cannot reopen it', async () => {
  const player = await account(), other = await account('administrator');
  const { eventId } = await govern(admin, player, 'ban');
  await reject(call(player, 'self'), 'ACCOUNT_INACTIVE');
  await reject(write(player, 'sanctionAppeal', { eventId, revision: '1', reason }), 'ACCOUNT_INACTIVE');
  // Only a trusted recovery fixture can submit for a banned account.
  const { appeal } = await one('SELECT erafield_private.submit_account_sanction_appeal($1,$2,$3,1,$4) AS appeal',
    [player, id(), eventId, reason]);
  const attempt = { appealId: appeal, outcome: 'reverse', reason, revocationDigest: hash };
  await reject(write(moderator, 'sanctionReview', attempt), 'ADMIN_REQUIRED');
  await reject(write(other, 'sanctionReview', attempt), 'SESSION_REVOCATION_EVIDENCE_REQUIRED');
  assert.equal((await call(admin, 'account', { accountId: player })).status, 'banned');
  await write(other, 'sanctionReview', { appealId: appeal, outcome: 'uphold', reason });
});

test('badges never confer authority, follow renames and require new consent after re-award', async () => {
  const player = await account();
  await reject(award(admin, admin), 'INVALID_BADGE_TARGET');
  await reject(award(moderator, player), 'ADMIN_REQUIRED');
  await reject(choose(player, '0'), 'BADGE_NOT_EARNED');
  await reject(write(admin, 'badge', { badge: 'administrator', accountId: player, action: 'award', revision: '0', reason }), 'INVALID_BADGE_TARGET');
  await award(admin, player);
  assert.deepEqual((await indicators('accountId', player))[0].displayed, []);
  await reject(choose(player, '1', ['moderator']), 'BADGE_NOT_EARNED');
  await reject(choose(player, '1', [badge, badge]), 'BADGE_NOT_EARNED');
  await choose(player, '1');
  await query("UPDATE erafield_private.accounts SET username='Renamed_Player' WHERE account_id=$1", [player]);
  assert.deepEqual(await indicators('accountId', player), [{ accountId: player, displayed: [badge], staffRole: null }]);
  await reject(call(player, 'account', { accountId: admin, role: 'administrator' }), 'STAFF_REQUIRED');
  await reject(award(admin, player, '1', 'revoke'), 'STALE_BADGE_TARGET');
  await award(admin, player, '2', 'revoke');
  assert.deepEqual((await call(player, 'self')).badges, []);
  assert.deepEqual((await indicators('accountId', player))[0].displayed, []);
  await award(admin, player, '3');
  await reject(choose(player, '1'), 'STALE_BADGE_TARGET');
  const now = await call(player, 'self');
  assert.equal(now.badgeRevision, '4');
  assert.deepEqual(now.displayed, []);
  assert.equal((await call(admin, 'account', { accountId: player })).revision, '0');
  await assert.rejects(query('DELETE FROM erafield_private.community_badge_events WHERE account_id=$1', [player]), { code: '23514' });
});

test('only visible scenarios, review heads, flags and public pack memberships carry indicators', async () => {
  const author = await account(), reviewer = await account();
  for (const actor of [author, reviewer]) {
    await award(admin, actor);
    await choose(actor, '1');
  }
  const check = async (key, value, displayed = [badge]) => assert.deepEqual(
    await indicators(key, value), [{ [key]: value, displayed, staffRole: null }]);
  const sha = value => createHash('sha256').update(value).digest('hex');
  const asset = 'b'.repeat(64);
  const profile = JSON.stringify({ schema: 'erafield-runtime-default-profile/1', target: 'desktop-nondefault-import' });
  await query('INSERT INTO erafield_private.runtime_default_profiles(profile_sha256,profile_json) VALUES($1,$2)', [sha(profile), profile]);
  const { scenario_id: scenario } = await one(
    'INSERT INTO erafield_private.scenarios(owner_id) VALUES($1) RETURNING scenario_id', [author]);
  assert.deepEqual(await indicators('scenarioId', scenario), []);
  const { version_id: version } = await one(`
    INSERT INTO erafield_private.scenario_versions(scenario_id,ordinal,title,package_sha256,package_bytes)
    VALUES($1,1,'Visible scenario',$2,1000) RETURNING version_id`, [scenario, hash]);
  const { reservation } = await one('SELECT erafield_private.reserve_publication($1,$2,$3,$4,NULL) AS reservation',
    [author, id(), scenario, version]);
  await query(`INSERT INTO erafield_private.scenario_admissions(
    scenario_id,version_id,validation_receipt_sha256,policy_receipt_sha256,storage_receipt_sha256)
    VALUES($1,$2,$3,$3,$3)`, [scenario, version, hash]);
  await query(`INSERT INTO erafield_private.scenario_dependency_assets(
    asset_sha256,asset_kind,asset_bytes,technical_sha256,policy_sha256,storage_sha256)
    VALUES($1,'tiled-map',1000,$2,$2,$2)`, [asset, hash]);
  await query(`INSERT INTO erafield_private.scenario_dependency_bindings(scenario_id,version_id,owner_id,
    profile_sha256,package_sha256,package_bytes,plan_sha256,plan_json,asset_digests)
    VALUES($1,$2,$3,$4,$5,1000,$6,$7,ARRAY[$8]::text[])`,
    [scenario, version, author, sha(profile), hash, sha('{}'), '{}', asset]);
  await query('SELECT erafield_private.finalize_publication($1,$2)', [author, reservation]);
  await check('scenarioId', scenario);
  const review = id();
  await query('SELECT erafield_private.write_workshop_review($1,$2,$3,$4,NULL,$5)',
    [reviewer, review, scenario, version, 'Published review']);
  await check('revisionId', review);
  await choose(reviewer, '2', []);
  await check('revisionId', review, []);
  await check('scenarioId', scenario);
  await query('SELECT erafield_private.write_workshop_review($1,$2,$3,$4,$5,NULL)',
    [reviewer, id(), scenario, version, review]);
  assert.deepEqual(await indicators('revisionId', review), []);

  const { subject_id: subject } = await one(`INSERT INTO erafield_private.flag_subjects(subject_key,display_name,subject_kind)
    VALUES('fixture','Fixture','fictional') RETURNING subject_id`);
  await query(`INSERT INTO erafield_private.flag_assets(asset_sha256,image_bytes,media_type,width_px,height_px,validation_sha256,storage_sha256)
    VALUES($1,2048,'image/png',300,200,$1,$1)`, [hash]);
  const { flag } = await one(`SELECT erafield_private.publish_community_flag(
    $1,$2,$3,$4,'Fixture flag','fictional','national','republic',1900,1950,ARRAY['history','national','fixture'],
    'Synthetic contributor','Fixture source','Fixture rights',$4) AS flag`, [author, id(), subject, hash]);
  const pack = id();
  await query(`INSERT INTO erafield_private.public_flag_packs(pack_id,owner_id,title,members)
    VALUES($1,$2,'Fixture pack',ARRAY[$3]::uuid[])`, [pack, author, flag]);
  await check('flagId', flag);
  await check('packId', pack);
  await award(admin, author, '2', 'revoke');
  await check('flagId', flag, []);
  await check('packId', pack, []);
  await check('scenarioId', scenario, []);
  await query('UPDATE erafield_private.public_flag_packs SET withdrawn_at=clock_timestamp() WHERE pack_id=$1', [pack]);
  assert.deepEqual(await indicators('packId', pack), []);
  await check('flagId', flag, []);
  await query('INSERT INTO erafield_private.flag_withdrawals(flag_id) VALUES($1)', [flag]);
  assert.deepEqual(await indicators('flagId', flag), []);
});

test('a rolled-back transaction leaves no badge changes, and indicator requests are bounded and unambiguous', async () => {
  const player = await account();
  await db.exec('BEGIN');
  try {
    await award(admin, player);
    assert.deepEqual((await call(player, 'self')).badges, [badge]);
  } finally {
    await db.exec('ROLLBACK');
  }
  assert.equal((await call(player, 'self')).badgeRevision, '0');
  for (const payload of [
    {}, { accountIds: [] }, { accountIds: [null] }, { accountIds: 'wrong' },
    { accountIds: [player], scenarioIds: [id()] }, { accountIds: Array(101).fill(player) }
  ]) {
    await reject(call(player, 'indicators', payload), 'INVALID_INDICATOR_REQUEST');
  }
  assert.deepEqual((await call(player, 'indicators', { accountIds: [player, player] })).items,
    [{ accountId: player, displayed: [], staffRole: null }]);
});

test('lifting a restriction invalidates its pending appeal, and blank or stale requests fail closed', async () => {
  const player = await account();
  await reject(write(moderator, 'govern', {
    accountId: player, action: 'restrict_publishing', revision: '0', days: 7, reason: '  '
  }), 'INVALID_GOVERNANCE_REQUEST');
  const { eventId } = await govern(moderator, player, 'restrict_publishing', '0', 7);
  const { eventId: appealId } = await write(player, 'sanctionAppeal', { eventId, revision: '1', reason });
  await govern(moderator, player, 'lift_publishing', '1');
  const queue = await call(admin, 'sanctionQueue');
  assert.equal(queue.items.some(row => row.appealId === appealId), false);
  await reject(write(admin, 'sanctionReview', { appealId, outcome: 'reverse', reason }), 'STALE_SANCTION_APPEAL');
});


test('only database operators can change administrators and the last active one is protected', async () => {
  await db.exec('BEGIN');
  try {
    const others=(await query("SELECT account_id FROM erafield_private.accounts WHERE role='administrator' AND account_id<>$1",[admin])).rows;
    for(const a of others)await query("UPDATE erafield_private.accounts SET role='player' WHERE account_id=$1",[a.account_id]);
    await db.exec('SAVEPOINT before_last');
    await reject(query("UPDATE erafield_private.accounts SET role='player' WHERE account_id=$1",[admin]),'LAST_ADMINISTRATOR');
    await db.exec('ROLLBACK TO SAVEPOINT before_last');
    const substitute=await account();
    await query("UPDATE erafield_private.accounts SET role='administrator' WHERE account_id=$1",[substitute]);
    await query("UPDATE erafield_private.accounts SET role='player' WHERE account_id=$1",[admin]);
    assert.equal((await one("SELECT count(*)::int AS n FROM erafield_private.community_admin_history WHERE account_id=$1 AND previous_role='administrator' AND new_role='player'",[admin])).n,1);
    assert.equal((await one("SELECT count(*)::int AS n FROM erafield_private.community_admin_history WHERE account_id=$1 AND new_role='administrator'",[substitute])).n,1);
    await reject(call(admin, 'account',{accountId:substitute}),'STAFF_REQUIRED');
  } finally {await db.exec('ROLLBACK');}
});

test('cosmetic catalogue upgrade retains old awards, independent visibility and the two role boundaries', async () => {
  const who = await account();
  const badgeOp = (actor, kind, revision, action='award') => write(actor,'badge',
    {accountId:who, action, revision:String(revision), badge:kind, reason});
  const dev='developer', designer='verified_designer';
  await award(admin,who);
  await choose(who,'1');
  const before=await call(who,'self');
  const migration=await sql('database/access/community_badge_catalog.sql');
  await assert.rejects(db.exec(migration.replace(/^COMMIT;$/m,'SELECT 1/0; COMMIT;')), /division by zero/);
  await db.exec('ROLLBACK;');
  assert.deepEqual(await call(who,'self'),before);
  await db.exec(migration);
  assert.deepEqual(await call(who,'self'),before);
  await assert.rejects(db.exec(migration),/predecessor/);
  await db.exec('ROLLBACK;');
  await reject(badgeOp(moderator,dev,2),'ADMIN_REQUIRED');
  for(const reserved of ['moderator','administrator','verified','designer','Developer',null])
    await reject(badgeOp(admin,reserved,2),'INVALID_BADGE_TARGET');
  await reject(choose(who,'2',[dev]),'BADGE_NOT_EARNED');
  await badgeOp(admin,dev,2);
  await reject(badgeOp(admin,dev,3),'INVALID_BADGE_ACTION');
  await reject(badgeOp(admin,designer,3,'revoke'),'INVALID_BADGE_ACTION');
  await badgeOp(admin,designer,3);
  assert.deepEqual((await call(who,'self')).displayed,[badge]);
  for(const invalid of [[designer,dev,dev],[dev,null],['administrator'],null,{},'developer'])
    await reject(choose(who,'4',invalid),'BADGE_NOT_EARNED');
  await choose(who,'4',[dev,designer,badge]);
  assert.deepEqual(await indicators('accountId',who),[{accountId:who,staffRole:null,displayed:[dev,designer,badge]}]);
  await reject(badgeOp(admin,dev,4,'revoke'),'STALE_BADGE_TARGET');
  await badgeOp(admin,dev,5,'revoke');
  await badgeOp(admin,dev,6);
  assert.deepEqual((await call(who,'self')).displayed,[designer,badge]);
  assert.deepEqual((await call(admin,'account',{accountId:who})).badges,[badge,designer,dev]);
  await govern(admin,who,'appoint_moderator');
  assert.deepEqual(await indicators('accountId',who),[{accountId:who,staffRole:'moderator',displayed:[designer,badge]}]);
  await govern(admin,who,'revoke_moderator','1');
  await choose(who,'7',[]);
  assert.deepEqual(await indicators('accountId',who),[{accountId:who,staffRole:null,displayed:[]}]);
  assert.deepEqual((await query('SELECT badge_key FROM erafield_private.community_badge_events WHERE account_id=$1 ORDER BY revision',[who])).rows.map(r=>r.badge_key),
    [null,null,dev,designer,null,dev,dev,null]);
});
