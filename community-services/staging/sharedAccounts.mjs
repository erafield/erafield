// Private staging only. An OAuth-authenticated browser grants an independent,
// short-lived desktop session. The account comes exclusively from the broker.
import { randomBytes } from "node:crypto";
import {sendRestore} from "../browser/restoreEncoding.mjs";
import { Readable } from "node:stream";

const origin = "https://staging.erafield.net";
const random = () => randomBytes(24).toString("base64url");
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const fromProvider = s => s && !s.desktop && s.oauth === true &&
  uuid.test(s.account.id) && /^(Google|Discord)_[a-f0-9]{8}$/.test(s.account.name);
const fail = (res, status = 403) => { res.writeHead(status); res.end(); };
const answer = (res, data) => {
  res.writeHead(200, {"Content-Type":"application/json"});
  res.end(JSON.stringify(data));
};

function page(res, title, inside) {
  res.writeHead(200, {
    "Content-Type":"text/html; charset=utf-8",
    "Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'"
  });
  res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>erafield | ${title}</title><style>
*{box-sizing:border-box}body{background:#121719;color:#f5edda;font:17px/1.5 system-ui;margin:0;min-height:100vh;display:grid;place-items:center}
main{width:min(90vw,490px);padding:30px 0}h1{font:normal 43px/1.15 Georgia,serif;margin:12px 0}
a,small{color:#f3be6c}button,code{font:inherit;display:block;width:100%;margin:16px 0;padding:13px;border-radius:6px;border:0}
button{color:#171912;background:#efb966;font-weight:650;cursor:pointer}button.secondary{color:#f7d8aa;background:#303638}
code{font:16px/1.5 monospace;background:#252b2e;word-break:break-all;user-select:all;text-align:center}
</style><main><small>erafield &nbsp; / &nbsp; PRIVATE STAGING</small><h1>${title}</h1>${inside}
<a href="/play/">Return to the game</a></main></html>`);
}

async function smallBody(req) {
  let text = "";
  for await (const chunk of req) {
    text += chunk;
    if (text.length > 256) throw Error("Input too long");
  }
  return text;
}

export function createSharedAccounts({ active, open, now = Date.now }) {
  const links = new Map(), attempts = new Map();
  const valid = s => s && s.until > now() && active.get(s.key) === s;
  const desktops = id => [...active.values()].filter(s => s.desktop && s.account.id === id && valid(s));
  function forget(id) {
    for (const [k,v] of links) if (v.s.account.id === id) links.delete(k);
  }
  function sweep() {
    for (const [k,v] of links) if (v.end <= now() || !valid(v.s)) links.delete(k);
    for (const [k,v] of attempts) if (v.end <= now()) attempts.delete(k);
  }

  async function browser(req, res, s) {
    if (!valid(s) || !fromProvider(s)) return fail(res);
    const {id,name} = s.account;
    if (req.method === "GET") {
      // A no-referrer form navigation sends Origin: null. Keep origin validation
      // intact and allow this query-free page to refer only to this origin.
      res.setHeader("Referrer-Policy","same-origin");
      const csrf = s.linkNonce = random();
      const n = desktops(id).length;
      return page(res, "Connect desktop", `<p>Signed in as <strong>${name}</strong>.</p>
<p>Link the staging desktop app to view, back up and restore this account’s cloud saves for up to 30 minutes. Signing out here leaves linked desktops connected.</p>
<form action="/desktop" method="post"><input type="hidden" name="nonce" value="${csrf}">
<button name="action" value="issue">Link desktop</button>
<p>Connected desktop sessions: ${n}</p><button class="secondary" name="action" value="revoke">Disconnect all desktops</button></form>`);
    }
    if (req.method !== "POST" || req.headers.origin !== origin ||
        req.headers["sec-fetch-site"] !== "same-origin" ||
        req.headers["content-type"] !== "application/x-www-form-urlencoded") return fail(res);
    const p = new URLSearchParams(await smallBody(req));
    if (!valid(s) || p.size !== 2 || !s.linkNonce || p.get("nonce") !== s.linkNonce) return fail(res);
    delete s.linkNonce;
    forget(id);
    if (p.get("action") === "revoke") {
      for (const web of active.values()) if (web.account.id === id) web.generation = random();
      for (const d of desktops(id)) active.delete(d.key);
      return page(res,"Desktop access removed",'<p>Any unused code has also expired.</p><p><a href="/desktop">Manage desktop access</a></p>');
    }
    if (p.get("action") !== "issue" || desktops(id).length >= 3 || s.until - now() < 30000) return fail(res);
    const code = random();
    links.set(code,{s, end:Math.min(now()+90000,s.until)});
    return page(res,"Enter this code on desktop",`<p>Copy it into the erafield staging app on your own computer. Never send it to anyone.</p>
<code>${code}</code><p>Use once within 90 seconds while signed in. Closing the desktop app ends its session.</p>
<p><a href="/desktop">Manage desktop access</a></p>`);
  }

  async function connect(req, res) {
    const ip = req.headers["cf-connecting-ip"] || "local";
    if (!attempts.has(ip) && attempts.size >= 256) return fail(res,429);
    const bucket = attempts.get(ip) || {n:0,end:now()+60000};
    attempts.set(ip,bucket);
    if (++bucket.n > 12) return fail(res,429);
    const raw = await smallBody(req);
    if (!/^[\w-]{32}$/.test(raw)) return fail(res);
    const link = links.get(raw);
    links.delete(raw);
    if (!link || link.end <= now() || !valid(link.s) || active.size >= 48) return fail(res);
    const {id,name} = link.s.account;
    const generation = link.s.generation;
    const s = await open({id,name,ttlSeconds:1800});
    if (req.aborted || res.destroyed || link.end <= now() || !valid(link.s) ||
        link.s.generation !== generation || active.size >= 48 || desktops(id).length >= 3) return fail(res);
    s.desktop = true;
    active.set(s.key,s);
    return answer(res,{token:s.key,ownerId:id,name,expires:s.until});
  }

  async function route(req,res,session) {
    sweep();
    res.setHeader("Cache-Control","private, no-store");
    res.setHeader("Referrer-Policy","no-referrer");
    if (req.headers["content-encoding"]) return fail(res);
    if (req.url === "/desktop") return browser(req,res,session);
    // Desktop transport only. No cookie, CORS or browser request is admitted.
    if (req.method !== "POST" || req.headers.origin || req.headers.cookie ||
        req.headers["sec-fetch-site"] || req.headers["x-ef-desktop"] !== "1" ||
        !req.url.startsWith("/desktop-api/")) return fail(res);
    const path = req.url.slice("/desktop-api/".length);
    const upload = path.startsWith("backup/") && uuid.test(path.slice(7));
    const type = upload ? "application/zip" : path === "connect" ? "text/plain" : "application/json";
    if (req.headers["content-type"] !== type) return fail(res,415);
    if (path === "connect" && !req.headers.authorization) return connect(req,res);
    const key = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization)?.[1];
    const s = active.get(key);
    if (!key || !valid(s) || !s.desktop) return fail(res,401);
    if (path === "logout") { active.delete(key); return answer(res,{phase:"signed_out"}); }
    if (!upload && !["session","history","restore"].includes(path)) return fail(res);
    const h = new Headers({origin,"x-erafield-web":"1","content-type":type,cookie:s.inner});
    if (req.headers["x-erafield-epoch"]) h.set("x-erafield-epoch",req.headers["x-erafield-epoch"]);
    if (req.headers["content-length"]) h.set("content-length",req.headers["content-length"]);
    const ctrl = new AbortController();
    res.on("close",()=>{if (!res.writableFinished) ctrl.abort();});
    const result = await s.gateway(new Request(origin+"/play-services/"+path,{
      method:"POST", headers:h, signal:ctrl.signal, body:Readable.toWeb(req), duplex:"half"
    }));
    if (!valid(s)) return fail(res,401);
    if (path === "restore" && sendRestore(req,res,result)) return;
    res.writeHead(result.status,{"Content-Type":"application/json"});
    if (result.body) Readable.fromWeb(result.body).on("error",()=>res.destroy()).pipe(res);
    else res.end();
  }
  return (req,res,s) => route(req,res,s).catch(()=>res.headersSent ? res.destroy() : fail(res,400));
}
