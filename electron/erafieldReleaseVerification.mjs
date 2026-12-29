// Release intake: exact accepted outputs, not a builder or admission bypass.
// The release authority's public key fingerprint must come from trusted configuration,
// never from the bundle. This module has no network or publication capability.
import fs from "node:fs";
import path from "node:path";
import {createHash,createPublicKey,verify} from "node:crypto";
import {normalizeGameBuildIdentity,parseGameVersion,versionOrder} from "../src/runtime/erafieldVersion.js";
const sha=b=>createHash("sha256").update(b).digest("hex");
const hex=(v,n)=>typeof v==="string"&&new RegExp("^[a-f0-9]{"+n+"}$").test(v);
const need=(ok,message)=>{if(!ok)throw Error(message);};
const keys=(obj,expected)=>obj&&typeof obj==="object"&&!Array.isArray(obj)&&Object.keys(obj).sort().join(",")===expected.slice().sort().join(",");
const regular=f=>{const s=fs.lstatSync(f);need(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1,"Non-regular input: "+f);return s;};
export const directory=f=>{const s=fs.lstatSync(f);need(s.isDirectory()&&!s.isSymbolicLink(),"Non-regular directory: "+f);need(fs.realpathSync.native(f)===path.resolve(f),"Redirected directory: "+f);};
export function small(f,max){const s=regular(f);need(s.size>0&&s.size<=max,"Invalid input size: "+f);return fs.readFileSync(f);}
const keyDigest=key=>sha(key.export({type:"spki",format:"der"}));
function validPath(p){
 return typeof p==="string"&&p.length<=400&&!p.includes("\\")&&p.split("/").every(s=>s.length>0&&s.length<=160&&/^[A-Za-z0-9_][A-Za-z0-9_. @()+-]*$/.test(s)&&!/[. ]$/.test(s)&&!/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s));
}
const runtimeScope="trusted-runtime-stage/node_modules/@supabase";
function admissionPath(p){
 // Only this scope directory may start with @. All descendants still use
 // the normal path rules, and the original names are compared and hashed.
 return validPath(p)||(typeof p==="string"&&p.startsWith(runtimeScope+"/")&&
   validPath("trusted-runtime-stage/node_modules/_supabase"+p.slice(runtimeScope.length)));
}
function validateRows(rows,allowed=validPath){
 need(Array.isArray(rows)&&rows.length>0&&rows.length<=20000,"Invalid inventory");
 const seen=new Set(),dirs=new Set(),prefixes=new Map();let last="";
 for(const r of rows){
  need(keys(r,["path","bytes","sha256"])&&allowed(r.path)&&Number.isSafeInteger(r.bytes)&&r.bytes>=0&&hex(r.sha256,64),"Invalid inventory row");
  const p=r.path.toLowerCase();need(r.path>last&&!seen.has(p)&&!dirs.has(p),"Duplicate, collision or unordered inventory");seen.add(p);last=r.path;
  const parts=r.path.split("/");for(let j=1;j<=parts.length;j++){const real=parts.slice(0,j).join("/"),fold=real.toLowerCase();need(!prefixes.has(fold)||prefixes.get(fold)===real,"Case-colliding directory");prefixes.set(fold,real);if(j<parts.length){need(!seen.has(fold),"File/directory collision");dirs.add(fold);}}
 }
}
function walk(root,rel="",rows=[],admission=false){
 directory(path.join(root,rel));
 for(const item of fs.readdirSync(path.join(root,rel),{withFileTypes:true})){
  const p=rel?rel+"/"+item.name:item.name;
  need(admission?(admissionPath(p)||(p===runtimeScope&&item.isDirectory())):validPath(p),"Unsafe input path: "+p);
  if(item.isDirectory()&&!item.isSymbolicLink())walk(root,p,rows,admission);
  else{regular(path.join(root,p));rows.push(p);}
 }
 return rows.sort();
}
export async function checkFile(file,r){
 const s=regular(file);need(s.size===r.bytes,"Size mismatch: "+r.path);
 const h=createHash("sha256");let size=0;for await(const b of fs.createReadStream(file)){h.update(b);size+=b.length;}
 need(size===r.bytes&&h.digest("hex")===r.sha256,"Hash mismatch: "+r.path);
}
export async function checkTree(root,rows){
 return checkInventory(root,rows,false);
}
export async function checkAdmissionTree(root,rows){
 return checkInventory(root,rows,true);
}
async function checkInventory(root,rows,admission){
 validateRows(rows,admission?admissionPath:validPath);
 need(JSON.stringify(walk(root,"",[],admission))===JSON.stringify(rows.map(r=>r.path)),"Unexpected or missing bundle files");
 for(const r of rows)await checkFile(path.join(root,r.path),r);
}
export function identity(raw,expected,platform){
 const x=normalizeGameBuildIdentity(raw);
 need(x&&keys(raw,Object.keys(x))&&x.platform===platform&&x.channel===expected.channel&&x.gameVersion===expected.gameVersion&&x.sourceState==="clean"&&x.sourceCommit===expected.sourceCommit,"Build identity mismatch: "+platform);
 return x;
}
// Keep immutable legacy prerelease tags addressable. New beta and stable
// releases can share a numeric version without sharing a Git ref.
export function releaseTag(channel,version){
 const v=parseGameVersion(version,channel);
 need(v && v.channel===channel,"Invalid release tag identity");
 return (channel==="beta" && !version.includes("-") ? "beta-v" : "v")+version;
}

