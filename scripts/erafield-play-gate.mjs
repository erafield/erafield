// Pages advanced mode. Installed from the reviewed website workflow, never
// from a game archive. Keep the static ASSETS binding behind the check.
const offlinePolicy = "default-src 'self'; connect-src 'self' blob: data:; script-src 'self' 'wasm-unsafe-eval' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob: data:; font-src 'self' data:; worker-src 'self' blob:; frame-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'";
export function playPolicy(mode) {
  if (mode === "restricted")
    return offlinePolicy.replace("connect-src 'self'", "connect-src 'self' https://generativelanguage.googleapis.com/v1beta/models/");
  return mode === "direct"
    ? offlinePolicy.replace("connect-src 'self'", "connect-src 'self' https: http:")
    : offlinePolicy;
}

const denied = (status, headers={}) => new Response(null,{status,headers:{
  "Cache-Control":"private, no-store","X-Robots-Tag":"noindex, nofollow",...headers
}});
const encoder=new TextEncoder();
const digest=value=>crypto.subtle.digest("SHA-256",encoder.encode(value));
async function matches(header,password){
  if(!header || header.length!==58 || !/^Basic [A-Za-z0-9+/]{51}=$/.test(header))return false;
  const [a,b]=await Promise.all([digest(header),digest("Basic "+btoa("admin:"+password))]);
  if(crypto.subtle.timingSafeEqual)return crypto.subtle.timingSafeEqual(a,b);
  const x=new Uint8Array(a),y=new Uint8Array(b);
  let different=0;
  for(let i=0;i<x.length;i++)different|=x[i]^y[i];
  return different===0;
}


// The page keeps its narrow connect-src. Only this dedicated browser worker
// can reach a compatible provider. Pages serves identical code to every user,
// never taking a destination, credential or request body for this operation.
export const providerWorkerPath="/play/_ai/provider.js";
export const providerWorkerPolicy="default-src 'none'; connect-src https: http://localhost:* http://127.0.0.1:*; frame-ancestors 'none'";
export const providerWorkerSource=String.raw`"use strict";
let reader, started=false;
self.onmessage=async({data})=>{
  try {
    if(data.next && reader){
      const {done,value}=await reader.read();
      if(done){ self.postMessage({done:true}); self.close(); }
      else self.postMessage({chunk:value},[value.buffer]);
      return;
    }
    if(started)throw Error();
    started=true;
    const {address,method,headers,body}=data;
    const url=new URL(address), host=url.hostname.replace(/\.$/,"");
    const local=host==="localhost"||host==="127.0.0.1";
    if(url.protocol!=="https:"&&!(local&&url.protocol==="http:"))throw Error();
    if(url.hostname.endsWith(".")||url.origin===self.location.origin||host==="erafield.net"||host.endsWith(".erafield.net")||
      host==="api.commandcode.ai"||host==="generativelanguage.googleapis.com"||
      url.username||url.password||/[?#]/.test(url.href))throw Error();
    const batches=url.origin==="https://api.anthropic.com";
    const get=method==="GET"&&body==null&&(/\/models$/.test(url.pathname)||
      (batches&&/^\/v1\/messages\/batches\/[a-zA-Z0-9_-]+(?:\/results)?$/.test(url.pathname)));
    const post=method==="POST"&&typeof body==="string"&&(/\/(?:messages|chat\/completions)$/.test(url.pathname)||
      (batches&&url.pathname==="/v1/messages/batches"));
    if(!(get||post))throw Error();
    const requestHeaders=new Headers(headers);
    const auth=requestHeaders.get("authorization");
    if(auth!==null&&(!/^Bearer [^\s]+$/i.test(auth)||requestHeaders.has("x-api-key")))throw Error();
    if(post&&!/^application\/json(?:\s*;|$)/i.test(requestHeaders.get("content-type")||""))throw Error();
    for(const name of requestHeaders.keys()){
      if(!["authorization","content-type","x-api-key","anthropic-version","anthropic-dangerous-direct-browser-access","accept"].includes(name))throw Error();
    }
    const response=await fetch(url.href,{method,headers:requestHeaders,body,
      mode:"cors",credentials:"omit",redirect:"error",referrerPolicy:"no-referrer",cache:"no-store"});
    reader=response.body?.getReader();
    self.postMessage({status:response.status,headers:Array.from(response.headers),done:!reader});
    if(!reader)self.close();
  } catch { self.postMessage({failed:true}); self.close(); }
};
`;
// Do not expose a worker response as a navigation, shared worker or service worker.
export function playProviderRoute(request,send) {
  const url=new URL(request.url);
  if(url.pathname!==providerWorkerPath)return playCommandCode(request,send);
  if(request.method!=="GET"||url.href.includes("?")||request.headers.get("Sec-Fetch-Dest")!=="worker"||
      request.headers.get("Sec-Fetch-Site")!=="same-origin")return denied(403);
  return new Response(providerWorkerSource,{headers:{
    "Content-Type":"text/javascript; charset=utf-8","Cache-Control":"private, no-store",
    "Content-Security-Policy":providerWorkerPolicy,"Cross-Origin-Resource-Policy":"same-origin",
    "X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer",
  }});
}

