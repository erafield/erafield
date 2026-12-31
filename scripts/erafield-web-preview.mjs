// Independent, offline preparation of a local-only browser preview.
// Never dispatches a workflow, downloads assets or uploads an artifact.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { verifyDesktopAssetsAsync } from "./erafield-desktop-assets.mjs";
import { checkStableHtml, readReleaseExpectation } from "./erafield-release-delivery.mjs";
import { layMapAssets } from "./stage-map-assets.mjs";
import { stageWebPhysicalArchives, assertStaticWebBudget } from "./erafield-web-physical-assets.mjs";
import { REQUIRED_SEEDS } from "./erafield-release-preflight.mjs";
import { verifyPrivateRenderer } from "../electron/erafieldRendererIdentity.mjs";
import { sourceOffer, checkSourceOffer } from "./erafield-web-release.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
export const OUTPUT = "dist-erafield-private";
export const RECORD = "docs/erafield-web-acceptance.json";
export const MANIFEST = "scripts/map-assets.web.json";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { playProviderRoute, playPolicy } from "./erafield-play-gate.mjs";
export const PREVIEW_CSP = playPolicy();
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const matches = (file, expected) => {
  try {
    return /^[a-f0-9]{64}$/.test(expected ?? "") && fs.lstatSync(file).isFile() &&
      fs.statSync(file).size > 0 && hash(file) === expected;
  } catch { return false; }
};

export function previewBlockers(root = ROOT, seedRoot = root) {
  let record;
  try { record = JSON.parse(fs.readFileSync(path.join(root, RECORD), "utf8")); } catch {}
  const blockers = [];
  if (record?.status !== "approved-local-preview" || !record.reviewedBy || !record.geographyEvidence) {
    blockers.push("Local geographic inputs have not been approved.");
  }
  if (!matches(path.join(root, MANIFEST), record?.manifestSha256)) {
    blockers.push("Web map manifest is not bound to the reviewed SHA-256.");
  }
  for (const relative of REQUIRED_SEEDS) {
    if (!matches(path.join(seedRoot, relative), record?.seedSha256?.[relative])) {
      blockers.push("Missing or unreviewed geographic seed: " + relative);
    }
  }
  return blockers;
}

// Loopback preview serves the same worker and fixed Command Code route as Pages.
// The browser's own origin and Host must both match this listener.
export function commandCodeHandler(connectedOrigin,send) {
  return async (req,res,next)=>{
    if (!req.url.startsWith("/play/_ai/")) return next();
    const host = connectedOrigin ? new URL(connectedOrigin).host : "127.0.0.1:" + req.socket.localPort;
    if (req.headers.host !== host || req.socket.remoteAddress !== "127.0.0.1") {
      res.writeHead(403).end(); return;
    }
    const controller = new AbortController();
    res.on("close",()=>{ if(!res.writableFinished)controller.abort(); });
    try {
      const request = new Request((connectedOrigin ?? ("http://" + host)) + req.url, {
        method:req.method, headers:req.headers, signal:controller.signal,
        ...(req.method === "POST" ? {body:req,duplex:"half"} : {})
      });
      const reply = await playProviderRoute(request,send);
      res.writeHead(reply.status,Object.fromEntries(reply.headers));
      if (!reply.body) return res.end();
      await pipeline(Readable.fromWeb(reply.body),res);
    } catch {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    }
  };
}

export function commandCodePreview() {
  return {
    name: "erafield-command-code-preview",
    configurePreviewServer(server) {
      server.middlewares.use(commandCodeHandler());
    }
  };
}

// A connected build has account access. Never inherit the unrestricted
// compatible-server policy from a standalone local preview.
export function connectedPlayPolicy(mode) {
  if (!mode || mode==="offline") return PREVIEW_CSP;
  if (mode!=="restricted") throw Error("Connected providers require restricted mode.");
  return playPolicy(mode);
}

export const localPreviewOptions = (root, mode) => ({
  plugins: mode === "direct" ? [commandCodePreview()] : [],
  configFile: false,
  root,
  build: { outDir: path.join(root, OUTPUT) },
  server: { proxy: {} },
  preview: {
    host: "127.0.0.1",
    port: 4179,
    strictPort: true,
    open: false,
    cors: false,
    proxy: {},
    headers: {
      "Content-Security-Policy": playPolicy(mode) + "; frame-ancestors 'none'",
      "X-Robots-Tag": "noindex, nofollow",
      "Referrer-Policy": "no-referrer",
    },
  },
});