function webPath(p){
 // No Pages functions, routing overrides, hidden files or private data.
 const rootAlias=/^(?:index\.html|logo\.png|icon-(?:16|32|48|192|512)\.png|manifest\.json|assets\/colors\.json|offline-relief\/(?:SOURCE\.txt|[0-3]\/[0-7]\/[0-7]\.jpg))$/;
 if(rootAlias.test(p))return true;
 return p.startsWith("play/")&&!p.split("/").some(s=>/^(?:_worker\.js|_routes\.json|_headers|_redirects|functions|node_modules|server|community-services|credentials?|secrets?|profiles?|saves?|\.env)$/i.test(s))&&!/\.(?:exe|dll|asar|pfx|pem|key|sqlite|db|log|ps1|bat|cmd)$/i.test(p);
}
// The installer consumes 1 GiB parts named by the SHA-256 of the complete file.
// Two installed paths share the same bytes. Ship that content only once.
const partSize = 1024 ** 3;
const geoPaths = [
 "public/assets/cities-seed.json", "public/assets/cities.pmtiles",
 "public/assets/countries.pmtiles", "public/assets/overture-physical.pmtiles",
 "public/assets/physical-relief.pmtiles", "public/assets/regions-seed.geojson",
 "public/assets/regions.pmtiles", "server/data/stock/regions.geojson"
];
function layout(files) {
 validateRows(files);
 need(files.length===geoPaths.length && files.every((r,i)=>r.path===geoPaths[i] &&
  r.bytes>0 && r.bytes<=8*partSize),"Invalid beta map inventory");
 const sizes=new Map(), rows=[];
 for(const file of files) {
  const hash=file.sha256;
  if(sizes.has(hash)) {
   need(sizes.get(hash)===file.bytes,"Inconsistent shared geography");
   continue;
  }
  sizes.set(hash,file.bytes);
  for(let offset=0,index=0;offset<file.bytes;offset+=partSize,index++) {
   rows.push({path:"erafield-geo-"+hash+"-"+String(index).padStart(4,"0")+".part",
    bytes:Math.min(partSize,file.bytes-offset),hash});
  }
 }
 return rows.sort((a,b)=>a.path<b.path?-1:1);
}
export function validateGeography(g) {
 need(keys(g,["manifestSha256","files","parts"]) && hex(g.manifestSha256,64),"Invalid geography descriptor");
 const expected=layout(g.files);
 validateRows(g.parts);
 need(g.parts.length===expected.length && g.parts.every((r,i)=>
  r.path===expected[i].path && r.bytes===expected[i].bytes &&
  (r.bytes===partSize || i>0 && expected[i-1].hash===expected[i].hash || r.sha256===expected[i].hash)),
  "Unexpected map part");
}
export async function describeGeography(manifest,dir) {
 directory(dir);
 const files=JSON.parse(manifest).assets.map(({path,bytes,sha256})=>({path,bytes,sha256}))
  .sort((a,b)=>a.path<b.path?-1:1);
 const parts=[],expected=layout(files);
 let full;
 for(const [i,row] of expected.entries()) {
  const file=path.join(dir,row.path);
  need(regular(file).size===row.bytes,"Map part size mismatch");
  if(row.hash!==expected[i-1]?.hash)full=createHash("sha256");
  const part=createHash("sha256");
  for await(const chunk of fs.createReadStream(file)){part.update(chunk);full.update(chunk);}
  need(row.hash===expected[i+1]?.hash || full.digest("hex")===row.hash,"Map content differs from installer");
  parts.push({path:row.path,bytes:row.bytes,sha256:part.digest("hex")});
 }
 return {manifestSha256:sha(manifest),files,parts};
}
export async function cachedGeography(g,appData=process.env.APPDATA) {
 if(!appData || !path.isAbsolute(appData))return false;
 validateGeography(g);
 const cache=path.join(appData,"erafield-geography-cache",g.manifestSha256);
 if(fs.existsSync(cache)){
  await checkTree(cache,g.files);
  return true;
 }
 // The Windows verifier also accepts a complete pre-cache beta profile.
 const profile=path.join(appData,"erafield-connected-alpha-data","erafield-private-desktop");
 if(!g.files.every(r=>fs.existsSync(path.join(profile,r.path))))return false;
 directory(profile);
 for(const r of g.files){
  const f=path.join(profile,r.path);
  directory(path.dirname(f));
  await checkFile(f,r);
 }
 return true;
}

