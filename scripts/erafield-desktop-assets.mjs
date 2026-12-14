// Read-only integrity verification for a future independent desktop boot.
// This does not establish licensing, copy assets, or contact any service.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

export const REQUIRED_SEEDS = Object.freeze([
  "server/seed/default/regions.geojson",
  "server/seed/default/cities.geojson",
  "server/seed/earlier/fault-lines-2014-v1.geojson",
]);

export const DESKTOP_ASSET_PATHS = Object.freeze([
  "public/assets/regions.pmtiles",
  "public/assets/countries.pmtiles",
  "public/assets/cities.pmtiles",
  "public/assets/physical-relief.pmtiles",
  "public/assets/overture-physical.pmtiles",
  "public/assets/cities-seed.json",
  "public/assets/regions-seed.geojson",
  "server/data/stock/regions.geojson",
]);

function* desktopAssetInputs({ root, manifest }) {
  if (typeof root !== "string" || !path.isAbsolute(root)) {
    throw new Error("An explicit absolute desktop asset root is required.");
  }
  const entries = manifest?.assets;
  if (!Array.isArray(entries) || entries.length !== DESKTOP_ASSET_PATHS.length) {
    throw new Error("Desktop asset manifest must contain every required runtime path exactly once.");
  }
  const expected = new Set(DESKTOP_ASSET_PATHS);
  for (const entry of entries) {
    if (!expected.delete(entry?.path) ||
        !Number.isSafeInteger(entry.bytes) || entry.bytes <= 0 ||
        typeof entry.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(entry.sha256)) {
      throw new Error("Invalid or duplicate desktop asset manifest entry.");
    }
  }
  const base = fs.lstatSync(root);
  if (!base.isDirectory() || base.isSymbolicLink()) {
    throw new Error("Desktop asset root must be a regular directory.");
  }
  for (const entry of entries) {
    const parts = entry.path.split("/");
    let file = root;
    for (let i = 0; i < parts.length; i++) {
      file = path.join(file, parts[i]);
      const stat = fs.lstatSync(file);
      if (stat.isSymbolicLink() ||
          (i === parts.length - 1 ? !stat.isFile() : !stat.isDirectory())) {
        throw new Error("Non-regular desktop asset path: " + entry.path);
      }
    }
    const bytes = fs.statSync(file).size;
    if (bytes !== entry.bytes) throw new Error("Desktop asset size mismatch: " + entry.path);
    yield { entry, file, bytes };
  }
}

export function verifyDesktopAssets(options) {
  const verified = [];
  for (const { entry, file, bytes } of desktopAssetInputs(options)) {
    const hash = createHash("sha256");
    const fd = fs.openSync(file, "r");
    const buffer = Buffer.allocUnsafe(8 * 1024 * 1024);
    let consumed = 0;
    try {
      if (fs.fstatSync(fd).size !== bytes) throw new Error("Desktop asset changed: " + entry.path);
      for (;;) {
        const n = fs.readSync(fd, buffer, 0, buffer.length, null);
        if (!n) break;
        hash.update(buffer.subarray(0, n));
        consumed += n;
      }
      if (consumed !== bytes || fs.fstatSync(fd).size !== bytes) throw new Error("Desktop asset changed: " + entry.path);
    } finally { fs.closeSync(fd); }
    const sha256 = hash.digest("hex");
    if (sha256 !== entry.sha256) throw new Error("Desktop asset hash mismatch: " + entry.path);
    verified.push({ path: entry.path, bytes, sha256 });
  }
  return verified;
}

// Native window startup must not starve Electron's main event loop while
// verifying multi-gigabyte physical archives. Same path/manifest validation,
// exact byte count and hash; asynchronous filesystem reads, bounded buffer.
export async function verifyDesktopAssetsAsync(options) {
  const verified = [];
  const buffer = Buffer.allocUnsafe(8 * 1024 * 1024);
  for (const { entry, file, bytes } of desktopAssetInputs(options)) {
    const hash = createHash("sha256");
    const handle = await fs.promises.open(file, "r");
    let consumed = 0;
    try {
      if ((await handle.stat()).size !== bytes) throw new Error("Desktop asset changed: " + entry.path);
      for (;;) {
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
        if (!bytesRead) break;
        hash.update(buffer.subarray(0, bytesRead));
        consumed += bytesRead;
      }
      if (consumed !== bytes || (await handle.stat()).size !== bytes) throw new Error("Desktop asset changed: " + entry.path);
    } finally { await handle.close(); }
    const sha256 = hash.digest("hex");
    if (sha256 !== entry.sha256) throw new Error("Desktop asset hash mismatch: " + entry.path);
    verified.push({ path: entry.path, bytes, sha256 });
  }
  return verified;
}