// Content is forwarded only to these fixed operations. No origin, URL or
// authentication header for the website can be supplied as an upstream target.
const commandRoutes = new Map([
  ["/play/_ai/command-code/chat/completions", "chat/completions"],
  ["/play/_ai/command-code/messages", "messages"],
  ["/play/_ai/command-code/models", "models"],
]);
export async function playCommandCode(request, send=fetch) {
  const url = new URL(request.url);
  const op = commandRoutes.get(url.pathname);
  if (!op || url.search) return denied(404);
  const method = op === "models" ? "GET" : "POST";
  if (request.method !== method) return denied(405, {Allow:method});
  const h = request.headers;
  if (h.get("Sec-Fetch-Site") !== "same-origin" ||
      (method === "POST" && h.get("Origin") !== url.origin)) return denied(403);
  const key = h.get("X-erafield-Provider-Key");
  if (!key || !/^[\x21-\x7e]{8,512}$/.test(key)) return denied(400);
  const headers = new Headers();
  if (op === "messages") {
    headers.set("x-api-key",key);
    headers.set("anthropic-version","2023-06-01");
  } else headers.set("Authorization","Bearer " + key);
  let body;
  if (method === "POST") {
    const id = h.get("CommandCode-Session-Id");
    if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id ?? "")) return denied(400);
    if (h.get("Content-Type") !== "application/json") return denied(415);
    const length = Number(h.get("Content-Length"));
    if (!Number.isSafeInteger(length) || length < 1 || length > 8388608) return denied(413);
    headers.set("CommandCode-Session-Id",id);
    headers.set("Content-Type","application/json");
    body = await request.arrayBuffer();
    if (body.byteLength !== length) return denied(400);
  }
  try {
    // Manual mode works on earlier Workers compatibility dates. Never follow a provider redirect.
    const response = await send("https://api.commandcode.ai/provider/v1/" + op,
      {method, headers, body, signal:request.signal, redirect:"manual", cache:"no-store"});
    const type = response.headers.get("content-type") || "";
    if (response.redirected || (response.status >= 300 && response.status < 400) ||
        !/^(application\/json|text\/event-stream)(;|$)/i.test(type)) {
      await response.body?.cancel();
      return denied(502);
    }
    const clean = new Headers({"Content-Type":type,"Cache-Control":"private, no-store",
      "X-Content-Type-Options":"nosniff","X-Robots-Tag":"noindex, nofollow"});
    if (response.headers.has("retry-after")) clean.set("Retry-After",response.headers.get("retry-after"));
    return new Response(response.body,{status:response.status,headers:clean});
  } catch { return denied(502); }
}

