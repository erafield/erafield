import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { randomUUID as id } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { communityMigration } from '../deploy/prepareCommunityAdministration.mjs';
import { createPostgresSupabaseBindingReader } from '../api/postgresSupabaseBindingReader.mjs';
import { createSupabaseSessionAuthority } from '../api/supabaseSessionAuthority.mjs';
import { createProductionWorkshopLifecycleService } from '../api/productionWorkshopLifecycleService.mjs';

// No network, provider login, persistent database, keys or real subject data.
// The claims issuer is a fixture. The session binding, authority, Workshop
// handler, migration and SQL decisions are the deployed code paths.
const db = new PGlite();
const origin = 'https://api.erafield.net';
const issuer = 'https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1';
const read = file => readFile(new URL('../' + file, import.meta.url), 'utf8');
const one = async (text, args = []) => (await db.query(text, args)).rows[0];
const claims = new Map();
const badge = 'closed_beta_tester';
const reason = 'Synthetic boundary check';
let admin, nextId = 0, activeTransaction;

// PGlite has one connection. Scope the two real database roles to individual
// queries so the authority can re-read the session inside the write transaction.
// No login is enabled, and no private-table privilege is granted to either role.
async function scoped(tx, role, text, args) {
  await tx.exec('SET LOCAL ROLE ' + role);
  const result = await tx.query(text, args);
  await tx.exec('RESET ROLE');
  return result;
}
const community = {
  transaction: run => db.transaction(async tx => {
    activeTransaction = tx;
    try {
      return await run({ query: (text, args) => scoped(tx, 'erafield_community_login', text, args) });
    } finally { activeTransaction = null; }
  })
};
const authority = createSupabaseSessionAuthority({
  issuer, admission: 'public-verified',
  auth: { getClaims: async token => ({ data: { claims: claims.get(token) } }) },
  readCurrentBinding: createPostgresSupabaseBindingReader({
    query(text, args) {
      const readBinding = tx => scoped(tx, 'erafield_session_login', text, args);
      return activeTransaction ? readBinding(activeTransaction) : db.transaction(readBinding);
    }
  })
});
const service = createProductionWorkshopLifecycleService({
  origin, sessionAuthority: authority, ordinaryWorkshop: true, community,
  pool: { connect() { throw Error('Unexpected Workshop pool'); } },
  fallback() { throw Error('Unexpected route'); }
});

