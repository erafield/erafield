import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID as id, createHash } from 'node:crypto';
import { createReleaseBrowserGateway, BROWSER_RELEASE_ORIGIN as origin } from './gateway.mjs';

// Real PKCE and MFA SDK with wholly synthetic, pinned in-process transports.
// The canonical account service rejects AAL1 when a verified factor exists.
async function fixture(options = {}) {
  const subject = id(), accountId = id(), factor = id(), challenge = id();
  const token = 'fixture.before.fake', upgraded = 'fixture.after.fake';
  const user = { id: subject, email_confirmed_at: '2021-01-01T00:00:00Z', is_anonymous: false,
    factors: [{ factor_type: 'totp', status: 'verified', id: factor }] };
  const secret = 'fixture-refresh', code = '024680';
  let cookie, epoch, verifier, userOverride, factorChecks = 0;
  const calls = [], application = [], responses = [], providerRequests = [];
  const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
  const session = access_token => ({ access_token, refresh_token: secret, expires_in: 3600, token_type: 'bearer', user });
  const gateway = createReleaseBrowserGateway({
    gameVersion: '0.2.3', publishableKey: 'sb_publishable_isolatedsynthetic',
    async authRequest(req) {
      const url = new URL(req.url);
      providerRequests.push({ origin: url.origin, credentials: req.credentials, redirect: req.redirect, cookie: req.headers.has('cookie') });
      calls.push(url.pathname);
      if (url.pathname === '/auth/v1/token') {
        const { code_verifier } = await req.json();
        verifier = createHash('sha256').update(code_verifier).digest('base64url');
        return json(session(token));
      }
      if (url.pathname === '/auth/v1/user') {
        factorChecks++;
        return json({ ...user, ...options.user, ...userOverride });
      }
      if (url.pathname === '/auth/v1/logout') return new Response(null, { status: 204 });
      if (url.pathname === '/auth/v1/factors/' + factor + '/challenge') {
        return json({ id: challenge, type: 'totp', expires_at: Math.floor(Date.now() / 1000) + 60 });
      }
      if (url.pathname === '/auth/v1/factors/' + factor + '/verify') {
        const input = await req.json();
        if (input.challenge_id !== challenge || input.code !== code) return json({ message: 'Rejected', code: 'invalid' }, 400);
        if (options.wait) await options.wait();
        const value = session(options.unchanged ? token : upgraded);
        if (options.swap) value.user = { ...user, id: id() };
        return json(value);
      }
      throw Error('Unexpected provider request');
    },
    async request(req) {
      const url = new URL(req.url);
      const high = req.headers.get('authorization') === 'Bearer ' + upgraded;
      application.push([url.pathname, high]);
      if (!high || options.unbound) return json({ error: { code: 'SESSION_INVALID' } }, 401);
      if (url.pathname === '/v1/me/session') return json({ schemaVersion: 1, accountId,
        mfaSatisfied: true, profileComplete: true, emailVerified: true, ...options.account });
      if (url.pathname === '/v1/me/profile') return json({ schemaVersion: 1, phase: 'complete', username: 'BrowserFixture' });
      throw Error('Unexpected app route');
    }
  });
  async function send(action, input = {}, extra = {}) {
    const response = await gateway(new Request(origin + '/play-services/' + action, {
      method: 'POST', headers: { origin, 'content-type': 'application/json', 'x-erafield-web': '1',
        'x-erafield-epoch': epoch || '', cookie: cookie || '', ...extra }, body: JSON.stringify(input)
    }));
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = await response.json();
    responses.push(JSON.stringify(body));
    return { status: response.status, cookie: response.headers.get('set-cookie'), body };
  }
  const login = await send('login', { provider: 'google' });
  const url = new URL(login.body.location);
  const callback = await gateway(new Request(url.searchParams.get('redirect_to') + '&code=offline',
    { headers: { cookie: login.cookie.split(';')[0] } }));
  assert.equal(verifier, url.searchParams.get('code_challenge'));
  cookie = callback.headers.getSetCookie()[1].split(';')[0];
  const initial = await send('session');
  epoch = initial.body.authenticatorEpoch;
  return { send, cookie, epoch, initial, calls, application, providerRequests, code,
    replaceUser(value) { userOverride = value; }, checks: () => factorChecks,
    verify: () => send('verify-authenticator', { code }),
    assertPrivate() {
      for (const value of [subject, accountId, factor, challenge, token, upgraded, secret, code]) {
        assert.ok(!responses.some(response => response.includes(value)));
      }
    }
  };
}

