import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {readFile} from 'node:fs/promises';
import {Readable} from 'node:stream';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {createAlphaNodeReadIngress} from '../api/alphaNodeReadIngress.mjs';
import {createContactPreferencesHandler, createContactResendMailer} from '../contact/preferences.mjs';
import {parseProductionDeployment} from '../deploy/productionDeploymentConfig.mjs';

const origin = 'https://api.erafield.net';
const migration = await readFile(new URL('../database/access/contact_preferences_candidate.sql', import.meta.url), 'utf8');
const email = 'person@example.test';
const newsEmail = 'news@example.test';

function requestInput(path, data, options = {}) {
  const body = data === undefined ? undefined : Buffer.from(JSON.stringify(data));
  const headers = {
    Host: new URL(origin).host,
    ...(body ? {Origin: origin, 'Content-Type': 'application/json', 'Content-Length': String(body.length)} : {}),
    ...options.headers,
  };
  const request = Readable.from(body ? [body] : []);
  Object.assign(request, {
    url: path, method: options.method ?? (body ? 'POST' : 'GET'), complete: true,
    rawHeaders: Object.entries(headers).filter(([, value]) => value !== undefined).flat(),
    socket: {encrypted: true, remoteAddress: '127.0.0.1'}, httpVersion: '1.1',
  });
  return request;
}

async function call(ingress, path, data, options) {
  const response = new EventEmitter();
  response.writeHead = (status, headers) => Object.assign(response, {status, headers, headersSent: true});
  response.end = body => Object.assign(response, {body: body.toString(), writableEnded: true});
  await ingress(requestInput(path, data, options), response);
  return response;
}

test('Erafield TLS ingress and private storage handle the contact lifecycle with synthetic addresses', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;');
  await db.exec(migration);
  const as = async (role, query, args) => {
    await db.exec('SET ROLE ' + role);
    try { return await db.query(query, args); }
    finally { await db.exec('RESET ROLE'); }
  };
  const database = {query: (query, params) => as('erafield_contact_login', query, params)};
  const sent = [];
  const contactPreferences = createContactPreferencesHandler({
    origin, database, sendConfirmation: async message => { sent.push(message); },
  });
  const ordinary = () => Response.json({route: 'ordinary'}, {headers: {'Cache-Control': 'no-store'}});
  const ingress = createAlphaNodeReadIngress({origin, production: true, handle: ordinary, contactPreferences});
  const open = (path, body, options) => call(ingress, path, body, options);
  const addresses = async role => (await as(role, 'SELECT email FROM erafield_contact.preferences ORDER BY email')).rows.map(row => row.email);
  const token = message => new URL(message.confirmationUrl).hash.slice('#verify='.length);
  const submit = (address, qaOutreach, announcements) =>
    open('/contact/preferences', {email: address, qaOutreach, announcements});
  const confirm = message => open('/contact/confirm', {token: token(message)});

  const landing = await open('/contact/', undefined, {headers: {'Sec-Fetch-Site': 'cross-site'}});
  assert.equal(landing.status, 200);
  assert.match(landing.headers['content-type'], /^text\/html/);
  assert.equal(landing.headers['referrer-policy'], 'no-referrer');
  assert.match(landing.headers['content-security-policy'], /connect-src 'self'/);
  assert.match(landing.body, /id="qa-outreach"/);
  assert.match(landing.body, /id="announcements"/);
  assert.doesNotMatch(landing.body, /type="checkbox"[^>]+ checked/);
  assert.equal((await open('/contact/preferences.css')).status, 200);
  assert.equal((await open('/contact/preferences.js')).status, 200);
  assert.equal((await open('/v1/me/account', undefined, {headers: {'Sec-Fetch-Site': 'cross-site'}})).status, 403);
  assert.equal((await open('/contact/preferences')).status, 405);
  assert.equal((await open('/contact/preferences', {email, qaOutreach: true, announcements: false}, {
    headers: {Origin: 'https://example.test', 'Sec-Fetch-Site': 'cross-site'},
  })).status, 403);
  assert.equal((await open('/contact/preferences', {email, qaOutreach: true, announcements: false}, {
    headers: {Origin: undefined, 'Content-Type': 'text/plain'},
  })).status, 403);
  assert.equal((await open('/contact/preferences', {email: '', qaOutreach: false, announcements: false}, {
    headers: {Origin: undefined, 'Sec-Fetch-Site': 'same-origin'},
  })).status, 204);
  assert.equal((await open('/contact/preferences', {email, qaOutreach: true, announcements: false, discordId: 'test'})).status, 400);
  assert.equal((await submit('bad-address', true, false)).status, 400);
  assert.equal((await submit('', true, false)).status, 400);
  assert.equal((await submit('', false, false)).status, 204);
  assert.equal((await submit('unknown@example.test', false, false)).status, 202);
  assert.equal(sent.length, 0);

  const accepted = await submit('Person@EXAMPLE.TEST', true, false);
  assert.equal(accepted.status, 202);
  assert.equal(accepted.body, '');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].email, email);
  assert.equal(sent[0].qaOutreach, true);
  assert.equal(sent[0].announcements, false);
  assert.equal(new URL(sent[0].confirmationUrl).search, '');
  const {rows: pending} = await db.query('SELECT token_digest FROM erafield_contact.pending');
  assert.match(pending[0].token_digest, /^[0-9a-f]{64}$/);
  assert.notEqual(pending[0].token_digest, token(sent[0]));
  assert.deepEqual(await addresses('erafield_qa_contact_reader'), []);
  assert.deepEqual(await addresses('erafield_announcement_reader'), []);
  assert.equal((await submit(email, false, true)).status, 202);
  assert.equal(sent.length, 1, 'repeat requests respect the recipient cooldown');

  assert.equal((await confirm(sent[0])).status, 204);
  assert.equal((await confirm(sent[0])).status, 409, 'one confirmation may be used once');
  assert.equal((await submit(newsEmail, false, true)).status, 202);
  assert.equal((await confirm(sent[1])).status, 204);
  assert.deepEqual(await addresses('erafield_qa_contact_reader'), [email]);
  assert.deepEqual(await addresses('erafield_announcement_reader'), [newsEmail]);
  assert.equal((await submit(email, true, true)).status, 202);
  assert.deepEqual(await addresses('erafield_announcement_reader'), [newsEmail]);
  assert.equal((await confirm(sent[2])).status, 204);
  assert.deepEqual(await addresses('erafield_announcement_reader'), [newsEmail, email]);

  assert.equal((await submit(email, false, false)).status, 202);
  assert.equal((await confirm(sent[3])).status, 204);
  assert.deepEqual(await addresses('erafield_qa_contact_reader'), []);
  assert.deepEqual(await addresses('erafield_announcement_reader'), [newsEmail]);
  await submit('expired@example.test', true, false);
  await db.exec("UPDATE erafield_contact.pending SET requested_at = now() - interval '2 hours'");
  assert.equal((await confirm(sent[4])).status, 409);
  assert.deepEqual(await addresses('erafield_qa_contact_reader'), []);

  for (const role of ['anon', 'authenticated', 'service_role', 'erafield_contact_login']) {
    await assert.rejects(addresses(role), {code: '42501'});
  }
  for (const role of ['anon', 'authenticated', 'service_role', 'erafield_qa_contact_reader']) {
    await assert.rejects(as(role, 'SELECT erafield_contact.confirm_change($1)', ['a'.repeat(64)]), {code: '42501'});
  }
  await assert.rejects(as('erafield_announcement_reader', 'SELECT * FROM erafield_contact.pending'), {code: '42501'});

  const defaultIngress = createAlphaNodeReadIngress({origin, production: true, handle: ordinary});
  assert.equal((await call(defaultIngress, '/contact/', undefined, {headers: {'Sec-Fetch-Site': 'cross-site'}})).status, 403);
  assert.equal((await call(defaultIngress, '/contact/preferences', {email, qaOutreach: true, announcements: true})).status, 405);
});

