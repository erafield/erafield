import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { randomUUID as id } from 'node:crypto';
import { installNativeWorkshopLifecycleBridge } from './erafieldNativeWorkshopLifecycleBridge.mjs';
import { validLaneCall, validLaneReply } from './erafieldAuthLaneProtocol.mjs';
import { createWorkshopLifecycleClient } from '../community-services/client/workshopLifecycleClient.mjs';
import * as contract from '../community-services/api/workshopLifecycleContract.mjs';
import { createErafieldAccountController } from '../src/runtime/erafieldAccountController.js';
import { registerNativeWorkshopPresentation } from '../src/runtime/erafieldNativeWorkshopPresentation.js';

const channel = 'erafield:workshop-lifecycle:action';
const origin = 'http://127.0.0.1:4180';
const command = payload => ({ operation: 'community', payload });

// No process, Electron window or provider. The real IPC bridge, native
// presentation, lane validators and lifecycle client use a synthetic frame.
async function fixture(t) {
  const handlers = new Map(), listeners = new Set(), requests = [], lanes = [];
  const contents = Object.assign(new EventEmitter(), { mainFrame: { url: origin + '/' }, isDestroyed: () => false });
  const event = { sender: contents, senderFrame: contents.mainFrame };
  const account = { accountId: id(), emailVerified: true, profileComplete: true, mfaSatisfied: true };
  let snapshot = { phase: 'verified', account }, respond;
  const sessionClient = { getState: () => snapshot, verify: async () => snapshot, invalidate() {} };
  const subscribeSessionChange = fn => { listeners.add(fn); return () => listeners.delete(fn); };
  const workshop = createWorkshopLifecycleClient({
    getAccountState: sessionClient.getState,
    getSession: async () => ({ data: { session: { access_token: 'fixture.native.fake' } } }),
    ordinaryWorkshop: true, savedScenarios: true,
    async request(request) {
      const headers = { 'cache-control': 'no-store' };
      if (new URL(request.url).pathname === '/v1/me/session') {
        return Response.json({ schemaVersion: 1, ...account }, { headers });
      }
      const body = await request.json();
      requests.push({ path: new URL(request.url).pathname, body,
        authorized: request.headers.get('authorization') === 'Bearer fixture.native.fake' });
      const result = await respond(body.payload);
      if (result instanceof Response) return result;
      return Response.json({ schemaVersion: 1, operation: body.operation, result }, { headers });
    }
  });
  const bridge = installNativeWorkshopLifecycleBridge({
    ipcMain: { handle: (name, fn) => handlers.set(name, fn), removeHandler: name => handlers.delete(name) },
    webContents: contents, accountRuntime: { sessionClient, subscribeSessionChange },
    workshop: {
      async action(input) {
        const accepted = validLaneCall('workshopAction', [input], {});
        const reply = await workshop.action(input);
        lanes.push({ accepted, valid: validLaneReply('workshopAction', reply) });
        return reply;
      },
      reviews: workshop.reviews, invalidate: workshop.invalidate
    },
    workshopContract: contract, assertAdmitted: scope => scope === 'workshop'
  });
  const controller = createErafieldAccountController({ sessionClient, subscribeSessionChange });
  await controller.verify();
  const invoke = (input, frame = event) => handlers.get(channel)(frame, structuredClone(input));
  const api = registerNativeWorkshopPresentation({ controller, desktop: true, currentOrigin: origin,
    workshop: { action: invoke, reviews: workshop.reviews } });
  t.after(() => { api.dispose(); controller.dispose(); bridge.dispose(); assert.equal(handlers.size, 0); });
  return { api, invoke, event, contents, handlers, requests, lanes, account,
    reply(fn) { respond = fn; },
    signOut() { snapshot = { phase: 'signed_out', account: null }; for (const listener of listeners) listener(); }
  };
}

test('Community uses the existing native Workshop channel and validates targets in both directions', async t => {
  const f = await fixture(t);
  assert.equal(f.handlers.has('erafield:staff-moderation:run'), false);
  const target = id();
  const input = { operation: 'indicators', revisionIds: [target] };
  f.reply(() => ({ items: [{ revisionId: target, staffRole: 'moderator', displayed: ['closed_beta_tester'] }] }));
  assert.deepEqual(await f.api.community(input), { ok: true, value: {
    items: [{ revisionId: target, staffRole: 'moderator', displayed: ['closed_beta_tester'] }]
  } });
  assert.deepEqual(f.requests, [{ path: '/v1/workshop/actions', body: command(input), authorized: true }]);
  assert.deepEqual(f.lanes, [{ accepted: true, valid: true }]);
  f.reply(() => ({ items: [{ revisionId: id(), staffRole: 'administrator', displayed: [] }] }));
  assert.deepEqual(await f.api.community(input), { ok: false, code: 'unavailable' });
  f.reply(() => ({ items: [{ revisionId: target, accountId: id(), staffRole: 'moderator', displayed: [] }] }));
  assert.equal((await f.api.community(input)).ok, false);
});