function validateStableWeb(web,expected){
  need(expected?.channel==="stable","Expected a stable release");
  need(keys(web,["identity","files"]),"Missing stable web delivery");
  identity(web.identity,expected,"web");validateRows(web.files);
  need(web.files.every(r=>webPath(r.path)&&r.bytes<=25*1024*1024),"Disallowed web delivery path or file size");
  const rows=new Map(web.files.map(r=>[r.path,r]));
  for(const p of ["index.html","play/index.html","play/assets/erafield-build.json"])need(rows.has(p),"Missing stable web entry: "+p);
  for(const r of web.files.filter(r=>!r.path.startsWith("play/")&&r.path!=="index.html"))need(rows.get("play/"+r.path)?.sha256===r.sha256,"Static alias mismatch: "+r.path);
}

// Produce only the web inventory for release review. The signed manifest
// still goes through verifySignedReleaseManifest and full byte verification.
export async function describeStableWeb(site,expected){
 directory(site);
 const paths=walk(site);
 need(paths.length<=20000&&paths.every(webPath),"Unexpected stable website content");
 const raw=JSON.parse(small(path.join(site,"play/assets/erafield-build.json"),65536));
 const web={identity:identity(raw,expected,"web"),files:[]};
 for(const p of paths){
  const file=path.join(site,p),bytes=regular(file).size;
  need(bytes<=25*1024*1024,"Static asset exceeds 25 MiB");
  const h=createHash("sha256");
  for await(const b of fs.createReadStream(file))h.update(b);
  web.files.push({path:p,bytes,sha256:h.digest("hex")});
 }
 validateStableWeb(web,expected);
 return web;
}

