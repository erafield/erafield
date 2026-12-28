import {sendRestore} from "./restoreEncoding.mjs";
import {Readable} from "node:stream";
import {timingSafeEqual} from "node:crypto";
import {BROWSER_RELEASE_ORIGIN,createBrowserGateway,createReleaseBrowserGateway} from "./gateway.mjs";

const bridgeHeader = "x-erafield-browser-bridge";
const versionHeader = "x-erafield-browser-version";
const validBridge = value => typeof value==="string" && value.length===64 && /^[a-f0-9]{64}$/.test(value);

// Mount after the private rehearsal access gate and before the SPA fallback.
// The TLS terminator preserves Host. Never infer the public origin from headers.
export function attachBrowserServices(server,options) {
  const {origin} = options;
  return attachGateway(origin,createBrowserGateway(options),req=>req.headers.host===new URL(origin).host);
}

export function attachReleaseBrowserServices({bridgeSecret,gameVersion,...options}={}) {
  if (!validBridge(bridgeSecret)) throw Error("Invalid browser release bridge configuration");
  const expected = Buffer.from(bridgeSecret,"hex");
  const origin = BROWSER_RELEASE_ORIGIN;
  const admit = req => {
    const supplied = req.headers[bridgeHeader];
    if (req.socket.remoteAddress!=="127.0.0.1" || !validBridge(supplied) ||
        !timingSafeEqual(Buffer.from(supplied,"hex"),expected) || req.headers[versionHeader]!==gameVersion) return false;
    const target = new URL(origin+req.url);
    return !/[\\#]/.test(req.url) && target.pathname===req.url.split("?",1)[0];
  };
  return attachGateway(origin,createReleaseBrowserGateway({gameVersion,...options}),admit,[bridgeHeader,versionHeader]);
}

function attachGateway(origin,gateway,admit,internalHeaders=[]) {
  const close = () => {};
  const handler = async (req,res,next) => {
    if (!/^\/(?:play-services|v1)(?:\/|\?|$)/.test(req.url)) return next();
    try {
      if (!admit(req)) { res.writeHead(403,{"Cache-Control":"no-store"}); res.end(); return; }
      const abort = new AbortController();
      res.on("close",()=>{ if (!res.writableFinished) abort.abort(); });
      const requestHeaders = new Headers(req.headers);
      for (const name of internalHeaders) requestHeaders.delete(name);
      const response = await gateway(new Request(origin+req.url,{
        method:req.method,headers:requestHeaders,signal:abort.signal,
        ...(["HEAD","GET"].includes(req.method)?{}:{body:Readable.toWeb(req),duplex:"half"})
      }));
      for (const [k,v] of response.headers) if (k!=="set-cookie") res.setHeader(k,v);
      const cookies = response.headers.getSetCookie();
      if (cookies.length) res.setHeader("Set-Cookie",cookies);
      if (req.url === "/play-services/restore" && sendRestore(req,res,response)) return;
      res.writeHead(response.status);
      if (response.body) Readable.fromWeb(response.body).on("error",()=>res.destroy()).pipe(res);
      else res.end();
    } catch { if (!res.headersSent) res.writeHead(503,{"Cache-Control":"no-store"}); res.end(); }
  };
  return {handler,close};
}