// The only downstream is the erafield browser gateway. Its TLS proxy must
// preserve the path and forward to the loopback Node listener without logging
// credentials or OAuth query strings. The game browser never sees its secret.
const bridgeOrigin = "https://browser-gateway.erafield.net";
const gameOrigin = "https://erafield.net";
const privatePost = /^\/play-services\/(?:login|session|profile|logout|verify-authenticator|reviews|workshop|flag|history|restore|backup\/[a-f0-9-]{36})$/;
const sessionCookie = /^__Host-ef-(?:login|session)=[0-9a-f]{64}$/;
const replyCookie = /^__Host-ef-(?:login=(?:[a-f0-9]{64}; Max-Age=300|; Max-Age=0); Path=\/; HttpOnly; Secure; SameSite=Lax|session=[a-f0-9]{64}; Max-Age=28800; Path=\/; HttpOnly; Secure; SameSite=Strict)$/;

async function browserService(request, url, env, send) {
  const secret = env.ERAFIELD_BROWSER_BRIDGE_SECRET;
  if (env.ERAFIELD_PLAY_PROVIDERS !== "restricted") return denied(404);
  if (typeof secret !== "string" || !/^[0-9a-f]{64}$/.test(secret)) return denied(503);
  const callback = url.pathname === "/play-services/callback";
  const catalogue = url.pathname.startsWith("/v1/");
  if (!callback && !catalogue && (!privatePost.test(url.pathname) || url.search)) return denied(404);
  const method = callback || catalogue ? "GET" : "POST";
  if (request.method !== method) return denied(405, {Allow:method});
  const h = request.headers;
  if (url.href.length > 8192 || h.has("content-encoding") || h.has("range")) return denied(400);
  if (method === "POST" && (h.get("origin") !== gameOrigin || h.get("x-erafield-web") !== "1" ||
      (h.get("sec-fetch-site") ?? "same-origin") !== "same-origin")) return denied(403);
  const headers = new Headers({"Accept-Encoding":"identity"});
  for (const key of ["Origin","Sec-Fetch-Site","Accept","X-Erafield-Install","X-Erafield-Web","X-Erafield-Epoch","Content-Type","Content-Length"])
    if (h.has(key)) headers.set(key,h.get(key));
  if (!catalogue) {
    const cookies = (h.get("cookie") || "").split(/;\s*/).filter(x=>sessionCookie.test(x));
    if (cookies.length) headers.set("Cookie",cookies.join("; "));
  }
  try {
    // Take the version from the immutable, verified deployment, never the caller.
    const build = await env.ASSETS.fetch(new Request(gameOrigin + "/play/assets/erafield-build.json",{redirect:"manual"}));
    if (build.status !== 200 || build.redirected) return denied(503);
    const id = await build.json();
    if (id?.channel !== "stable" || id.stage !== "stable" || id.platform !== "web" ||
        id.sourceState !== "clean" || !/^[a-f0-9]{40}$/.test(id.sourceCommit) || id.baseCommit !== id.sourceCommit ||
        !/^\d+\.\d+\.\d+$/.test(id.gameVersion)) return denied(503);
    headers.set("X-Erafield-Browser-Version",id.gameVersion);
    headers.set("X-Erafield-Browser-Bridge",secret);
    const destination = bridgeOrigin + url.pathname + url.search;
    const upstream = await send(destination, {
      method,headers,cache:"no-store",redirect:"manual",signal:request.signal,
      ...(method==="POST"?{body:request.body,duplex:"half"}:{})
    });
    const output = new Headers({"Cache-Control":"no-store","X-Content-Type-Options":"nosniff",
      "Referrer-Policy":"no-referrer","X-Robots-Tag":"noindex, nofollow","Content-Security-Policy":"default-src 'none'; frame-ancestors 'none'"});
    const reject = async () => {await upstream.body?.cancel().catch(()=>{});return denied(502);};
    if (upstream.redirected || upstream.url && upstream.url !== destination) return reject();
    if (callback) {
      const location = upstream.headers.get("location");
      if (upstream.status !== 303 || ![gameOrigin+"/play/#signed-in",gameOrigin+"/play/#login-failed"].includes(location)) return reject();
      output.set("Location",location);
    } else {
      if (upstream.status>=300 && upstream.status<400 || upstream.headers.has("location")) return reject();
      for (const key of ["Content-Type","Content-Length","X-Content-SHA256","X-Erafield-Inspected","Retry-After"])
        if (upstream.headers.has(key)) output.set(key,upstream.headers.get(key));
    }
    if (url.pathname==="/play-services/verify-authenticator" && upstream.status===200 &&
        !upstream.headers.has("set-cookie")) return reject();
    if (upstream.headers.has("set-cookie")) {
      const cookies = upstream.headers.getSetCookie?.() ?? upstream.headers.getAll("Set-Cookie");
      for (const c of cookies) {
        const rotation = url.pathname==="/play-services/verify-authenticator" && upstream.status===200 &&
          cookies.length===1 && c.startsWith("__Host-ef-session=");
        if (!replyCookie.test(c) || !(callback || rotation || url.pathname==="/play-services/login" && c.startsWith("__Host-ef-login="))) return reject();
        output.append("Set-Cookie",c);
      }
    }
    if (callback) await upstream.body?.cancel();
    return new Response(callback?null:upstream.body,{status:upstream.status,headers:output});
  } catch {return denied(502);}
}

