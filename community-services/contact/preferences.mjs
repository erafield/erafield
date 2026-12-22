import {createHash, randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';

const notice = 'contact-v1';
const requestPath = '/contact/preferences';
const confirmPath = '/contact/confirm';
const assets = new Map([
  ['/contact/', ['index.html', 'text/html; charset=utf-8']],
  ['/contact/preferences.css', ['preferences.css', 'text/css; charset=utf-8']],
  ['/contact/preferences.js', ['preferences.js', 'text/javascript; charset=utf-8']],
]);
const responseHeaders = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
};
export const contactBodyLimit = 1024;
export const contactRoute = pathname => assets.has(pathname) ? 'GET' :
  (pathname === requestPath || pathname === confirmPath ? 'POST' : null);

const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const emailPattern = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const digest = token => createHash('sha256').update(token).digest('hex');
const exact = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const result = (status, data = null, extra = {}) => new Response(
  data === null ? null : JSON.stringify(data),
  {status, headers: {...responseHeaders, ...(data === null ? {} : {'Content-Type': 'application/json; charset=utf-8'}), ...extra}},
);

function validAddress(email) {
  return email.length <= 254 && email.indexOf('@') <= 64 && emailPattern.test(email);
}

export function createContactPreferencesHandler({origin, database, sendConfirmation}) {
  if (new URL(origin).origin !== origin || typeof database?.query !== 'function' ||
    typeof sendConfirmation !== 'function') {
    throw Error('INVALID_CONTACT_PREFERENCES_CONFIGURATION');
  }
  const files = new Map([...assets].map(([pathname, [name, type]]) => [
    pathname, {body: readFileSync(new URL(name, import.meta.url)), type},
  ]));

  return async function contactPreferences(request) {
    const url = new URL(request.url);
    const method = contactRoute(url.pathname);
    if (url.origin !== origin || !method || url.search) return result(404);
    if (request.method !== method) return result(405, null, {Allow: method});
    if (method === 'GET') {
      const file = files.get(url.pathname);
      return new Response(file.body, {headers: {...responseHeaders, 'Content-Type': file.type}});
    }

    if (request.headers.get('origin') !== origin) return result(403);
    if (request.headers.get('content-type') !== 'application/json') return result(415);
    const length = request.headers.get('content-length') ?? '';
    if (!/^[1-9][0-9]{0,3}$/.test(length) || Number(length) > contactBodyLimit) return result(400);
    let body;
    try {
      const input = await request.arrayBuffer();
      if (input.byteLength !== Number(length)) return result(400);
      body = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(input));
    } catch {
      return result(400);
    }

    try {
      if (url.pathname === confirmPath) {
        if (!exact(body, ['token']) || typeof body.token !== 'string' || !tokenPattern.test(body.token)) {
          return result(400);
        }
        const {rows} = await database.query(
          'SELECT erafield_contact.confirm_change($1) AS confirmed', [digest(body.token)],
        );
        return result(rows[0]?.confirmed === true ? 204 : 409);
      }

      if (!exact(body, ['email', 'qaOutreach', 'announcements']) || typeof body.email !== 'string' ||
        typeof body.qaOutreach !== 'boolean' || typeof body.announcements !== 'boolean') {
        return result(400);
      }
      const email = body.email.trim().toLowerCase();
      if (!email && !body.qaOutreach && !body.announcements) return result(204);
      if (!validAddress(email)) return result(400);
      if (request.signal.aborted) return result(503);

      const token = randomBytes(32).toString('base64url');
      const {rows} = await database.query(
        'SELECT erafield_contact.request_change($1, $2, $3, $4, $5) AS admitted',
        [email, digest(token), body.qaOutreach, body.announcements, notice],
      );
      if (rows[0]?.admitted === true && !request.signal.aborted) {
        // The fragment never reaches HTTP access logs. A separate POST changes consent.
        await sendConfirmation({
          email, qaOutreach: body.qaOutreach, announcements: body.announcements,
          confirmationUrl: origin + '/contact/#verify=' + token, signal: request.signal,
        });
      }
      // The response does not reveal whether this address already has preferences.
      return result(202);
    } catch {
      // Database and mail errors can contain contact details.
      return result(503);
    }
  };
}

export function createContactResendMailer({sender, apiKey, fetchImpl = globalThis.fetch}) {
  if (typeof sender !== 'string' || !/^[a-z0-9][a-z0-9._+-]{0,63}@(?:[a-z0-9-]+\.)*erafield\.net$/.test(sender) ||
    typeof apiKey !== 'string' || !/^re_[A-Za-z0-9_]{8,200}$/.test(apiKey) || typeof fetchImpl !== 'function') {
    throw Error('INVALID_CONTACT_MAIL_CONFIGURATION');
  }
  return async ({email, qaOutreach, announcements, confirmationUrl, signal}) => {
    const response = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(4500)]),
      headers: {Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json'},
      body: JSON.stringify({
        from: sender,
        to: [email],
        subject: 'Confirm your Erafield email preferences',
        text: 'QA outreach: ' + (qaOutreach ? 'On' : 'Off') +
          '\nErafield announcements: ' + (announcements ? 'On' : 'Off') +
          '\n\nOpen this link within one hour to confirm these choices.\n\n' +
          confirmationUrl + '\n\nIf you did not request this, you can ignore this message.',
      }),
    });
    await response.body?.cancel();
    if (!response.ok) throw Error('CONTACT_MAIL_UNAVAILABLE');
  };
}