test('mail adapter sends one confirmation only through the fake provider', async () => {
  const captured = [];
  const send = createContactResendMailer({
    sender: 'contact@erafield.net', apiKey: 're_SYNTHETIC_TEST_ONLY', fetchImpl: async (url, options) => {
      captured.push({url, method: options.method, redirect: options.redirect, payload: JSON.parse(options.body)});
      return new Response(null, {status: 202});
    },
  });
  await send({
    email, qaOutreach: true, announcements: false,
    confirmationUrl: origin + '/contact/#verify=' + 'a'.repeat(43), signal: new AbortController().signal,
  });
  assert.equal(captured.length, 1);
  const [{url, method, redirect, payload}] = captured;
  assert.equal(url, 'https://api.resend.com/emails');
  assert.equal(method, 'POST');
  assert.equal(redirect, 'error');
  assert.deepEqual(payload.to, [email]);
  assert.match(payload.text, /QA outreach: On\nErafield announcements: Off/);
  assert.ok(!JSON.stringify(payload).includes('re_SYNTHETIC_TEST_ONLY'));
});

test('the existing production deployment configuration remains closed unless explicitly enabled', () => {
  const baseline = {
    schema: 'erafield-production-deployment/1', origin, mode: 'accounts', publishableKey: 'sb_publishable_synthetic',
    storage: null, admission: null,
  };
  assert.equal(parseProductionDeployment(baseline).contactPreferences, undefined);
  assert.equal(parseProductionDeployment({...baseline, contactPreferences: true}).contactPreferences, true);
  assert.throws(() => parseProductionDeployment({...baseline, contactPreferences: false}), /INVALID_PRODUCTION_CONFIG/);
  assert.throws(() => parseProductionDeployment({...baseline, contactPreferences: true, unknown: true}), /INVALID_PRODUCTION_CONFIG/);
});