// Shared immutable-by-contract cache versions. This is local provisioning
// only; neither a network downloader nor permission to distribute assets.
const CACHE_MARKER=".erafield-geography-cache.json";
const CACHE_RECORD='{"schema":"erafield-geography-cache/1","purpose":"verified-geography-only"}\n';
function absent(p){try{fs.lstatSync(p);return false;}catch(e){if(e.code==="ENOENT")return true;throw e;}}
function canonicalDirectory(p){
 if(typeof p!=="string"||!path.isAbsolute(p)||path.normalize(p)!==p)throw Error("Canonical absolute geography directory required.");
 const s=fs.lstatSync(p);if(!s.isDirectory()||s.isSymbolicLink()||path.relative(fs.realpathSync.native(p),p)!=="")throw Error("Redirected geography directory.");
}
function cacheIdentity(manifestBytes){
 if(!Buffer.isBuffer(manifestBytes)||!manifestBytes.length||manifestBytes.length>1024*1024)throw Error("Exact geography manifest bytes required.");
 const manifest=JSON.parse(manifestBytes.toString("utf8")),digest=createHash("sha256").update(manifestBytes).digest("hex");
 // Validate all paths and pins even if no cached version exists.
 const expected=new Set(DESKTOP_ASSET_PATHS);
 if(!Array.isArray(manifest.assets)||manifest.assets.length!==expected.size)throw Error("Incomplete geography manifest.");
 for(const r of manifest.assets)if(!expected.delete(r?.path)||!Number.isSafeInteger(r.bytes)||r.bytes<=0||!/^[a-f0-9]{64}$/.test(r.sha256))throw Error("Invalid geography manifest entry.");
 return {manifest,digest};
}
function ownedCache(root,create=false){
 canonicalDirectory(path.dirname(root));
 if(create&&absent(root)){
  try{fs.mkdirSync(root);fs.writeFileSync(path.join(root,CACHE_MARKER),CACHE_RECORD,{flag:"wx",mode:0o600});}
  catch(e){throw Error("Cache creation failed; preserve and inspect.",{cause:e});}
 }
 canonicalDirectory(root);
 const f=path.join(root,CACHE_MARKER),s=fs.lstatSync(f);
 if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1||s.size!==Buffer.byteLength(CACHE_RECORD)||fs.readFileSync(f,"utf8")!==CACHE_RECORD)throw Error("Unowned geography cache.");
}
function exactCacheTree(root){
 canonicalDirectory(root);
 const remaining=new Set(DESKTOP_ASSET_PATHS),dirs=new Set();
 for(const p of remaining){let d=p;while(d.includes("/")){d=d.slice(0,d.lastIndexOf("/"));dirs.add(d);}}
 function walk(rel=""){
  const dir=path.join(root,rel);canonicalDirectory(dir);
  for(const item of fs.readdirSync(dir,{withFileTypes:true})){
   const p=rel?rel+"/"+item.name:item.name,f=path.join(root,p),s=fs.lstatSync(f);
   if(s.isSymbolicLink())throw Error("Linked cached geography.");
   if(s.isDirectory()){if(!dirs.delete(p))throw Error("Unexpected cache directory: "+p);walk(p);}
   else if(!s.isFile()||s.nlink!==1||!remaining.delete(p))throw Error("Unexpected cache leaf: "+p);
  }
 }
 walk();if(remaining.size||dirs.size)throw Error("Incomplete cached geography.");
}
export function desktopGeographyCacheRoot(osAppData){
 if(typeof osAppData!=="string"||!path.isAbsolute(osAppData))throw Error("Absolute OS appData required.");
 return path.join(osAppData,"erafield-geography-cache");
}
export async function findVerifiedGeographyCache({cacheRoot,manifestBytes}){
 const {manifest,digest}=cacheIdentity(manifestBytes);
 if(absent(cacheRoot))return null;
 ownedCache(cacheRoot);
 const root=path.join(cacheRoot,digest);
 if(absent(root))return null;
 exactCacheTree(root);
 const assets=await verifyDesktopAssetsAsync({root,manifest});
 exactCacheTree(root);
 return Object.freeze({root,manifestSha256:digest,assets});
}
export async function provisionDesktopGeographyCache({cacheRoot,sourceRoot,manifestBytes}){
 const {manifest}=cacheIdentity(manifestBytes);
 const existing=await findVerifiedGeographyCache({cacheRoot,manifestBytes});
 if(existing)return {...existing,reused:true};
 canonicalDirectory(sourceRoot);canonicalDirectory(path.dirname(cacheRoot));
 const rel=path.relative(sourceRoot,cacheRoot),back=path.relative(cacheRoot,sourceRoot);
 const nested=x=>!x||!path.isAbsolute(x)&&x!==".."&&!x.startsWith(".."+path.sep);
 if(nested(rel)||nested(back))throw Error("Geography cache overlaps source.");
 await verifyDesktopAssetsAsync({root:sourceRoot,manifest});
 return materializeDesktopGeographyCache({cacheRoot,manifestBytes,materialize:async(stage)=>{
  for(const {path:relative} of manifest.assets){
   const f=path.join(stage,relative);fs.mkdirSync(path.dirname(f),{recursive:true});
   const from=path.join(sourceRoot,relative),stat=fs.lstatSync(from);
   if(!stat.isFile()||stat.isSymbolicLink()||path.relative(fs.realpathSync.native(from),from)!=="")throw Error("Redirected geography source.");
   await fs.promises.copyFile(from,f,fs.constants.COPYFILE_EXCL);
  }
 }});
}
// All materializers share the exclusive stage and final exact verification.
// A callback cannot confer acceptance; only the pinned eight leaf hashes do.
export async function materializeDesktopGeographyCache({cacheRoot,manifestBytes,materialize}){
 const {manifest,digest}=cacheIdentity(manifestBytes);
 const existing=await findVerifiedGeographyCache({cacheRoot,manifestBytes});
 if(existing)return {...existing,reused:true};
 if(typeof materialize!=="function")throw Error("Geography materializer required.");
 ownedCache(cacheRoot,true);
 const destination=path.join(cacheRoot,digest);
 if(!absent(destination))return {...await findVerifiedGeographyCache({cacheRoot,manifestBytes}),reused:true};
 const lock=path.join(cacheRoot,"lock-"+digest);
 fs.mkdirSync(lock); // exclusive provisioner; stale locks require inspection
 const lockStat=fs.lstatSync(lock);
 let stage;
 try{
  if(!absent(destination))return {...await findVerifiedGeographyCache({cacheRoot,manifestBytes}),reused:true};
  stage=fs.mkdtempSync(path.join(cacheRoot,"pending-"));
  await materialize(stage);
  exactCacheTree(stage);await verifyDesktopAssetsAsync({root:stage,manifest});
  // Never replace a complete version. If another provisioner won, verify
  // its result and preserve our staging evidence rather than deleting it.
  if(absent(destination)){
   try{fs.renameSync(stage,destination);}catch(e){if(absent(destination))throw e;}
  }
  const accepted=await findVerifiedGeographyCache({cacheRoot,manifestBytes});
  if(!accepted)throw Error("Cache publication not verified.");
  return {...accepted,reused:!absent(stage),...(absent(stage)?{}:{retainedStage:stage})};
 }catch(e){throw Error("Geography provisioning failed; preserve stage "+(stage??"(not created)"),{cause:e});}
 finally{
  const current=fs.lstatSync(lock);
  if(current.isDirectory()&&!current.isSymbolicLink()&&current.dev===lockStat.dev&&current.ino===lockStat.ino)fs.rmdirSync(lock);
 }
}
