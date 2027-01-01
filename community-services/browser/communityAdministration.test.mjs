import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { createBrowserGateway, BROWSER_STAGING_ORIGIN as origin } from './gateway.mjs';
import { createProductionWorkshopLifecycleService } from '../api/productionWorkshopLifecycleService.mjs';
import { createErafieldAssuranceController } from '../../src/runtime/erafieldAccountController.js';
import { registerBrowserWorkshopPresentation } from '../../src/runtime/erafieldNativeWorkshopPresentation.js';

// Exercise the real gateway, lifecycle client, server request shape, and
// renderer presentation. Only provider identity and database replies are fakes.
async function fixture(t, { enabled = true } = {}) {
  const accountId = id(), subject = id(), sessionId = id(), token = 'fixture.browser.fake';
  const issuer = 'https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1';
  const data = { session: { user: { id: subject }, access_token: token } };
  const observations = [], database = [], transport = [];
  let cookie = '', epoch = '', callback, mfa = true, role = 'administrator', responder;
  const snapshot = () => ({ accountId, governanceRevision: '1', emailVerified: true, profileComplete: true });
  const sessionAuthority = {
    resolve: async value => value === token ? snapshot() : null,
    currentWriteContext: async () => ({ issuer, subject, sessionId, accountId, governanceRevision: '1',
      aal2: mfa, expiresEpoch: Math.floor(Date.now() / 1000) + 60 }),
    isCurrent: async value => value === token
  };
  const community = { transaction: run => run({
    async query(statement, args) {
      const payload = JSON.parse(args.at(-1));
      database.push({ statement, args, payload });
      if (responder) return { rows: [{ result: await responder(payload) }] };
      if (payload.operation === 'self') {
        return { rows: [{ result: { accountId, role: mfa ? role : null, badges: [], displayed: [],
          badgeRevision: '0', notices: [], sanctions: [] } }] };
      }
      if (payload.operation === 'audit') {
        if (!mfa || !role) throw Object.assign(Error('STAFF_REQUIRED'), { code: '23514' });
        return { rows: [{ result: { items: [] } }] };
      }
      return { rows: [{ result: { eventId: id() } }] };
    }
  }) };
  const server = createProductionWorkshopLifecycleService({
    origin: 'https://api.erafield.net', ordinaryWorkshop: true, community: enabled ? community : null,
    sessionAuthority, pool: { connect() { throw Error('Wrong database'); } },
    fallback() { throw Error('Wrong route'); }
  });
  const ok = value => Response.json(value, { headers: { 'cache-control': 'no-store' } });
  const gateway = createBrowserGateway({
    origin, gameVersion: '0.2.3',
    authFactory: () => ({
      async signInWithOAuth({ options }) { callback = options.redirectTo; return { data: { url: issuer + '/authorize' } }; },
      async exchangeCodeForSession() { return { data }; },
      async getSession() { return { data }; },
      async signOut() {}
    }),
    async request(request) {
      const path = new URL(request.url).pathname;
      if (path === '/v1/me/session') return ok({ schemaVersion: 1, accountId,
        emailVerified: true, profileComplete: true, mfaSatisfied: mfa });
      if (path === '/v1/me/profile') return ok({ schemaVersion: 1, phase: 'complete', username: 'BrowserFixture' });
      transport.push({ path, method: request.method, cache: request.cache, credentials: request.credentials,
        redirect: request.redirect, cookie: request.headers.has('cookie'), authorized: request.headers.get('authorization') === 'Bearer ' + token });
      return server.handle(request);
    }
  });
  const send = async (path, body = {}, extra = {}) => {
    const response = await gateway(new Request(origin + '/play-services/' + path, {
      method: 'POST', headers: { origin, cookie, 'content-type': 'application/json',
        'x-erafield-web': '1', 'x-erafield-epoch': epoch, ...extra },
      body: JSON.stringify(body)
    }));
    if (path === 'workshop') observations.push(response.headers.get('cache-control'));
    return response;
  };
  const start = await send('login', { provider: 'google' });
  const callbackResult = await gateway(new Request(callback + '&code=fixture', {
    headers: { cookie: start.headers.get('set-cookie').split(';')[0] }
  }));
  cookie = callbackResult.headers.getSetCookie()[1].split(';')[0];
  const controller = createErafieldAssuranceController({
    sessionClient: {
      async verify() {
        const session = await (await send('session')).json();
        epoch = session.presentationEpoch;
        return session;
      },
      invalidate() {}
    },
    subscribeSessionChange: () => () => {}
  });
  await controller.verify();
  assert.equal(controller.getSnapshot().phase, 'verified');
  const presentation = registerBrowserWorkshopPresentation(controller, {
    workshop: { action: async body => (await send('workshop', body)).json() }
  });
  t.after(() => { presentation.dispose(); controller.dispose(); });
  return { send, accountId, subject, sessionId, database, transport, observations,
    call: presentation.community, presentation,
    respond(fn) { responder = fn; }, revoke() { role = null; }, loseMfa() { mfa = false; } };
}