test('existing TOTP completes provider sign-in only after independent application verification and cookie rotation', async () => {
  const f = await fixture();
  assert.match(f.epoch, /^[0-9a-f]{32}$/);
  assert.deepEqual(f.initial.body, { phase: 'session_invalid', assurance: null, authenticatorEpoch: f.epoch });
  assert.equal(f.calls.some(path => path.includes('/factors/')), false);
  assert.equal((await f.send('session')).body.authenticatorEpoch, f.epoch);
  for (const action of ['history', 'profile', 'workshop', 'flag']) assert.equal((await f.send(action)).status, 403);
  assert.deepEqual(f.application, [['/v1/me/session', false], ['/v1/me/profile', false]]);
  const response = await f.verify();
  assert.deepEqual(response.body, { phase: 'complete' });
  assert.match(response.cookie, /^__Host-ef-session=[a-f0-9]{64}; Max-Age=28800; Path=\/; HttpOnly; Secure; SameSite=Strict$/);
  const cookie = response.cookie.split(';')[0];
  assert.notEqual(cookie, f.cookie);
  assert.equal((await f.send('session')).status, 401);
  assert.equal((await f.verify()).status, 401);
  const session = (await f.send('session', {}, { cookie })).body;
  assert.equal(session.phase, 'verified');
  assert.equal(session.assurance.mfaSatisfied, true);
  assert.notEqual(session.presentationEpoch, f.epoch);
  assert.equal((await f.send('workshop', {}, { cookie })).status, 409);
  assert.equal(f.calls.filter(path => path.endsWith('/verify')).length, 1);
  assert.equal(f.checks(), 3);
  assert.ok(f.application.some(([route, high]) => route === '/v1/me/session' && high));
  for (const req of f.providerRequests) assert.deepEqual(req, {
    origin: 'https://dojiwnpjggufhpimpzmz.supabase.co', credentials: 'omit', redirect: 'error', cookie: false
  });
  f.assertPrivate();
});

test('same-origin, epoch, exact six-digit input and attempt limits apply before provider verification', async () => {
  const f = await fixture();
  for (const headers of [{ origin: 'https://foreign.invalid' }, { 'sec-fetch-site': 'cross-site' }, { 'x-erafield-web': '0' }]) {
    assert.equal((await f.send('verify-authenticator', { code: f.code }, headers)).status, 403);
  }
  assert.equal((await f.send('verify-authenticator', { code: f.code }, { 'x-erafield-epoch': 'previous' })).status, 409);
  for (const input of [{ code: '12345' }, { code: 123456 }, { code: '1234567' }, { code: f.code, factorId: 'other' }]) {
    assert.equal((await f.send('verify-authenticator', input)).status, 400);
  }
  assert.equal(f.calls.some(path => path.includes('/factors/')), false);
  for (let i = 0; i < 4; i++) assert.equal((await f.send('verify-authenticator', { code: '999999' })).body.phase, 'rejected');
  assert.equal((await f.send('verify-authenticator', { code: '999999' })).body.phase, 'session_changed');
  assert.equal((await f.verify()).status, 401);
  assert.equal(f.calls.filter(path => path.endsWith('/verify')).length, 5);
  f.assertPrivate();
});

test('provider discovery cannot authorize account access or enroll a factor', async () => {
  const totp = { status: 'verified', factor_type: 'totp', id: id() };
  for (const user of [{ email_confirmed_at: null }, { id: id() }, { is_anonymous: true }, { factors: [] },
    { factors: [{ ...totp, status: 'unverified' }] }, { factors: [{ ...totp, factor_type: 'phone' }] },
    { factors: [totp, { ...totp, id: id() }] }]) {
    const f = await fixture({ user });
    assert.equal(f.initial.status, 401);
    assert.equal(f.epoch, undefined);
    assert.equal(f.calls.some(path => path.includes('/factors')), false);
  }
  const f = await fixture();
  f.replaceUser({ factors: [] });
  assert.equal((await f.verify()).status, 409);
  assert.equal(f.calls.some(path => path.includes('/factors/')), false);
});

test('canonical binding, subject, token rotation, verified profile and MFA are all required', async () => {
  for (const option of [{ unbound: true }, { swap: true }, { unchanged: true }, { account: { emailVerified: false } },
    { account: { mfaSatisfied: false } }, { account: { profileComplete: false } }]) {
    const f = await fixture(option);
    const verification = await f.verify();
    assert.equal(verification.status, 409);
    assert.equal(verification.cookie, null);
    assert.equal((await f.send('session')).status, 401);
    f.assertPrivate();
  }
});

test('single-flight and cancellation discard late provider success without granting a new session', async () => {
  const entered = Promise.withResolvers(), held = Promise.withResolvers();
  const f = await fixture({ wait: () => { entered.resolve(); return held.promise; } });
  const pending = f.verify();
  await entered.promise;
  assert.equal((await f.verify()).status, 429);
  assert.equal((await f.send('logout')).status, 200);
  held.resolve();
  const result = await pending;
  assert.equal(result.status, 409);
  assert.equal(result.cookie, null);
  assert.equal((await f.send('session')).status, 401);
  f.assertPrivate();
});
