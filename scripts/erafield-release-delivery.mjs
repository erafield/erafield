// Release intake: exact accepted outputs, not a builder or admission bypass.
// The release authority's public key fingerprint must come from trusted configuration,
// never from the bundle. This module has no network or publication capability.
import fs from "node:fs";
import path from "node:path";
import {createHash,createPublicKey,verify} from "node:crypto";
import {fileURLToPath} from "node:url";
import {normalizeGameBuildIdentity,parseGameVersion} from "../src/runtime/erafieldVersion.js";
import {inspectGameSource,readGameVersion} from "./erafield-version.mjs";
import {verifyPrivateRenderer} from "../electron/erafieldRendererIdentity.mjs";
import {assertStaticWebBudget} from "./erafield-web-physical-assets.mjs";

const ROOT=fileURLToPath(new URL("../",import.meta.url));
const sha=b=>createHash("sha256").update(b).digest("hex");
const hex=(v,n)=>typeof v==="string"&&new RegExp("^[a-f0-9]{"+n+"}$").test(v);
const need=(ok,message)=>{if(!ok)throw Error(message);};
const keys=(obj,expected)=>obj&&typeof obj==="object"&&!Array.isArray(obj)&&Object.keys(obj).sort().join(",")===expected.slice().sort().join(",");
const regular=f=>{const s=fs.lstatSync(f);need(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1,"Non-regular input: "+f);return s;};
const directory=f=>{const s=fs.lstatSync(f);need(s.isDirectory()&&!s.isSymbolicLink(),"Non-regular directory: "+f);need(fs.realpathSync.native(f)===path.resolve(f),"Redirected directory: "+f);};
function small(f,max){const s=regular(f);need(s.size>0&&s.size<=max,"Invalid input size: "+f);return fs.readFileSync(f);}
const keyDigest=key=>sha(key.export({type:"spki",format:"der"}));
function validPath(p){
 return typeof p==="string"&&p.length<=400&&!p.includes("\\")&&p.split("/").every(s=>s.length>0&&s.length<=160&&/^[A-Za-z0-9_][A-Za-z0-9_. @()+-]*$/.test(s)&&!/[. ]$/.test(s)&&!/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s));
}
function validateRows(rows){
 need(Array.isArray(rows)&&rows.length>0&&rows.length<=20000,"Invalid inventory");
 const seen=new Set(),dirs=new Set(),prefixes=new Map();let last="";
 for(const r of rows){
  need(keys(r,["path","bytes","sha256"])&&validPath(r.path)&&Number.isSafeInteger(r.bytes)&&r.bytes>=0&&hex(r.sha256,64),"Invalid inventory row");
  const p=r.path.toLowerCase();need(r.path>last&&!seen.has(p)&&!dirs.has(p),"Duplicate, collision or unordered inventory");seen.add(p);last=r.path;
  const parts=r.path.split("/");for(let j=1;j<=parts.length;j++){const real=parts.slice(0,j).join("/"),fold=real.toLowerCase();need(!prefixes.has(fold)||prefixes.get(fold)===real,"Case-colliding directory");prefixes.set(fold,real);if(j<parts.length){need(!seen.has(fold),"File/directory collision");dirs.add(fold);}}
 }
}
function walk(root,rel="",rows=[]){
 directory(path.join(root,rel));
 for(const item of fs.readdirSync(path.join(root,rel),{withFileTypes:true})){
  const p=rel?rel+"/"+item.name:item.name;need(validPath(p),"Unsafe input path: "+p);
  if(item.isDirectory()&&!item.isSymbolicLink())walk(root,p,rows);
  else{regular(path.join(root,p));rows.push(p);}
 }
 return rows.sort();
}
async function checkFile(file,r){
 const s=regular(file);need(s.size===r.bytes,"Size mismatch: "+r.path);
 const h=createHash("sha256");let size=0;for await(const b of fs.createReadStream(file)){h.update(b);size+=b.length;}
 need(size===r.bytes&&h.digest("hex")===r.sha256,"Hash mismatch: "+r.path);
}
export async function checkTree(root,rows){
 validateRows(rows);need(JSON.stringify(walk(root))===JSON.stringify(rows.map(r=>r.path)),"Unexpected or missing bundle files");
 for(const r of rows)await checkFile(path.join(root,r.path),r);
}
function identity(raw,expected,platform){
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

export function readReleaseExpectation({root=ROOT,channel,reviewedCommit}){
 const s=inspectGameSource(root),v=readGameVersion(root);
 need(hex(reviewedCommit,40)&&s.sourceState==="clean"&&s.sourceCommit===reviewedCommit,"Release requires exact clean reviewed source");
 need(v.channel===channel&&v.stage!=="development","Version/channel not releasable");
 return {channel,gameVersion:v.gameVersion,sourceCommit:reviewedCommit};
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
function validateGeography(g) {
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

export function verifySignedReleaseManifest({manifestBytes,signature,publicKey,expectedKeySha256,expected}){
 need(Buffer.isBuffer(manifestBytes)&&manifestBytes.length>0&&manifestBytes.length<=8*1024*1024,"Invalid manifest size");
 const key=createPublicKey(publicKey);need(key.asymmetricKeyType==="ed25519"&&hex(expectedKeySha256,64)&&keyDigest(key)===expectedKeySha256,"Release authority mismatch");
 need(Buffer.isBuffer(signature)&&signature.length===64&&verify(null,manifestBytes,key,signature),"Invalid release signature");
 const m=JSON.parse(manifestBytes.toString("utf8")),v=parseGameVersion(expected?.gameVersion,expected?.channel);
 need(v&&v.stage!=="development"&&v.channel===expected.channel&&hex(expected.sourceCommit,40),"Invalid release expectation");
 need(keys(m,["schema","channel","gameVersion","sourceCommit","desktop","web","evidence"])&&(m.schema==="erafield-release-delivery/1"||m.schema==="erafield-release-delivery/2"&&m.channel==="beta")&&m.channel===expected.channel&&m.gameVersion===expected.gameVersion&&m.sourceCommit===expected.sourceCommit,"Release manifest identity mismatch");
 const stable=m.channel==="stable";
 need(keys(m.evidence,["runtimeSha256","packagingSha256","geographyRightsSha256","installerSignatureSha256","webAcceptanceSha256"]),"Incomplete signed acceptance references");
 for(const k of ["runtimeSha256","packagingSha256","geographyRightsSha256","installerSignatureSha256"])need(hex(m.evidence[k],64),"Missing acceptance reference: "+k);
 need(stable?hex(m.evidence.webAcceptanceSha256,64):m.evidence.webAcceptanceSha256===null,"Web acceptance scope mismatch");
 const withMaps=m.schema==="erafield-release-delivery/2";
 need(keys(m.desktop,withMaps?["identity","installer","geography"]:["identity","installer"]),"Invalid desktop delivery");
 if(withMaps)validateGeography(m.desktop.geography);
 identity(m.desktop.identity,expected,"desktop");
 const i=m.desktop.installer,name="erafield-"+m.channel+"-"+m.gameVersion+"-setup.exe";
 validateRows([i]);need(i.path===name&&i.bytes>=64&&i.bytes<2*1024**3,"Invalid installer asset");
 if(!stable)need(m.web===null,"Beta must not deploy stable web");
 else{
  need(keys(m.web,["identity","files"]),"Missing stable web delivery");
  identity(m.web.identity,expected,"web");validateRows(m.web.files);
  need(m.web.files.every(r=>webPath(r.path)&&r.bytes<=25*1024*1024),"Disallowed web delivery path or file size");
  const rows=new Map(m.web.files.map(r=>[r.path,r]));
  for(const p of ["index.html","play/index.html","play/assets/erafield-build.json"])need(rows.has(p),"Missing stable web entry: "+p);
  for(const r of m.web.files.filter(r=>!r.path.startsWith("play/")&&r.path!=="index.html"))need(rows.get("play/"+r.path)?.sha256===r.sha256,"Static alias mismatch: "+r.path);
 }
 return m;
}
export async function verifyStableSite({site,m,expected,landingBytes}){
 need(m.channel==="stable"&&m.web&&Buffer.isBuffer(landingBytes),"Missing stable web delivery");
 const rows=new Map(m.web.files.map(r=>[r.path,r]));
 await checkTree(site,m.web.files);
 need(sha(landingBytes)===rows.get("index.html").sha256,"Landing page differs from exact reviewed source");
 verifyPrivateRenderer(path.join(site,"play","index.html"),"web",m.gameVersion,m.channel);
 const raw=JSON.parse(small(path.join(site,"play","assets","erafield-build.json"),65536));identity(raw,expected,"web");
 need(raw.build===m.web.identity.build,"Web compiler build differs from signed identity");
 const html=small(path.join(site,"play","index.html"),25*1024*1024).toString("utf8");
 need(!/Local browser preview|local-preview-ready|<meta[^>]*name=["']robots["'][^>]*content=["'][^"']*noindex/i.test(html),"Local preview cannot be deployed");
 assertStaticWebBudget(site);
}
export async function verifyReleaseDelivery({bundleRoot,landingBytes,...options}){
 const m=verifySignedReleaseManifest(options),stable=m.channel==="stable",i=m.desktop.installer;
 directory(bundleRoot);need(JSON.stringify(fs.readdirSync(bundleRoot).sort())===JSON.stringify(stable?["desktop","site"]:["desktop"]),"Unexpected release input roots");
 await checkTree(path.join(bundleRoot,"desktop"),[i,...(m.desktop.geography?.parts??[])]);
 const fd=fs.openSync(path.join(bundleRoot,"desktop",i.path),"r");
 try{const b=Buffer.alloc(2);need(fs.readSync(fd,b,0,2,0)===2&&b.toString()==="MZ","Installer is not a Windows executable");}finally{fs.closeSync(fd);}
 if(stable)await verifyStableSite({site:path.join(bundleRoot,"site"),m,expected:options.expected,landingBytes});
 return m;
}
export async function prepareReleaseDelivery(options,output){
 const m=await verifyReleaseDelivery(options);
 need(path.isAbsolute(output)&&!fs.existsSync(output),"Fresh absolute delivery directory required");
 directory(path.dirname(output));fs.mkdirSync(output);
 const assets=path.join(output,"release-assets");fs.mkdirSync(assets);
 const i=m.desktop.installer;
 const parts=m.desktop.geography?.parts??[];
 for(const r of [i,...parts]){
  fs.copyFileSync(path.join(options.bundleRoot,"desktop",r.path),path.join(assets,r.path),fs.constants.COPYFILE_EXCL);
  await checkFile(path.join(assets,r.path),r);
 }
 fs.writeFileSync(path.join(assets,"release-manifest.json"),options.manifestBytes,{flag:"wx"});
 fs.writeFileSync(path.join(assets,"release-manifest.sig"),options.signature,{flag:"wx"});
 if(m.web){
  const site=path.join(output,"site");fs.mkdirSync(site);
  for(const r of m.web.files){const d=path.join(site,r.path);fs.mkdirSync(path.dirname(d),{recursive:true});fs.copyFileSync(path.join(options.bundleRoot,"site",r.path),d,fs.constants.COPYFILE_EXCL);}
  await checkTree(site,m.web.files);assertStaticWebBudget(site);
 }
 const receipt={schema:"erafield-release-delivery-receipt/1",status:"verified-delivery-inputs",repository:"erafield/erafield",tag:releaseTag(m.channel,m.gameVersion),target:m.sourceCommit,channel:m.channel,prerelease:m.channel==="beta",assets:[i.path,"release-manifest.json","release-manifest.sig",...parts.map(r=>r.path)],manifestSha256:sha(options.manifestBytes),site:m.web?"site":null,webRoute:m.web?"/play/":null,published:false,deployed:false};
 fs.writeFileSync(path.join(output,"delivery-receipt.json"),JSON.stringify(receipt,null,2)+"\n",{flag:"wx"});
 return receipt;
}
async function main(){
 const [channel,reviewedCommit,bundleRoot,manifest,signature,key,output,...extra]=process.argv.slice(2);
 need(!extra.length&&["stable","beta"].includes(channel)&&[bundleRoot,manifest,signature,key,output].every(p=>typeof p==="string"&&path.isAbsolute(p)),"Usage: channel reviewedCommit absoluteBundle absoluteManifest absoluteSignature absolutePublicKey absoluteOutput");
 const expected=readReleaseExpectation({channel,reviewedCommit});
 const result=await prepareReleaseDelivery({bundleRoot,manifestBytes:small(manifest,8*1024*1024),signature:small(signature,64),publicKey:small(key,16384),expectedKeySha256:process.env.ERAFIELD_RELEASE_KEY_SHA256,expected,landingBytes:channel==="stable"?small(path.join(ROOT,"erafield-site","index.html"),25*1024*1024):undefined},output);
 console.log(JSON.stringify(result));
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(e=>{console.error(e.message);process.exitCode=1;});