test('browser sends authenticated private Community requests through the dedicated Workshop transaction', async t => {
  const f = await fixture(t);
  const own = await f.call({ operation: 'self' });
  assert.equal(own.ok, true);
  assert.equal(own.value.role, 'administrator');
  assert.equal(own.value.accountId, f.accountId);
  for (const secret of [f.subject, f.sessionId, 'fixture.browser.fake']) assert.ok(!JSON.stringify(own).includes(secret));
  const command = { operation: 'badge', action: 'award', accountId: id(), badge: 'closed_beta_tester',
    requestId: id(), revision: '0', reason: 'Synthetic testing' };
  const result = await f.call(command);
  assert.equal(result.ok, true);
  assert.match(result.value.eventId, /^[a-f0-9-]{36}$/);
  assert.equal(f.database.length, 2);
  assert.deepEqual(f.database[1].payload, command);
  assert.match(f.database[1].statement, /^SELECT erafield_community_bridge\.perform_action\(/);
  assert.deepEqual(f.database[1].args.slice(1, 6), [f.subject, f.sessionId, f.accountId, '1', true]);
  assert.deepEqual(f.observations, ['no-store', 'no-store']);
  for (const request of f.transport) assert.deepEqual(request, { path: '/v1/workshop/actions',
    method: 'POST', cache: 'no-store', credentials: 'omit', redirect: 'error', cookie: false, authorized: true });
  f.revoke();
  assert.equal((await f.call({ operation: 'self' })).value.role, null);
  const rejected = await f.call({ operation: 'audit' });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.code, 'COMMUNITY_FORBIDDEN');
  f.loseMfa();
  assert.equal((await f.call({ operation: 'self' })).value.role, null);
  assert.equal(f.database.at(-1).args[5], false);
});

test('origins, session epochs, malformed identifiers and client authority fail before database dispatch', async t => {
  const f = await fixture(t);
  const command = { operation: 'community', payload: { operation: 'self' } };
  assert.equal((await f.send('workshop', command, { origin: 'https://unrelated.invalid' })).status, 403);
  assert.equal((await f.send('workshop', command, { 'x-erafield-epoch': 'previous' })).status, 409);
  for (const payload of [
    { operation: 'audit', actor: f.accountId }, { operation: 'self', role: 'administrator' },
    { operation: 'account', accountId: 'player-name' }, { operation: 'indicators', accountIds: [id()], revisionIds: [id()] },
    { operation: 'selectBadges', requestId: id(), revision: '0', badges: ['moderator'] }
  ]) assert.equal((await f.call(payload)).code, 'invalid_input');
  assert.equal(f.database.length, 0);
  assert.equal(f.transport.length, 0);
});

test('disabled service and mismatched or private replies fail closed', async t => {
  const closed = await fixture(t, { enabled: false });
  assert.deepEqual(await closed.call({ operation: 'self' }), { ok: false, code: 'COMMUNITY_NOT_ENABLED' });
  assert.equal(closed.database.length, 0);
  const f = await fixture(t);
  const own = (await f.call({ operation: 'self' })).value;
  for (const reply of [{ ...own, accountId: id() }, { ...own, reporterId: id() }, { ...own, displayed: ['closed_beta_tester'] }]) {
    f.respond(() => reply);
    assert.deepEqual(await f.call({ operation: 'self' }), { ok: false, code: 'unavailable' });
  }
  f.respond(() => ({ items: [{ revisionId: id(), staffRole: null, displayed: [], accountId: f.accountId }] }));
  assert.equal((await f.call({ operation: 'indicators', revisionIds: [id()] })).ok, false);
});

test('browser badge catalog reads omit holder counts and batch writes require current MFA', async t => {
  const f = await fixture(t);
  const badge = 'custom_' + id().replaceAll('-', '');
  const entry = { key: badge, name: 'Contributor', description: '', priority: 10, color: '#bca874',
    retired: false, revision: '2', artId: id() };
  const catalog = { operation: 'badgeCatalog', manage: false };
  const batch = { operation: 'badgeBatch', badge, revision: entry.revision, requestId: id(),
    action: 'award', accountIds: [id(), id()], reason: 'Scenario contributions' };
  const receipt = { eventId: id() };
  f.respond(p => p.operation === 'badgeBatch' ? receipt :
    { items: [p.manage ? { ...entry, holders: 2 } : entry], revision: '3' });
  assert.deepEqual(await f.call(catalog), { ok: true, value: { items: [entry], revision: '3' } });
  assert.equal((await f.call({ ...catalog, manage: true })).value.items[0].holders, 2);
  assert.deepEqual(await f.call(batch), { ok: true, value: receipt });
  assert.deepEqual(f.database.at(-1).payload, batch);
  f.loseMfa();
  assert.deepEqual(await f.call({ ...batch, requestId: id() }), { ok: false, code: 'COMMUNITY_FORBIDDEN' });
  assert.deepEqual(await f.call({ ...catalog, manage: true }), { ok: false, code: 'COMMUNITY_FORBIDDEN' });
  assert.equal(f.database.length, 3);
  assert.ok(f.observations.every(value => value === 'no-store'));
});