// Legacy root-relative UI URLs are part of the existing /play/ delivery
// contract. Copy only the bounded local static aliases, never map archives,
// renderer bundles or an entire public directory. Validate all inputs and
// destinations before any writes; an incomplete stage is never marked ready.
export function stageRootStaticAssets(out) {
  // dirname() normalizes separators. Compare against the same absolute form
  // so a mixed Windows path or trailing separator cannot loop at the drive root.
  out = path.resolve(out);
  const aliases = ["logo.png", "assets/colors.json", "offline-relief/SOURCE.txt"];
  for (let z=0;z<=3;z++) for (let y=0;y<2**z;y++) for (let x=0;x<2**z;x++)
    aliases.push("offline-relief/"+z+"/"+y+"/"+x+".jpg");
  for (const name of ["icon-16.png","icon-32.png","icon-48.png","icon-192.png","icon-512.png","manifest.json"])
    if (fs.existsSync(path.join(out,"play",name))) aliases.push(name);
  const regularDirectory = dir => {
    const st=fs.lstatSync(dir);
    if(!st.isDirectory()||st.isSymbolicLink())throw Error("Non-regular static directory: "+dir);
  };
  regularDirectory(out);regularDirectory(path.join(out,"play"));
  const rows=aliases.map(relative=>{
    const source=path.join(out,"play",relative),target=path.join(out,relative);
    for(let d=path.dirname(source);d!==path.join(out,"play");d=path.dirname(d))regularDirectory(d);
    const st=fs.lstatSync(source);
    if(!st.isFile()||st.isSymbolicLink()||!st.size)throw Error("Missing or non-regular static alias: "+relative);
    for(let d=path.dirname(target);d!==out;d=path.dirname(d))if(fs.existsSync(d))regularDirectory(d);
    if(fs.existsSync(target))throw Error("Static alias destination exists: "+relative);
    return {relative,source,target,bytes:st.size,sha256:hash(source)};
  });
  for(const row of rows){
    fs.mkdirSync(path.dirname(row.target),{recursive:true});
    fs.copyFileSync(row.source,row.target,fs.constants.COPYFILE_EXCL);
    if(hash(row.target)!==row.sha256)throw Error("Static alias hash mismatch: "+row.relative);
  }
  return rows.map(({relative,bytes,sha256})=>({path:relative,bytes,sha256}));
}

// Include the runtime resources and their notices, never inherited site
// pages, private local map inputs, or an earlier origin's service worker.
export function stagePlayerResources(root,play){
  const source=path.join(root,"public");
  const folders=["audio","branding","brands","flags","fonts","lang","models","offline-relief"];
  const files=["assets/colors.json","assets/translation-model-licenses.txt","logo.png","manifest.json",
    "scenario-placeholder.webp","screenshot.png",...[16,32,48,192,512].map(x=>"icon-"+x+".png"),
    ...[1,2,3,4].map(x=>"loading_screen"+(x===1?"":"_"+x)+".jpg"),"loading_screen_5.webp"];
  for(const name of [...folders,...files]){
    fs.cpSync(path.join(source,name),path.join(play,name),{
      recursive:true,force:false,errorOnExist:true,
      filter:file=>{
        const stat=fs.lstatSync(file);
        if(stat.isSymbolicLink()||(!stat.isDirectory()&&!stat.isFile())||path.basename(file).startsWith("."))
          throw Error("Unexpected browser resource: "+path.basename(file));
        return true;
      }
    });
  }
}

const readJson = p => JSON.parse(fs.readFileSync(p,"utf8"));
// Only the checked stable assembler replaces the shared shell's preview default.
// Access control and the private X-Robots-Tag remain in the Pages gate.
export function stableRendererHtml(html,gamePolicy,commit) {
  const marker='<meta name="robots" content="noindex,nofollow" />';
  if(!/<head\b[^>]*>/i.test(html))throw Error("Missing browser game head.");
  const meta='<meta http-equiv="Content-Security-Policy" content="' + gamePolicy + '">' + sourceOffer(commit);
  const result=html.replace(marker,"").replace(/<head\b[^>]*>/i,head=>head+meta);
  checkStableHtml(result);
  return result;
}

export function stableWebTarget(root, commit) {
  return readReleaseExpectation({root,channel:"stable",reviewedCommit:commit});
}

