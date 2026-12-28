// Private rehearsal only. Host behind an authenticated staging reverse proxy.
// The production website workflow does not import this module.
import {timingSafeEqual} from "node:crypto";
import {verifyPrivateRenderer} from "../electron/erafieldRendererIdentity.mjs";
import {preview} from "vite";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {commandCodeHandler,connectedPlayPolicy,localPreviewOptions,OUTPUT} from "./erafield-web-preview.mjs";
import {attachBrowserServices} from "../community-services/browser/http.mjs";

import {BROWSER_STAGING_ORIGIN as origin} from "../community-services/browser/gateway.mjs";
const host = new URL(origin).host;

// The authenticating proxy must strip the inbound header and add its own
// random secret only after access is granted. Never put this in the bundle.
export function previewAdmission(proxySecret) {
  if (typeof proxySecret!=="string" || !/^[a-f0-9]{64}$/.test(proxySecret))
    throw Error("A dedicated staging proxy secret is required.");
  const expected = Buffer.from(proxySecret);
  return (req,res,next)=>{
    const supplied = req.headers["x-erafield-staging"];
    delete req.headers["x-erafield-staging"];
    res.setHeader("Cache-Control","private, no-store");
    if (req.socket.remoteAddress!=="127.0.0.1" || req.headers.host!==host ||
        typeof supplied!=="string" || !/^[a-f0-9]{64}$/.test(supplied) ||
        !timingSafeEqual(Buffer.from(supplied),expected)) {
      res.writeHead(403);
      res.end();
      return;
    }
    next();
  };
}

// Mount only after previewAdmission. Offline is a real denial, including
// model-list GETs which would otherwise reach the static SPA fallback.
export function connectedProviderHandler(mode,send) {
  connectedPlayPolicy(mode);
  if (mode==="restricted") return commandCodeHandler(origin,send);
  return (req,res,next)=>{
    if (!req.url.startsWith("/play/_ai/")) return next();
    res.writeHead(404).end();
  };
}

export async function startConnectedPreview({publishableKey,proxySecret,mode,request,authFactory,outDir,providerRequest}={}) {
  const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const admit = previewAdmission(proxySecret);
  const config = localPreviewOptions(root);
  const policy = connectedPlayPolicy(mode);
  config.preview.headers["Content-Security-Policy"] = policy + "; frame-ancestors 'none'";
  const out = outDir ?? path.join(root,OUTPUT);
  config.build.outDir = out;
  if (!path.isAbsolute(out) || !fs.existsSync(path.join(out,".connected-preview")) ||
      !fs.existsSync(path.join(out,".local-preview-ready")) ||
      fs.existsSync(path.join(out,"play","engine.html")) ||
      !/^sb_publishable_[a-zA-Z0-9_-]+$/.test(publishableKey)) throw Error("Build the connected preview and supply a publishable key.");
  const {version:gameVersion,erafieldChannel} = JSON.parse(fs.readFileSync(path.join(root,"package.json"),"utf8"));
  verifyPrivateRenderer(path.join(out,"play","index.html"),"web",gameVersion,erafieldChannel);
  const html = fs.readFileSync(path.join(out,"play","index.html"),"utf8");
  if (!html.includes('<meta http-equiv="Content-Security-Policy" content="' + policy + '">'))
    throw Error("Connected provider policy does not match the private build.");
  config.preview.allowedHosts = [host];
  // Vite sets its own default for HTML after middleware runs.
  config.preview.headers["Cache-Control"] = "private, no-store";
  config.plugins.unshift({name:"erafield-browser-services",configurePreviewServer(server){
    const services = attachBrowserServices(server.httpServer,{origin,publishableKey,gameVersion,request,authFactory});
    server.httpServer.on("close",services.close);
    server.middlewares.use(admit);
    server.middlewares.use(connectedProviderHandler(mode,providerRequest));
    server.middlewares.use(services.handler);
  }});
  return preview(config);
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  await startConnectedPreview({publishableKey:process.env.ERAFIELD_WEB_PUBLISHABLE_KEY,
    proxySecret:process.env.ERAFIELD_STAGING_PROXY_SECRET,mode:process.env.ERAFIELD_PLAY_PROVIDERS});
  console.log("Private connected rehearsal bound to loopback port 4179. Staging Host only.");
}