test('directory search stays on the authenticated no-store browser route and rejects private fields', async t => {
  const f = await fixture(t);
  const page = { items: [{ accountId: id(), username: 'Match_Player', role: 'player', status: 'active',
    until: null, badges: ['verified_designer'] }], next: null };
  const payload = { operation: 'directory', query: '_pLa', after: null };
  f.respond(() => page);
  assert.deepEqual(await f.call(payload), { ok: true, value: page });
  assert.deepEqual(f.database[0].payload, payload);
  assert.deepEqual(f.database[0].args.slice(1, 6), [f.subject, f.sessionId, f.accountId, '1', true]);
  assert.deepEqual(f.observations, ['no-store']);
  assert.deepEqual(f.transport[0], { path: '/v1/workshop/actions', method: 'POST', cache: 'no-store',
    credentials: 'omit', redirect: 'error', cookie: false, authorized: true });
  assert.equal((await f.call({ ...payload, limit: 500 })).code, 'invalid_input');
  assert.equal(f.database.length, 1);
  page.items[0].providerId = id();
  assert.deepEqual(await f.call(payload), { ok: false, code: 'unavailable' });
});

test('a late staff response after browser logout cannot reach another session', async t => {
  const f = await fixture(t);
  const entered = Promise.withResolvers(), held = Promise.withResolvers();
  f.respond(() => { entered.resolve(); return held.promise; });
  const pending = f.call({ operation: 'audit' });
  await entered.promise;
  assert.equal((await f.send('logout')).status, 200);
  held.resolve({ items: [] });
  assert.deepEqual(await pending, { ok: false, code: 'session_changed' });
  assert.equal((await f.send('workshop', { operation: 'community', payload: { operation: 'self' } })).status, 401);
  assert.equal(f.database.length, 1);
});

test('a lost write reply requires receipt reconciliation, never an automatic second write', async t => {
  const f = await fixture(t);
  const payload = { operation: 'selectBadges', revision: '0', requestId: id(), badges: [] };
  f.respond(() => { throw Error('Synthetic lost reply'); });
  assert.deepEqual(await f.call(payload), { ok: false, code: 'outcome_unknown' });
  assert.equal(f.presentation.getSnapshot().pending.requestId, payload.requestId);
  assert.equal((await f.call(payload)).code, 'outcome_unknown');
  assert.equal(f.database.length, 1);
  f.respond(() => ({ recorded: true }));
  assert.equal((await f.presentation.recheck()).phase, 'accepted');
  assert.deepEqual(f.database.at(-1).payload, { operation: 'receipt', originalId: payload.requestId });
  assert.equal(f.presentation.getSnapshot().pending, null);
  assert.equal(f.database.length, 2);
});

test('recipient and queue replies admit typed text but reject nested private data', async t => {
  const f = await fixture(t);
  const own = (await f.call({ operation: 'self' })).value;
  const eventId = id(), recordedAt = new Date().toISOString();
  const notice = { eventId, action: 'restrict_publishing', reason: 'Reason', recordedAt, until: recordedAt };
  const action = { eventId, action: notice.action, reason: notice.reason, until: recordedAt, revision: '2',
    current: true, appealId: id(), outcome: 'uphold', reviewReason: 'Reviewed' };
  const self = (notice, action) => ({ ...own, notices: [notice], sanctions: [action] });
  f.respond(() => self(notice, action));
  assert.equal((await f.call({ operation: 'self' })).ok, true);
  const privateData = { reporterId: id() };
  for (const invalid of [
    self({ ...notice, until: privateData }, action), self(notice, { ...action, reviewReason: privateData }),
    self(notice, { ...action, current: 'true' })
  ]) {
    f.respond(() => invalid);
    assert.deepEqual(await f.call({ operation: 'self' }), { ok: false, code: 'unavailable' });
  }
  const item = { reportId: id(), createdAt: recordedAt, category: 'rights', explanation: 'Reason',
    target: { kind: 'scenario', scenarioId: id(), versionId: id(), title: 'Fixture', version: 1, preview: 'Preview' } };
  f.respond(() => ({ items: [item], nextId: null }));
  assert.deepEqual((await f.call({ operation: 'queue' })).value.items, [item]);
  f.respond(() => ({ items: [{ ...item, category: privateData }], nextId: null }));
  assert.deepEqual(await f.call({ operation: 'queue' }), { ok: false, code: 'unavailable' });
});
