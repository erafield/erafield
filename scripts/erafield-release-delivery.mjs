// Release intake: exact accepted outputs, not a builder or admission bypass.
// The release authority's public key fingerprint must come from trusted configuration,
// never from the bundle. This module has no network or publication capability.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import {small,directory,checkFile,checkTree,identity,releaseTag,verifySignedReleaseManifest} from "../electron/erafieldReleaseVerification.mjs";
export {releaseTag,checkTree,verifySignedReleaseManifest,describeGeography,cachedGeography} from "../electron/erafieldReleaseVerification.mjs";
import {inspectGameSource,readGameVersion} from "./erafield-version.mjs";
import {verifyPrivateRenderer} from "../electron/erafieldRendererIdentity.mjs";
import {assertStaticWebBudget} from "./erafield-web-physical-assets.mjs";

const ROOT=fileURLToPath(new URL("../",import.meta.url));
const sha=b=>createHash("sha256").update(b).digest("hex");
const hex=(v,n)=>typeof v==="string"&&new RegExp("^[a-f0-9]{"+n+"}$").test(v);
const need=(ok,message)=>{if(!ok)throw Error(message);};
export function readReleaseExpectation({root=ROOT,channel,reviewedCommit}){
 const s=inspectGameSource(root),v=readGameVersion(root);
 need(hex(reviewedCommit,40)&&s.sourceState==="clean"&&s.sourceCommit===reviewedCommit,"Release requires exact clean reviewed source");
 need(v.channel===channel&&v.stage!=="development","Version/channel not releasable");
 return {channel,gameVersion:v.gameVersion,sourceCommit:reviewedCommit};
}
export function checkStableHtml(html){
 need(!/Local browser preview|local-preview-ready|<meta[^>]*name=["']robots["'][^>]*content=["'][^"']*noindex/i.test(html),"Local preview cannot be deployed");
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
 checkStableHtml(html);
 assertStaticWebBudget(site);
}
export async function verifyReleaseDelivery({bundleRoot,landingBytes,...options}){
 const m=verifySignedReleaseManifest(options),stable=m.channel==="stable",i=m.desktop.installer;
 directory(bundleRoot);need(JSON.stringify(fs.readdirSync(bundleRoot).sort())===JSON.stringify(stable?["desktop","site"]:["desktop"]),"Unexpected release input roots");
 await checkTree(path.join(bundleRoot,"desktop"),[i,...Object.values(m.desktop.platforms??{}).map(p=>p.installer),...(m.desktop.geography?.parts??[])].sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0));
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
 const parts=m.desktop.geography?.parts??Object.values(m.desktop.platforms??{}).map(p=>p.installer);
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