test('native lanes admit maximum badge payloads without relaxing the Workshop request cap', async t => {
  const f = await fixture(t);
  const details = { name: '🌎'.repeat(40), description: '🌎'.repeat(240), reason: '🌎'.repeat(500),
    color: '#ac9343', priority: 999 };
  // Only test the envelope here. Real PNG decoding happens at the API boundary.
  const create = { operation: 'badgeManage', action: 'create', badge: null, requestId: id(), revision: '0',
    ...details, image: 'iVBORw0KGgoAAAANSUhEUgAAAEAAAABA'.padEnd(12288, 'A') };
  const receipt = { eventId: id() };
  f.reply(() => receipt);
  assert.deepEqual(await f.api.community(create), { ok: true, value: receipt });
  assert.deepEqual(f.requests[0].body, command(create));
  const accountIds = Array.from({ length: 100 }, () => id());
  const displayed = Array.from({ length: 32 }, () => 'custom_' + id().replaceAll('-', ''));
  const indicators = { items: accountIds.map(accountId => ({ accountId, staffRole: null, displayed })) };
  f.reply(() => indicators);
  assert.deepEqual(await f.api.community({ operation: 'indicators', accountIds, badgeCatalog: true }),
    { ok: true, value: indicators });
  assert.deepEqual(f.lanes, [{ accepted: true, valid: true }, { accepted: true, valid: true }]);
  assert.equal((await f.api.community({ ...create, image: create.image + 'AAAA' })).code, 'invalid_input');
  assert.equal(f.requests.length, 2);
});

test('directory requests and old self-hint rejections survive strict native IPC validation', async t => {
  const f = await fixture(t);
  const item = { accountId: id(), username: 'Match_Player', role: 'moderator', status: 'active', until: null, badges: [] };
  const page = { items: [item], next: null };
  const payload = { operation: 'directory', query: item.accountId, after: null };
  f.reply(() => page);
  assert.deepEqual(await f.api.community(payload), { ok: true, value: page });
  assert.deepEqual(f.requests, [{ path: '/v1/workshop/actions', body: command(payload), authorized: true }]);
  assert.deepEqual(f.lanes, [{ accepted: true, valid: true }]);
  f.reply(() => ({ items: [{ ...item, accountId: id() }], next: null }));
  assert.deepEqual(await f.api.community(payload), { ok: false, code: 'unavailable' });
  f.reply(() => Response.json({ error: { code: 'INVALID_BODY' } },
    { status: 400, headers: { 'cache-control': 'no-store' } }));
  assert.deepEqual(await f.api.community({ operation: 'self', staffSetup: true }), { ok: false, code: 'INVALID_BODY' });
});

test('native caller, session and strict command fences reject untrusted input before dispatch', async t => {
  const f = await fixture(t), self = command({ operation: 'self' });
  assert.equal((await f.invoke(self, { ...f.event, senderFrame: { ...f.event.senderFrame } })).phase, 'unavailable');
  assert.equal((await f.invoke(self, { ...f.event, sender: {} })).phase, 'unavailable');
  for (const payload of [
    { operation: 'self', aal2: true }, { operation: 'audit', actor: id() },
    { operation: 'govern', requestId: id(), accountId: id(), action: 'appoint_administrator', revision: '1', reason: 'Fixture' },
    { operation: 'sanctionReview', requestId: id(), appealId: id(), outcome: 'reverse', reason: 'Fixture', revocationDigest: 'a'.repeat(64) }
  ]) assert.equal((await f.invoke(command(payload))).phase, 'invalid_input');
  f.signOut();
  assert.equal((await f.invoke(self)).phase, 'sign_in_required');
  assert.equal(f.requests.length, 0);
});

test('a late read after navigation is discarded and a late mutation after signout stays uncertain', async t => {
  for (const write of [false, true]) {
    const f = await fixture(t);
    const entered = Promise.withResolvers(), held = Promise.withResolvers();
    f.reply(() => { entered.resolve(); return held.promise; });
    const pending = f.invoke(command(write
      ? { operation: 'direct', requestId: id(), target: { kind: 'flag', flagId: id() }, reason: 'Fixture', rule: 'Fixture' }
      : { operation: 'audit' }));
    await entered.promise;
    if (write) f.signOut();
    else f.contents.emit('did-start-loading');
    held.resolve(write ? { decisionId: id() } : { items: [] });
    assert.deepEqual(await pending, { phase: write ? 'outcome_unknown' : 'session_changed' });
    assert.equal(f.requests.length, 1);
  }
});

test('native rejection does not forward upstream details or synthesize success', async t => {
  const f = await fixture(t);
  f.reply(() => Response.json({ error: { code: 'COMMUNITY_FORBIDDEN' } },
    { status: 403, headers: { 'cache-control': 'no-store' } }));
  assert.deepEqual(await f.api.community({ operation: 'audit' }), { ok: false, code: 'COMMUNITY_FORBIDDEN' });
  f.reply(() => Response.json({ error: { code: 'COMMUNITY_FORBIDDEN', detail: 'private' } },
    { status: 403, headers: { 'cache-control': 'no-store' } }));
  assert.deepEqual(await f.api.community({ operation: 'audit' }), { ok: false, code: 'unavailable' });
});

test('optional desktop authenticator travels only with an explicit password sign-in choice',()=>{
 const args=['fixture@example.invalid','Fixture1!','fixture-captcha',false];
 const allowed=(...extra)=>validLaneCall('signInChosen',[...args,...extra],{});
 assert.equal(allowed(),true);
 assert.equal(allowed('012345'),true);
 for(const value of [null,123456,'12345','012345\n','abcdef',{role:'administrator'}])assert.equal(allowed(value),false);
 assert.equal(allowed('012345',true),false);
 assert.equal(validLaneCall('signIn',[...args.slice(0,3),'012345'],{}),false);
});
