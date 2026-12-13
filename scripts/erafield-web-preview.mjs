// Independent, offline preparation of a local-only browser preview.
// Never dispatches a workflow, downloads assets or uploads an artifact.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { stageMapAssets, layMapAssets } from "./stage-map-assets.mjs";
import { stageWebPhysicalArchives, assertStaticWebBudget } from "./erafield-web-physical-assets.mjs";
import { REQUIRED_SEEDS } from "./erafield-release-preflight.mjs";
import { verifyPrivateRenderer } from "../electron/erafieldRendererIdentity.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
export const OUTPUT = "dist-erafield-private";
export const RECORD = "docs/erafield-web-acceptance.json";
export const MANIFEST = "scripts/map-assets.web.json";
export const PREVIEW_CSP = "default-src 'self'; connect-src 'self' blob: data:; script-src 'self' 'wasm-unsafe-eval' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob: data:; font-src 'self' data:; worker-src 'self' blob:; frame-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'";
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const matches = (file, expected) => {
  try {
    return /^[a-f0-9]{64}$/.test(expected ?? "") && fs.lstatSync(file).isFile() &&
      fs.statSync(file).size > 0 && hash(file) === expected;
  } catch { return false; }
};

export function previewBlockers(root = ROOT) {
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
    if (!matches(path.join(root, relative), record?.seedSha256?.[relative])) {
      blockers.push("Missing or unreviewed geographic seed: " + relative);
    }
  }
  return blockers;
}

export const localPreviewOptions = root => ({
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
      "Content-Security-Policy": PREVIEW_CSP + "; frame-ancestors 'none'",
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

const run = (args, env) => {
  const result = spawnSync(process.execPath, args, { cwd: ROOT, env, stdio: "inherit" });
  if (result.status !== 0) throw new Error("Local build step failed: " + args[0]);
};

async function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length && !["--check", "--build", "--serve"].includes(args[0]))) throw new Error("Use --check, --build or --serve.");
  const blockers = previewBlockers();
  if (blockers.length) throw new Error(blockers.join("\n"));
  const cacheDir = process.env.ERAFIELD_WEB_MAP_CACHE;
  if (!cacheDir || !path.isAbsolute(cacheDir) || !fs.existsSync(cacheDir)) {
    throw new Error("Specify an existing absolute ERAFIELD_WEB_MAP_CACHE directory.");
  }
  const staged = await stageMapAssets({ cacheDir, offline: true });
  if (args[0] === "--serve") {
    const out = path.join(ROOT, OUTPUT);
    if (!fs.existsSync(path.join(out, ".local-preview-ready"))) throw new Error("No completed local preview.");
    verifyPrivateRenderer(path.join(out, "play", "index.html"), "web");
    const { preview } = await import("vite");
    const server = await preview(localPreviewOptions(ROOT));
    server.printUrls();
    return;
  }
  if (args[0] !== "--build") {
    console.log("Local prerequisites verified. No build or publication was performed.");
    return;
  }
  const out = path.join(ROOT, OUTPUT);
  if (fs.existsSync(out)) throw new Error("Preview output already exists; preserve it or move it explicitly first.");
  const env = { ...process.env, VITE_ERAFIELD_PRIVATE_WEB: "1", VITE_OH_HUB_URL: "" };
  run(["scripts/seed-web-defaults.mjs"], env);
  run(["node_modules/vite/bin/vite.js", "build", "--mode", "web", "--base", "/play/", "--outDir", path.join(out, "play")], env);
  verifyPrivateRenderer(path.join(out, "play", "index.html"), "web");
  layMapAssets(staged, path.join(out, "play"));
  stageWebPhysicalArchives({root: ROOT, outDir: path.join(out, "play")});
  const landing = fs.readFileSync(path.join(ROOT, "erafield-site/index.html"), "utf8");
  if (!landing.includes("</header>")) throw new Error("Landing page layout changed; review preview entry.");
  const link = '<div style="text-align:center;padding:12px"><a class="btn" href="/play/">Local browser preview</a></div>';
  fs.writeFileSync(path.join(out, "index.html"), landing.replace("</header>", "</header>" + link));
  stageRootStaticAssets(out);
  // Protect preview documents even when loaded without the intended HTTP headers.
  const meta = '<meta http-equiv="Content-Security-Policy" content="' + PREVIEW_CSP + '"><meta name="robots" content="noindex,nofollow">';
  for (const file of [path.join(out, "index.html"), path.join(out, "play", "index.html"), path.join(out, "play", "engine.html")]) {
    const html = fs.readFileSync(file, "utf8");
    if (!/<head\b[^>]*>/i.test(html)) throw new Error("Missing HTML head: " + file);
    fs.writeFileSync(file, html.replace(/<head\b[^>]*>/i, head => head + meta));
  }
  console.log("Static delivery budget: "+JSON.stringify(assertStaticWebBudget(out)));
  fs.writeFileSync(path.join(out, ".local-preview-ready"), "Local preview only; not release acceptance.\n");
  console.log("Local preview assembled. No server started or deployment performed.");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