before(async () => {
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE ROLE erafield_migration_owner NOLOGIN NOINHERIT NOBYPASSRLS;
    GRANT erafield_migration_owner TO postgres WITH INHERIT FALSE,SET TRUE;
    GRANT CREATE ON DATABASE postgres TO erafield_migration_owner;
    SET ROLE erafield_migration_owner;
    ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
  `);
  const files = await readdir(new URL('../database/', import.meta.url));
  for (const file of files.filter(name => /^\d{3}_.*\.sql$/.test(name)).sort()) await db.exec(await read('database/' + file));
  await db.exec('RESET ROLE; REVOKE CREATE ON DATABASE postgres FROM erafield_migration_owner');
  const schema = (await read('tests/sessionReaderAccess.test.mjs')).match(/await db\.exec\(("(?:[^"\\]|\\.)*CREATE SCHEMA auth;(?:[^"\\]|\\.)*")\);/);
  assert.ok(schema, 'Existing synthetic auth schema required');
  await db.exec(JSON.parse(schema[1]));
  await db.exec('CREATE TABLE auth.identities(user_id uuid REFERENCES auth.users(id), provider text); ALTER TABLE auth.identities ENABLE ROW LEVEL SECURITY;');
  const install = async name => db.exec(await read('database/access/' + name + '_candidate.sql'));
  for (const name of ['catalogue_reader', 'session_reader', 'runtime_reader_roles', 'social_writer',
    'production_identity', 'account_management', 'beta_social_identity']) await install(name);
  await db.exec('ALTER TABLE auth.identities ADD COLUMN identity_data jsonb, ADD COLUMN provider_id text');
  await install('beta_social_onboarding');
  for (const name of ['content_writer', 'social_writer_versioned_upgrade', 'workshop_lifecycle',
    'saved_scenarios', 'production_delivery', 'ordinary_workshop']) await install(name);
  // PGlite postgres is superuser. Match the ordinary Workshop finalizer ACL fixture.
  await db.exec('SET ROLE erafield_migration_owner; GRANT EXECUTE ON FUNCTION erafield_private.content_finalize_ordinary_workshop(uuid,uuid,text,integer,text,text) TO postgres; RESET ROLE;');
  for (const suffix of ['presentation', 'publication_artwork', 'discovery', 'download', 'transfer_totals']) {
    await install('ordinary_workshop_' + suffix);
  }
  await install('portable_cloud');
  for (const name of ['flagPublishing', 'flagDiscovery', 'flagCollections']) await db.exec(await read('deploy/' + name + '.sql'));
  await db.exec(await communityMigration());
  await db.exec(await readFile(new URL('../database/access/community_badge_catalog.sql',import.meta.url),'utf8'));
  admin = await identity({ administrator: true });
});
after(() => db.close());

async function observe(user, present) {
  return db.query('SELECT erafield_private.record_staff_discord_observation($1,$2,$3,$4,$5)',
    [user.accountId, user.discord, id(), present, 'f'.repeat(64)]);
}

async function identity({ administrator = false, mfa = true, linked = true } = {}) {
  const subject = id(), sessionId = id(), factor = id(), token = 'qa.' + id() + '.fixture';
  const username = 'Boundary_' + ++nextId;
  const { account_id: accountId } = await one(
    'INSERT INTO erafield_private.accounts(username) VALUES ($1) RETURNING account_id', [username]);
  await db.query('INSERT INTO erafield_private.identity_bindings(issuer,provider_subject,account_id) VALUES($1,$2,$3)',
    [issuer, subject, accountId]);
  await db.query(`INSERT INTO auth.users(id,aud,role,email_confirmed_at,is_anonymous,is_sso_user)
    VALUES($1,'authenticated','authenticated',statement_timestamp()-interval '2 minutes',false,false)`, [subject]);
  await db.query(`INSERT INTO auth.identities(user_id,provider,provider_id,identity_data)
    VALUES($1,'discord',$2,'{"email":"synthetic@example.invalid","email_verified":true}'::jsonb)`, [subject, id()]);
  if (mfa) await db.query("INSERT INTO auth.mfa_factors(id,user_id,status,factor_type) VALUES($1,$2,'verified','totp')", [factor, subject]);
  const aal = mfa ? 'aal2' : 'aal1';
  await db.query(`INSERT INTO auth.sessions(id,user_id,aal,factor_id,created_at,refresh_token_counter)
    VALUES($1,$2,$3,$4,statement_timestamp()-interval '1 minute',0)`, [sessionId, subject, aal, mfa ? factor : null]);
  for (const method of mfa ? ['oauth', 'mfa/totp'] : ['oauth']) {
    await db.query('INSERT INTO auth.mfa_amr_claims(session_id,authentication_method) VALUES($1,$2)', [sessionId, method]);
  }
  const time = Math.floor(Date.now() / 1000);
  claims.set(token, { iss: issuer, sub: subject, session_id: sessionId, aud: 'authenticated',
    role: 'authenticated', is_anonymous: false, aal, iat: time - 30, exp: time + 600,
    user_metadata: { role: 'administrator', username: 'Untrusted', badges: [badge] } });
  const result = { accountId, token, subject, sessionId, factor, discord: String(800000000000000000n + BigInt(nextId)) };
  if (linked) await observe(result, true);
  // An isolated database fixture, never a game command.
  if (administrator) await db.query("UPDATE erafield_private.accounts SET role='administrator' WHERE account_id=$1", [accountId]);
  return result;
}

const govern = (who, action, revision = '0') => ({ operation: 'govern', requestId: id(), action, reason,
  accountId: who.accountId, revision, ...(action === 'restrict_publishing' ? { days: 2 } : {}) });
const award = (who, action = 'award', revision = '0') => ({ operation: 'badge', requestId: id(), action, reason,
  accountId: who.accountId, revision, badge });
const indicators = who => ({ operation: 'indicators', accountIds: [who.accountId] });
const self = { operation: 'self' }, audit = { operation: 'audit' };
async function post(who, payload, expected = 200) {
  const body = JSON.stringify({ operation: 'community', payload });
  const response = await service.handle(new Request(origin + '/v1/workshop/actions', {
    method: 'POST', body, headers: { authorization: 'Bearer ' + who.token, 'content-type': 'application/json',
      'content-length': String(Buffer.byteLength(body)) }
  }));
  const value = await response.json();
  assert.equal(response.status, expected, JSON.stringify({ operation: payload.operation, action: payload.action, value }));
  assert.equal(response.headers.get('cache-control'), 'no-store');
  if (expected !== 200) {
    assert.deepEqual(Object.keys(value), ['error']);
    assert.deepEqual(Object.keys(value.error), ['code']);
    return value.error.code;
  }
  assert.equal(value.operation, 'community');
  return value.result;
}

const runSql = (context, payload) => community.transaction(tx => tx.query(
  'SELECT erafield_community_bridge.perform_action($1,$2,$3,$4,$5,$6,$7,$8::jsonb) AS result',
  [context.issuer, context.subject, context.sessionId, context.accountId, context.governanceRevision,
    context.aal2, context.expiresEpoch, JSON.stringify(payload)]));
const contextFor = async user => authority.currentWriteContext(user.token, await authority.resolve(user.token));
const ledger = async requestId => (await one(`
  SELECT (SELECT count(*)::int FROM erafield_private.community_receipts WHERE request_id=$1) AS receipts,
    (SELECT count(*)::int FROM erafield_private.account_governance_events WHERE request_id=$1) AS actions,
    (SELECT count(*)::int FROM erafield_private.community_badge_events WHERE request_id=$1) AS badges
`, [requestId]));

test('real session binding and role checks invalidate held authority immediately, including after reappointment', async () => {
  const candidate = await identity(), player = await identity();
  assert.equal((await post(admin, self)).role, 'administrator');
  assert.equal((await post(candidate, self)).role, null);
  await post(candidate, audit, 403);
  const grant = govern(candidate, 'appoint_moderator');
  const granted = await post(admin, grant);
  assert.deepEqual(await post(admin, grant), granted);
  assert.deepEqual(await ledger(grant.requestId), { receipts: 1, actions: 1, badges: 0 });
  assert.equal((await post(candidate, self)).role, 'moderator');
  const snapshot = await authority.resolve(candidate.token);
  const context = await authority.currentWriteContext(candidate.token, snapshot);
  assert.equal(context.governanceRevision, '1');
  for (const operation of ['queue', 'appeals', 'sanctionQueue', 'audit']) await post(candidate, { operation });
  const restriction = govern(player, 'restrict_publishing');
  await post(candidate, restriction);
  const revoke = govern(candidate, 'revoke_moderator', '1');
  await post(admin, revoke);
  assert.equal(await authority.isCurrent(candidate.token, snapshot), false);
  assert.equal(await authority.currentWriteContext(candidate.token, snapshot), null);
  await assert.rejects(runSql(context, audit), { code: '23514', message: 'SESSION_INVALID' });
  assert.equal((await post(candidate, self)).role, null);
  for (const operation of ['queue', 'appeals', 'sanctionQueue', 'audit']) await post(candidate, { operation }, 403);
  await post(candidate, restriction, 403);
  const denied = govern(player, 'lift_publishing', '1');
  await post(candidate, denied, 403);
  assert.deepEqual(await ledger(denied.requestId), { receipts: 0, actions: 0, badges: 0 });
  await post(admin, govern(candidate, 'appoint_moderator'), 409);
  await post(admin, govern(candidate, 'appoint_moderator', '2'));
  assert.equal((await post(candidate, self)).role, 'moderator');
  await assert.rejects(runSql(context, audit), { code: '23514', message: 'SESSION_INVALID' });
  assert.equal((await contextFor(candidate)).governanceRevision, '3');
});

test('game commands and the SQL bridge cannot create, demote or sanction an administrator', async () => {
  const peer = await identity({ administrator: true }), player = await identity();
  const context = await contextFor(admin);
  for (const action of ['appoint_administrator', 'revoke_administrator', 'administrator', 'set_role']) {
    const invalid = govern(player, action);
    await post(admin, invalid, 400);
    await assert.rejects(runSql(context, invalid), { code: '23514', message: 'INVALID_GOVERNANCE_ACTION' });
    assert.deepEqual(await ledger(invalid.requestId), { receipts: 0, actions: 0, badges: 0 });
  }
  for (const target of [admin, peer]) {
    for (const action of ['appoint_moderator', 'revoke_moderator', 'restrict_publishing', 'lift_publishing', 'ban']) {
      const invalid = govern(target, action, '1');
      await post(admin, invalid, 403);
      assert.deepEqual(await ledger(invalid.requestId), { receipts: 0, actions: 0, badges: 0 });
    }
    assert.equal((await post(target, self)).role, 'administrator');
  }
  await post(admin, { ...govern(player, 'appoint_moderator'), role: 'administrator' }, 400);
  assert.equal((await post(player, self)).role, null);
  const prior = await contextFor(peer);
  await db.query("UPDATE erafield_private.accounts SET role='player' WHERE account_id=$1", [peer.accountId]);
  await assert.rejects(runSql(prior, audit), { code: '23514', message: 'SESSION_INVALID' });
  await post(peer, audit, 403);
  assert.equal((await post(peer, self)).role, null);
});

test('moderators cannot appoint or revoke peers, ban permanently, award badges or alter administrators', async () => {
  const mod = await identity(), peer = await identity(), player = await identity();
  await post(admin, govern(mod, 'appoint_moderator'));
  await post(admin, govern(peer, 'appoint_moderator'));
  for (const denied of [govern(player, 'appoint_moderator'), govern(peer, 'revoke_moderator', '1'),
    govern(player, 'ban'), govern(admin, 'restrict_publishing', '1'), award(player), award(player, 'revoke')]) {
    await post(mod, denied, 403);
    assert.deepEqual(await ledger(denied.requestId), { receipts: 0, actions: 0, badges: 0 });
  }
  assert.equal((await post(peer, self)).role, 'moderator');
  assert.equal((await post(admin, self)).role, 'administrator');
  assert.equal((await post(player, self)).role, null);
});

test('catalogue request, receipt, display and role projection across the real bridge',async()=>{
  const player=await identity(),viewer=await identity({linked:false,mfa:false});
  const dev={...award(player),badge:'developer'};
  const designer={...award(player,'award','1'),badge:'verified_designer'};
  const choose=(badges,revision='2')=>({operation:'selectBadges',badges,revision,requestId:id()});
  const first=await post(admin,dev);
  assert.deepEqual(await post(admin,dev),first);
  await post(admin,{...dev,badge:'verified_designer'},409);
  await post(admin,designer);
  for(const invalid of [['moderator'],['administrator'],['developer','developer'],['developer',null]])
    await post(player,choose(invalid),400);
  const selected=['developer','verified_designer'];
  await post(player,choose(selected));
  assert.deepEqual((await post(player,self)).displayed,selected);
  assert.deepEqual((await post(viewer,indicators(player))).items[0],{accountId:player.accountId,displayed:selected,staffRole:null});
  await post(player,audit,403);
  await post(admin,{...award(player,'revoke','3'),badge:'developer'});
  assert.deepEqual((await post(player,self)).displayed,['verified_designer']);
});

test('cosmetic display survives renames and authority changes but neither confers nor preserves authority', async () => {
  const subject = await identity(), viewer = await identity({ linked: false, mfa: false });
  const choose = revision => ({ operation: 'selectBadges', requestId: id(), badges: [badge], revision });
  const indicator = async () => (await post(viewer, indicators(subject))).items[0];
  const initial = await authority.resolve(subject.token);
  const grant = award(subject);
  await post(subject, choose('0'), 403);
  await post(admin, { ...grant, badge: 'administrator' }, 400);
  const awarded = await post(admin, grant);
  assert.deepEqual(await post(admin, grant), awarded);
  assert.deepEqual(await ledger(grant.requestId), { receipts: 1, actions: 0, badges: 1 });
  await post(admin, { ...grant, action: 'revoke' }, 409);
  assert.deepEqual(await indicator(), { accountId: subject.accountId, displayed: [], staffRole: null });
  await post(viewer, { ...choose('1'), accountId: subject.accountId }, 400);
  await post(viewer, choose('0'), 403);
  await post(subject, choose('1'));
  assert.equal(await authority.isCurrent(subject.token, initial), true);
  assert.deepEqual(await indicator(), { accountId: subject.accountId, displayed: [badge], staffRole: null });
  await post(subject, audit, 403);
  await db.query("UPDATE erafield_private.accounts SET username='RenamedIdentity' WHERE account_id=$1", [subject.accountId]);
  const account = await post(admin, { operation: 'account', accountId: subject.accountId });
  assert.equal(account.username, 'RenamedIdentity');
  assert.equal(account.revision, '0');
  assert.equal(account.badgeRevision, '2');
  assert.deepEqual(account.badges, [badge]);
  await post(admin, govern(subject, 'appoint_moderator'));
  assert.equal((await indicator()).staffRole, 'moderator');
  await post(admin, govern(subject, 'revoke_moderator', '1'));
  assert.deepEqual(await indicator(), { accountId: subject.accountId, displayed: [badge], staffRole: null });
  await post(subject, audit, 403);
  await post(admin, award(subject, 'revoke', '1'), 409);
  await post(admin, award(subject, 'revoke', '2'));
  assert.deepEqual(await indicator(), { accountId: subject.accountId, displayed: [], staffRole: null });
  await post(admin, award(subject, 'award', '3'));
  await post(subject, choose('1'), 409);
  const final = await post(subject, self);
  assert.equal(final.role, null);
  assert.deepEqual(final.displayed, []);
  assert.equal((await contextFor(subject)).governanceRevision, '2');
});

test('Discord is optional and its loss does not block staff or grant authority', async () => {
  const candidate = await identity({ linked: false });
  const grant = govern(candidate, 'appoint_moderator');
  // A staff account may be appointed without any Discord link.
  await post(candidate, audit, 403);
  await post(admin, grant);
  const held = await contextFor(candidate);
  assert.equal((await post(candidate, self)).role, 'moderator');
  // Only after the unlinked appointment succeeds, simulate joining and leaving.
  await observe(candidate, true);
  await observe(candidate, false);
  assert.equal((await post(candidate, self)).role, 'moderator');
  assert.equal((await post(admin, indicators(candidate))).items[0].staffRole, 'moderator');
  await post(candidate, audit);
  await runSql(held, audit);
  await post(admin, govern(candidate, 'revoke_moderator', '1'));
  await observe(candidate, true);
  await post(candidate, audit, 403);
});

test('server and SQL both reject forged assurance, mixed identity and revoked sessions', async () => {
  const missing = await identity({ administrator: true, mfa: false });
  const other = await identity({ administrator: true });
  const held = await contextFor(other);
  const plain = await contextFor(missing);
  assert.equal((await post(missing, self)).role, null);
  await post(missing, audit, 403);
  await post(missing, { ...audit, aal2: true }, 400);
  await post(missing, { ...audit, actor: other.accountId }, 400);
  for (const context of [{ ...plain, aal2: true }, { ...held, subject: missing.subject },
    { ...held, sessionId: missing.sessionId }, { ...held, accountId: missing.accountId },
    { ...held, expiresEpoch: 0 }, { ...held, governanceRevision: '0' }]) {
    await assert.rejects(runSql(context, audit), { code: '23514', message: 'SESSION_INVALID' });
  }
  const different = { token: 'qa.' + id() + '.fixture' };
  const existing = claims.get(other.token);
  for (const patch of [{ sub: missing.subject }, { session_id: missing.sessionId },
    { aal: 'aal1' }, { exp: 1 }, { iss: 'https://other.invalid' }]) {
    claims.set(different.token, { ...existing, ...patch });
    await post(different, audit, 401);
  }
  await post(other, audit);
  await db.query("UPDATE auth.mfa_factors SET status='unverified' WHERE id=$1", [other.factor]);
  await post(other, audit, 401);
  await assert.rejects(runSql(held, audit), { code: '23514', message: 'SESSION_INVALID' });
  await db.query("UPDATE auth.mfa_factors SET status='verified' WHERE id=$1", [other.factor]);
  await post(other, audit);
  await db.query('DELETE FROM auth.sessions WHERE id=$1', [other.sessionId]);
  await post(other, self, 401);
  await assert.rejects(runSql(held, audit), { code: '23514', message: 'SESSION_INVALID' });
});

test('ordinary database callers cannot edit roles, call governance internals or impersonate the Community service', async () => {
  const functions = ['community_dispatch(uuid,bigint,boolean,boolean,jsonb)', 'community_governance(uuid,jsonb)',
    'apply_account_governance(uuid,uuid,uuid,text,text,text,timestamptz,bigint,integer,text)'];
  for (const role of ['anon', 'authenticated', 'service_role', 'erafield_session_login',
    'erafield_content_login', 'erafield_community_login']) {
    const permissions = await one(`
      SELECT has_column_privilege($1,'erafield_private.accounts','role','UPDATE') AS update_role,
        has_table_privilege($1,'erafield_private.community_badge_events','INSERT,UPDATE,DELETE') AS edit_badges,
        has_function_privilege($1,'erafield_community_bridge.perform_action(text,uuid,uuid,uuid,bigint,boolean,bigint,jsonb)','EXECUTE') AS bridge,
        (SELECT bool_or(has_function_privilege($1,'erafield_private.'||name,'EXECUTE')) FROM unnest($2::text[]) name) AS internal
    `, [role, functions]);
    assert.deepEqual(permissions, { update_role: false, edit_badges: false,
      bridge: role === 'erafield_community_login', internal: false }, role);
  }
  assert.equal((await one("SELECT rolcanlogin FROM pg_roles WHERE rolname='erafield_community_login'")).rolcanlogin, false);
  await assert.rejects(community.transaction(tx => tx.query(
    "UPDATE erafield_private.accounts SET role='administrator' WHERE account_id=$1", [admin.accountId]
  )), { code: '42501' });
});