export function windowsUnsignedWarning(version){
 need(parseGameVersion(version,"stable")&&!version.startsWith("0."),"Invalid unsigned stable version");
 return "The Windows "+version+" installer is unsigned. Windows may show an unknown publisher or a SmartScreen warning.";
}
export const windows100Warning=windowsUnsignedWarning("1.0.0");
export function verifySignedReleaseManifest({manifestBytes,signature,publicKey,expectedKeySha256,expected}){
 need(Buffer.isBuffer(manifestBytes)&&manifestBytes.length>0&&manifestBytes.length<=8*1024*1024,"Invalid manifest size");
 const key=createPublicKey(publicKey);need(key.asymmetricKeyType==="ed25519"&&hex(expectedKeySha256,64)&&keyDigest(key)===expectedKeySha256,"Release authority mismatch");
 need(Buffer.isBuffer(signature)&&signature.length===64&&verify(null,manifestBytes,key,signature),"Invalid release signature");
 const m=JSON.parse(manifestBytes.toString("utf8")),v=parseGameVersion(expected?.gameVersion,expected?.channel);
 need(v&&v.stage!=="development"&&v.channel===expected.channel&&hex(expected.sourceCommit,40),"Invalid release expectation");
 const allDesktop=m?.schema==="erafield-release-delivery/3"&&m.channel==="stable";
 need(keys(m,["schema","channel","gameVersion","sourceCommit","desktop","web","evidence"])&&(m.schema==="erafield-release-delivery/1"||m.schema==="erafield-release-delivery/2"&&m.channel==="beta"||allDesktop)&&m.channel===expected.channel&&m.gameVersion===expected.gameVersion&&m.sourceCommit===expected.sourceCommit,"Release manifest identity mismatch");
 const stable=m.channel==="stable";
 const unsigned=allDesktop&&!m.gameVersion.startsWith("0.")&&m.evidence?.windowsPublisher==="unsigned";
 const installerEvidence=unsigned?"installerReviewSha256":"installerSignatureSha256";
 need(keys(m.evidence,["runtimeSha256","packagingSha256","geographyRightsSha256",installerEvidence,"webAcceptanceSha256",...(unsigned?["windowsPublisher"]:[])]),"Incomplete signed acceptance references");
 for(const k of ["runtimeSha256","packagingSha256","geographyRightsSha256",installerEvidence])need(hex(m.evidence[k],64),"Missing acceptance reference: "+k);
 if(unsigned)need(m.evidence.installerReviewSha256===m.evidence.webAcceptanceSha256,"Unsigned installer review mismatch");
 need(stable?hex(m.evidence.webAcceptanceSha256,64):m.evidence.webAcceptanceSha256===null,"Web acceptance scope mismatch");
 const withMaps=m.schema==="erafield-release-delivery/2";
 need(keys(m.desktop,["identity","installer",...(withMaps?["geography"]:allDesktop?["platforms"]:[])]),"Invalid desktop delivery");
 if(allDesktop){
  const targets={"darwin-arm64":"command","linux-x64":"run"};
  need(keys(m.desktop.platforms,Object.keys(targets)),"Incomplete stable desktop targets");
  for(const [target,ext] of Object.entries(targets)){
   const entry=m.desktop.platforms[target];
   need(keys(entry,["installer","receiptSha256"])&&hex(entry.receiptSha256,64),"Missing platform receipt");
   const row=entry.installer;
   validateRows([row]);
   need(row.path==="erafield-stable-"+m.gameVersion+"-setup."+ext&&row.bytes>=64&&row.bytes<2**31,"Wrong stable platform installer");
  }
 }
 if(withMaps)validateGeography(m.desktop.geography);
 identity(m.desktop.identity,expected,"desktop");
 const i=m.desktop.installer,name="erafield-"+m.channel+"-"+m.gameVersion+"-setup.exe";
 validateRows([i]);need(i.path===name&&i.bytes>=64&&i.bytes<2*1024**3,"Invalid installer asset");
 if(!stable)need(m.web===null,"Beta must not deploy stable web");
 else{
  validateStableWeb(m.web,expected);
 }
 return m;
}

const beta=v=>parseGameVersion(v,'beta')?.stage==='beta';
const tagFor=v=>releaseTag('beta',v);
export function betaVersion(row){
 if(row.draft!==false || row.prerelease!==true || typeof row.tag_name!=='string')return null;
 const v=row.tag_name.replace(/^(?:beta-)?v/,'');
 return beta(v)&&tagFor(v)===row.tag_name?v:null;
}
export function selectBeta(rows,current){
 need(current==='fresh'||beta(current),'Expected fresh or an installed beta version');
 const versions=rows.map(betaVersion).filter(Boolean).sort(versionOrder);
 need(new Set(versions).size===versions.length,'Duplicate release');
 if(current==='fresh')return versions.at(-1)??null;
 need(versions.includes(current),'Installed version missing from release history. Check the upgrade path.');
 return versions.find(v=>versionOrder(v,current)>0)??null;
}
export function exactAssets(remote,rows){
 return Array.isArray(remote)&&remote.length===rows.length&&rows.every(r=>
  remote.some(a=>a.name===r.path&&a.state==='uploaded'&&a.size===r.bytes&&a.digest==='sha256:'+r.sha256));
}