export function createPlayGate(send) {
  return {async fetch(request,env){
    const url=new URL(request.url);
    const landing=url.pathname==="/" || url.pathname==="/index.html";
    const providerRoute = url.pathname.startsWith("/play/_ai/");
    const serviceRoute = /^\/(?:play-services|v1)(?:\/|$)/.test(url.pathname);
    if(!serviceRoute&&!providerRoute&&request.method!=="GET"&&request.method!=="HEAD")return denied(405,{Allow:"GET, HEAD"});
    if(!landing){
      // Never solicit credentials on preview aliases or an untrusted host.
      if(url.origin!=="https://erafield.net")return denied(404);
      const {ERAFIELD_PLAY_ACCESS:access="protected"}=env;
      if(access==="protected"){
        const password=env.ERAFIELD_PLAY_PASSWORD;
        if(typeof password!=="string"||!/^[A-Za-z0-9_-]{32}$/.test(password))return denied(503);
        if(!await matches(request.headers.get("Authorization"),password))
          return denied(401,{"WWW-Authenticate":'Basic realm="erafield private play", charset="UTF-8"'});
      }else if(access!=="public"||env.ERAFIELD_PLAY_PROVIDERS!=="restricted")return denied(503);
      // Public access removes only the outer challenge. Account sessions,
      // provider credentials, route allowlists and CSP are unchanged.
      if(serviceRoute) return browserService(request,url,env,send);
      if(providerRoute) return ["restricted","direct"].includes(env.ERAFIELD_PLAY_PROVIDERS) ? playProviderRoute(request,send) : denied(404);
      if(url.pathname==="/play")return denied(308,{Location:"/play/"+url.search});
      if(!url.pathname.startsWith("/play/")&&!/^\/(?:logo\.png|icon-(?:16|32|48|192|512)\.png|manifest\.json|assets\/colors\.json|offline-relief\/(?:SOURCE\.txt|[0-3]\/[0-7]\/[0-7]\.jpg))$/.test(url.pathname))
        return denied(404);
    }
    // Never pass browser credentials, cookies or arbitrary routing headers
    // into the asset service. Preserve range requests for PMTiles.
    const headers=new Headers();
    for(const key of ["Range","If-Range","Accept-Encoding"]){
      if(request.headers.has(key))headers.set(key,request.headers.get(key));
    }
    if(landing)url.pathname="/";
    const origin=await env.ASSETS.fetch(new Request(url.href,{method:request.method,headers,redirect:"manual"}));
    if(landing)return origin;
    const response=new Response(origin.body,origin);
    response.headers.set("Cache-Control","private, no-store");
    response.headers.set("X-Robots-Tag","noindex, nofollow");
    response.headers.set("Referrer-Policy","no-referrer");
    response.headers.set("X-Content-Type-Options","nosniff");
    response.headers.set("Content-Security-Policy",playPolicy(env.ERAFIELD_PLAY_PROVIDERS) + "; frame-ancestors 'none'");
    return response;
  }};
}
export default createPlayGate((...args)=>fetch(...args));