// Consume an existing, complete desktop tree in place, never a remote map
// provider. The political world used by the editor differs from the scenario.
export async function desktopWebInputs({root=ROOT,assetRoot,seedRoot}) {
  for(const dir of [assetRoot,seedRoot]){
    if(!dir || !path.isAbsolute(dir) || !fs.lstatSync(dir).isDirectory() ||
       path.relative(fs.realpathSync.native(dir),dir)!=="")throw Error("Use absolute local desktop geography and seed roots.");
  }
  const blockers=previewBlockers(root,seedRoot);
  if(blockers.length)throw Error(blockers.join("\n"));
  const record=readJson(path.join(root,RECORD)), web=readJson(path.join(root,MANIFEST));
  const desktop=readJson(path.join(root,"scripts/map-assets.json"));
  const receipt=readJson(path.join(root,"server/seed/default/MODERN_DAY_SOURCE.json"));
  const previous=readJson(path.join(root,"server/seed/earlier/erafield-modern-day-2026-v3.json"));
  const pins={"server/seed/earlier/modern-day-world-2026-10-v1.geojson":desktop.sourceSha256,
    "server/seed/earlier/fault-lines-2014-v1.geojson":"42169491044907c2a23240324ee48961bf0c75dca52a25ad31c214fe063efa32"};
  for(const name of ["cities.geojson","regions.geojson"]){
    const row=receipt.sourceFiles.find(x=>x.path==="assets/"+name);
    const authored="server/seed/default/modern-day-2016/"+name;
    if(record.seedSha256[authored]!==row.sha256 || !matches(path.join(root,authored),row.sha256))
      throw Error("Authored scenario layer differs: "+authored);
    pins["server/seed/default/"+name]=previous.sourceFiles.find(x=>x.path==="assets/"+name).sha256;
  }
  for(const [relative,digest] of Object.entries(pins)){
    const file=path.join(seedRoot,relative);
    if(record.seedSha256[relative]!==digest || !matches(file,digest) ||
       path.relative(fs.realpathSync.native(file),file)!=="")throw Error("Desktop seed differs: "+relative);
  }
  if(web.geographyVersion!==desktop.geographyVersion || web.sourceSha256!==desktop.sourceSha256)
    throw Error("Desktop and browser geography differ.");
  await verifyDesktopAssetsAsync({root:assetRoot,manifest:desktop});
  return web.assets.map(entry=>{
    const rel=entry.path==="assets/default-regions.geojson"?"public/assets/regions-seed.geojson":"public/"+entry.path;
    const source=desktop.assets.find(r=>r.path===rel);
    if(!source || source.sha256!==entry.sha256 || source.bytes!==entry.bytes)
      throw Error("Web asset differs from desktop: "+entry.path);
    return {...entry,file:path.join(assetRoot,rel)};
  });
}

const run = (args, env) => {
  const result = spawnSync(process.execPath, args, { cwd: ROOT, env, stdio: "inherit" });
  if (result.status !== 0) throw new Error("Local build step failed: " + args[0]);
};

async function main() {
  const args = process.argv.slice(2);
  const stable=args[0]==="--stable";
  if(stable ? args.length!==2 : args.length>1 || (args.length && !["--check","--build","--serve"].includes(args[0])))
    throw Error("Use --check, --build, --serve or --stable <reviewed commit>.");
  const version=stable ? stableWebTarget(ROOT,args[1]) : null;
  const assetRoot=process.env.ERAFIELD_WEB_MAP_CACHE, seedRoot=process.env.ERAFIELD_WEB_SEED_ROOT || ROOT;
  const staged=await desktopWebInputs({assetRoot,seedRoot});
  if (args[0] === "--serve") {
    const out = path.join(ROOT, OUTPUT);
    if (!fs.existsSync(path.join(out, ".local-preview-ready"))) throw new Error("No completed local preview.");
    if (fs.existsSync(path.join(out, ".connected-preview"))) throw Error("Use the protected connected preview server.");
    verifyPrivateRenderer(path.join(out, "play", "index.html"), "web");
    const { preview } = await import("vite");
    const server = await preview(localPreviewOptions(ROOT,process.env.ERAFIELD_PLAY_PROVIDERS));
    server.printUrls();
    return;
  }
  if (!stable && args[0] !== "--build") {
    console.log("Local prerequisites verified. No build or publication was performed.");
    return;
  }
  return assemble({out:path.join(ROOT,stable?"dist-erafield-stable-site":OUTPUT),assetRoot,seedRoot,staged,version,commit:args[1]});
}

// Exercise the same private build in a fresh directory without taking a
// developer's existing loopback session offline. Never creates a stable build.
export async function buildLocalPreview({out,assetRoot,seedRoot}){
  if(!path.isAbsolute(out)||fs.existsSync(out))throw Error("Fresh absolute preview output required");
  const staged=await desktopWebInputs({assetRoot,seedRoot});
  return assemble({out,assetRoot,seedRoot,staged});
}

