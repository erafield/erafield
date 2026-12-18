// Pages advanced mode. Installed from the reviewed website workflow, never
// from a game archive. Keep the static ASSETS binding behind the check.
const offlinePolicy = "default-src 'self'; connect-src 'self' blob: data:; script-src 'self' 'wasm-unsafe-eval' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob: data:; font-src 'self' data:; worker-src 'self' blob:; frame-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'";
export function playPolicy(mode) {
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

export default {
  async fetch(request,env){
    const url=new URL(request.url);
    const landing=url.pathname==="/" || url.pathname==="/index.html";
    const providerRoute = url.pathname.startsWith("/play/_ai/");
    if(!providerRoute&&request.method!=="GET"&&request.method!=="HEAD")return denied(405,{Allow:"GET, HEAD"});
    if(!landing){
      // Never solicit credentials on preview aliases or an untrusted host.
      if(url.origin!=="https://erafield.net")return denied(404);
      const password=env.ERAFIELD_PLAY_PASSWORD;
      if(typeof password!=="string"||!/^[A-Za-z0-9_-]{32}$/.test(password))return denied(503);
      if(!await matches(request.headers.get("Authorization"),password))
        return denied(401,{"WWW-Authenticate":'Basic realm="erafield private play", charset="UTF-8"'});
      if(providerRoute) return env.ERAFIELD_PLAY_PROVIDERS === "direct" ? playCommandCode(request) : denied(404);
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
  }
};