function assemble({out,assetRoot,seedRoot,staged,version,commit}){
  const stable=Boolean(version);
  if(stable && process.env.ERAFIELD_CONNECTED_PREVIEW==="1")throw Error("Connected build is for private staging only.");
  if (fs.existsSync(out)) throw new Error("Preview output already exists; preserve it or move it explicitly first.");
  if (process.env.ERAFIELD_BROWSER_RELEASE_COMMIT !== undefined)
    throw Error("The release revision is supplied only by --stable.");
  const connected = stable || process.env.ERAFIELD_CONNECTED_PREVIEW==="1";
  const providerMode = stable ? "restricted" : process.env.ERAFIELD_PLAY_PROVIDERS;
  const gamePolicy = connected ? connectedPlayPolicy(providerMode) : playPolicy(providerMode);
  const env = { ...process.env, ERAFIELD_WEB_SEED_ROOT:seedRoot, VITE_ERAFIELD_PRIVATE_WEB: "1", VITE_OH_HUB_URL: "" };
  if (stable) {
    env.ERAFIELD_BROWSER_RELEASE_COMMIT = commit;
    env.ERAFIELD_PLAY_PROVIDERS = providerMode;
  }
  run(["scripts/seed-web-defaults.mjs"], env);
  run(["node_modules/vite/bin/vite.js", "build", "--mode", "web", "--base", "/play/", "--outDir", path.join(out, "play")], env);
  verifyPrivateRenderer(path.join(out, "play", "index.html"), "web");
  stagePlayerResources(ROOT,path.join(out,"play"));
  if(fs.existsSync(path.join(out,"play/engine.html")))throw Error("Unexpected desktop engine entry.");
  layMapAssets(staged, path.join(out, "play"));
  for(const e of staged)if(!matches(path.join(out,"play",e.path),e.sha256))throw Error("Staged map changed: "+e.path);
  stageWebPhysicalArchives({root: ROOT, assetRoot, outDir: path.join(out, "play")});
  const landing = fs.readFileSync(path.join(ROOT, "erafield-site/index.html"), "utf8");
  if(stable){
    const identity=readJson(path.join(out,"play/assets/erafield-build.json"));
    stableWebTarget(ROOT,commit);
    if(identity.channel!=="stable" || identity.platform!=="web" || identity.sourceState!=="clean" ||
       identity.sourceCommit!==commit || identity.gameVersion!==version.gameVersion)throw Error("Wrong compiled web identity.");
    // Keep the connected renderer restricted even behind an incorrect hosting policy.
    const page = path.join(out,"play/index.html");
    const html = fs.readFileSync(page,"utf8");
    fs.writeFileSync(page,stableRendererHtml(html,gamePolicy,commit));
    checkSourceOffer(landing,fs.readFileSync(page,"utf8"),commit);
    verifyPrivateRenderer(page,"web");
    fs.writeFileSync(path.join(out,"index.html"),landing,{flag:"wx"});
    stageRootStaticAssets(out);
    console.log("Stable site compiled locally",assertStaticWebBudget(out));
    return;
  }
  if (!landing.includes("</header>")) throw new Error("Landing page layout changed; review preview entry.");
  const link = '<div style="text-align:center;padding:12px"><a class="btn" href="/play/">Local browser preview</a></div>';
  fs.writeFileSync(path.join(out, "index.html"), landing.replace("</header>", "</header>" + link));
  stageRootStaticAssets(out);
  // Protect preview documents even when loaded without the intended HTTP headers.
  for (const file of [path.join(out, "index.html"), path.join(out, "play", "index.html")]) {
    const policy = file === path.join(out, "index.html") ? PREVIEW_CSP : gamePolicy;
    const meta = '<meta http-equiv="Content-Security-Policy" content="' + policy + '"><meta name="robots" content="noindex,nofollow">';
    const html = fs.readFileSync(file, "utf8");
    if (!/<head\b[^>]*>/i.test(html)) throw new Error("Missing HTML head: " + file);
    fs.writeFileSync(file, html.replace(/<head\b[^>]*>/i, head => head + meta));
  }
  console.log("Static delivery budget: "+JSON.stringify(assertStaticWebBudget(out)));
  if (process.env.ERAFIELD_CONNECTED_PREVIEW === "1")
    fs.writeFileSync(path.join(out, ".connected-preview"), "Private staging only.\n", {flag:"wx"});
  fs.writeFileSync(path.join(out, ".local-preview-ready"), "Local preview only; not release acceptance.\n");
  console.log("Local preview assembled. No server started or deployment performed.");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
