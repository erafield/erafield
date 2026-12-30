// Compile an already admitted, independently reviewed exact image.
// This is a separate release assembly entry, not a way to turn a quarantined
// payload or a local test fixture into an accepted production installer.
import {geographyPin,geographyTag,mapParts} from "./stable/map-downloads.mjs";
import {cityTable,parseCities} from "../electron/erafieldCities.mjs";
import fs from "node:fs";
import {MODERN_DAY_REGIONS} from "../server/modernDaySeed.js";
import {packedRegions,verifyPackedRegions} from "./desktop/packed-map.mjs";
import {createGzip} from "node:zlib";
import {pipeline} from "node:stream/promises";
import {validateGeography} from "../electron/erafieldReleaseVerification.mjs";
import {hostedCscHash,hostedCompilerPath,checkHostedCompiler} from "./desktop/compiler.mjs";
import path from "node:path";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
import {normalizeGameBuildIdentity} from "../src/runtime/erafieldVersion.js";
import {readReleaseExpectation} from "./erafield-release-delivery.mjs";
import {verifyWindowsBuildPlan,installerPlan,renderInstallerScript,renderUninstallerFactory,renderInstallVerifier,normalizedRows,normalizedNsisRows,deriveReviewedImageRows} from "./erafield-windows-install-plan.mjs";
const ROOT=fileURLToPath(new URL("../",import.meta.url));
const require=createRequire(import.meta.url);
const sha=b=>createHash("sha256").update(b).digest("hex");
const need=(v,m)=>{if(!v)throw Error(m);};
const samePath=(a,b)=>path.relative(a,b)==="";
const absolute=p=>typeof p==="string"&&path.isAbsolute(p)&&path.normalize(p)===p;
const dir=p=>{const s=fs.lstatSync(p);need(absolute(p)&&s.isDirectory()&&!s.isSymbolicLink()&&samePath(fs.realpathSync.native(p),p),"Noncanonical directory: "+p);};
const small=(p,max=16*1024*1024)=>{need(absolute(p),"Absolute input required");const s=fs.lstatSync(p);need(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1&&s.size>0&&s.size<=max&&samePath(fs.realpathSync.native(p),p),"Invalid input: "+p);return fs.readFileSync(p);};
const put=(p,b)=>fs.writeFileSync(p,b,{flag:"wx"});
const git=(...args)=>execFileSync("git",["-C",ROOT,...args],{maxBuffer:32*1024*1024,windowsHide:true});
const digestFile=async(p)=>{const s=fs.lstatSync(p),h=createHash("sha256");need(absolute(p)&&s.isFile()&&!s.isSymbolicLink()&&s.nlink===1&&samePath(fs.realpathSync.native(p),p),"Nonregular file");let bytes=0;for await(const b of fs.createReadStream(p)){h.update(b);bytes+=b.length;}need(bytes===s.size,"File changed while hashing");return {bytes,sha256:h.digest("hex")};};
async function verifyExactTree(root,rows){
 dir(root);
 const remaining=new Map(rows.map(r=>[r.path,r]));
 async function walk(folder,relative=""){
  dir(folder);
  for(const entry of fs.readdirSync(folder,{withFileTypes:true})){
   const p=relative?relative+"/"+entry.name:entry.name,f=path.join(folder,entry.name);
   if(entry.isDirectory()&&!entry.isSymbolicLink()){
    need(rows.some(r=>r.path.startsWith(p+"/")),"Unexpected reviewed directory: "+p);await walk(f,p);
   }else{
    const r=remaining.get(p);need(r,"Unexpected reviewed input: "+p);
    const actual=await digestFile(f);need(actual.bytes===r.bytes&&actual.sha256===r.sha256,"Reviewed input mismatch: "+p);remaining.delete(p);
   }
  }
 }
 await walk(root);need(remaining.size===0,"Missing reviewed input");
}
export async function verifyNsisTree(root,rows){normalizedNsisRows(rows);await verifyExactTree(root,rows);}
export async function verifyInstallImage(root,rows){normalizedRows(rows,{image:true});await verifyExactTree(root,rows);}
function sourceBytes(relative,commit){
 const b=small(path.join(ROOT,relative),16*1024*1024);
 need(b.equals(git("show",commit+":"+relative)),"Release source blob differs: "+relative);
 return b;
}
function fixedProfileGeography(m){
 const required=["public/assets/regions.pmtiles","public/assets/countries.pmtiles","public/assets/cities.pmtiles","public/assets/cities-seed.json","public/assets/regions-seed.geojson","server/data/stock/regions.geojson","public/assets/physical-relief.pmtiles","public/assets/overture-physical.pmtiles"];
 const rows=m?.assets;
 need(Array.isArray(rows)&&rows.length===required.length&&required.every(p=>rows.filter(r=>r.path===p).length===1),"Unexpected geography manifest");
 const sorted=rows.map(({path,bytes,sha256})=>({path,bytes,sha256})).sort((a,b)=>a.path<b.path?-1:1);
 for(const r of sorted)need(Number.isSafeInteger(r.bytes)&&r.bytes>0&&r.bytes<=8*1024**3&&/^[a-f0-9]{64}$/.test(r.sha256),"Invalid geography pin");
 return sorted;
}
export function verifyWorkshopEvidence(res,ad){
 if(ad.mode!=="workshop-ordinary")return;
 const evidence=small(path.join(res,"ordinary-workshop-evidence.json"),2_000_000);
 need(sha(evidence)===ad.ordinaryWorkshopEvidenceSha256,"Workshop admission evidence mismatch");
}

const framework=()=>path.join(process.env.WINDIR,"Microsoft.NET","Framework64","v4.0.30319");
// Windows servicing may hardlink Framework64's compiler to WinSxS.
// Accept a second name only when both canonical system files share the
// reviewed bytes and the same NTFS file ID. Payload files stay single-link.
export function checkInstallerCompiler(csc,digest){
 const root=process.env.WINDIR;
 if(digest===hostedCscHash){
  need(process.platform==="win32"&&samePath(csc,hostedCompilerPath(process.env.RUNNER_TEMP)),"Unexpected hosted compiler path");
  return checkHostedCompiler(csc);
 }
 need(process.platform==="win32"&&samePath(csc,path.join(root,"Microsoft.NET","Framework64","v4.0.30319","csc.exe")),"Unexpected compiler path");
 const stat=fs.lstatSync(csc,{bigint:true});
 if(stat.nlink===1n){
  need(sha(small(csc,32*1024*1024))===digest,"Reviewed C# compiler digest mismatch");
  return;
 }
 need(stat.isFile()&&stat.nlink===2n&&stat.ino>0n&&stat.size>0n&&stat.size<=33554432n,"Invalid serviced compiler");
 const store=path.join(root,"WinSxS");
 dir(store);
 const matches=fs.readdirSync(store).filter(name=>/^amd64_netfx4-csc_exe_b03f5f7f11d50a3a_[0-9.]+_none_[0-9a-f]{16}$/i.test(name))
  .map(name=>path.join(store,name,"csc.exe")).filter(file=>{
   if(!fs.existsSync(file))return false;
   const side=fs.lstatSync(file,{bigint:true});
   return side.isFile()&&side.nlink===2n&&stat.dev===side.dev&&stat.ino===side.ino;
  });
 need(matches.length===1&&[csc,matches[0]].every(file=>samePath(file,fs.realpathSync.native(file))&&sha(fs.readFileSync(file))===digest),"Windows servicing identity or digest mismatch");
}
export function requireGuiHelper(bytes){
 const pe=bytes.length>=64?bytes.readUInt32LE(60):0;
 need(pe>=64&&pe+94<=bytes.length&&bytes.readUInt16LE(0)===0x5a4d&&bytes.readUInt32LE(pe)===0x4550&&
  bytes.readUInt16LE(pe+20)>=70&&[0x10b,0x20b].includes(bytes.readUInt16LE(pe+24))&&
  bytes.readUInt16LE(pe+24+68)===2,"Installer verifier must use the Windows GUI subsystem");
}
export function stableSetupPins(map){
 need(sha(map)===geographyPin,"Unknown stable geography delivery");
 const parts=new Map();
 for(const asset of JSON.parse(map).assets)
  for(const row of mapParts(asset))parts.set(row.path,row);
 need(parts.size===9,"Incomplete stable geography");
 return "internal static partial class VerifyInstall {\n"+
  'const string MapTag="'+geographyTag+'";\nstatic readonly Entry[] Parts={'+
  [...parts.values()].map(r=>'new Entry('+JSON.stringify(r.path)+','+r.bytes+'L,"'+r.sha256+'")').join(",\n")+"};\n}\n";
}
export function compileInstallerHelper(csc,digest,output,cs,helper,stable){
 checkInstallerCompiler(csc,digest);
 const args=["/nologo","/target:winexe","/optimize+","/out:"+helper,cs];
 if(stable){
  const pins=path.join(output,"StableMaps.cs"),downloads=path.join(output,"AtlasDownloads.cs");
  put(pins,stableSetupPins(stable.map));
  put(downloads,stable.downloads);
  args.push("/define:STABLE_SETUP_MAPS","/reference:System.Net.Http.dll",pins,downloads);
 }
 put(path.join(output,"csc.log"),execFileSync(csc,args,{cwd:output,windowsHide:true,maxBuffer:4*1024*1024}));
 checkInstallerCompiler(csc,digest);
 requireGuiHelper(small(helper));
}

// Read both the roster and its plates from the reviewed source.
function embedAtlas(args,output,read,logo){
 const table=read(cityTable);
 const plates=parseCities(table).map(([id])=>id+".svg");
 for(const name of ["cities.txt",...plates,"Introduction.svg","Installing.svg","logo.png"]){
  const file=path.join(output,name);
  put(file,name==="cities.txt"?table:name==="logo.png"?logo:read("build-erafield/atlas/"+name));
  args.push("/resource:"+file+","+name);
 }
}

export function compileAtlasSetup({csc,digest,output,read,logo,icon}){
 const wpf=path.join(framework(),"WPF");
 const input=path.join(output,"AtlasSetup.cs"),shell=path.join(output,"setup-ui.exe");
 const args=["/nologo","/target:winexe","/optimize+","/codepage:65001","/out:"+shell,"/win32icon:"+icon];
 for(const name of ["WindowsBase","PresentationCore","PresentationFramework"])
  args.push("/reference:"+path.join(wpf,name+".dll"));
 args.push("/reference:System.Xml.Linq.dll","/reference:System.Xaml.dll");
 put(input,read("build-erafield/AtlasSetup.cs"));
 embedAtlas(args,output,read,logo);
 checkInstallerCompiler(csc,digest);
 put(path.join(output,"atlas-csc.log"),execFileSync(csc,[...args,input],{cwd:output,windowsHide:true,maxBuffer:4*1024*1024}));
 checkInstallerCompiler(csc,digest);
 requireGuiHelper(small(shell));
 return shell;
}

// Pin the previously reviewed transport manifest as well as the complete map
// hashes compiled into the verifier. Release assets cannot supply new paths.
export function setupMapPins(bytes,manifestSha256,client){
 need(sha(bytes)==="53c705d07be9de6a15263d9da2a65b4238070d9cda7110a5af0da145eb29a480","Unknown geography delivery");
 const g=JSON.parse(bytes).desktop.geography;
 validateGeography(g);
 need(g.manifestSha256===manifestSha256&&/^[\w.-]{8,64}$/.test(client)&&typeof client==="string","Invalid setup binding");
 return "internal static partial class VerifyInstall {\n"+
  "const string Client="+JSON.stringify(client)+";\nstatic readonly Entry[] Parts={"+
  g.parts.map(r=>'new Entry('+JSON.stringify(r.path)+','+r.bytes+'L,"'+r.sha256+'")').join(",\n")+"};\n}\n";
}

// One managed setup application. Its gzip resource contains only the reviewed
// rows in inventory order. There are no archive-supplied paths or executables
// to run from a staging directory. NSIS only produces uninstall.exe at build time.
export async function buildAtlasBeta({csc,digest,output,read,logo,icon,setup,cs,helper,image,rows,p,nsisRoot,pins}){
 const compile=(log,args)=>{
  checkInstallerCompiler(csc,digest);
  put(path.join(output,log),execFileSync(csc,["/nologo","/optimize+","/codepage:65001","/target:winexe",...args],
   {cwd:output,windowsHide:true,maxBuffer:4*1024*1024}));
  checkInstallerCompiler(csc,digest);
 };
 const source=name=>{const f=path.join(output,name);put(f,read("build-erafield/"+name));return f;};
 const location=source("AtlasLocation.cs");
 compile("remove.log",["/define:ATLAS_REMOVE","/out:"+helper,cs,location]);
 requireGuiHelper(small(helper));
 const factory=path.join(output,"make-uninstaller.exe"),nsi=path.join(output,"remove.nsi");
 put(nsi,renderUninstallerFactory({p,helper,icon,output:factory,rows}));
 await verifyNsisTree(nsisRoot,p.nsis);
 put(path.join(output,"remove-nsis.log"),execFileSync(path.join(nsisRoot,"Bin","makensis.exe"),["/NOCONFIG","/V2",nsi],{cwd:output,windowsHide:true}));
 requireGuiHelper(small(factory));
 execFileSync(factory,[],{cwd:output,windowsHide:true,timeout:60000});
 const uninstall=path.join(output,"uninstall.exe"),u=small(uninstall);
 requireGuiHelper(u);
 const bind=path.join(output,"AtlasPins.cs");
 const versions=[p.predecessor,...p.additionalPredecessors].map(x=>JSON.stringify(x.identity.gameVersion));
 put(bind,pins+'internal static partial class VerifyInstall { static readonly string[] KnownVersions={'+versions.join(",")+'}; }\n'+'internal static partial class VerifyInstall { static readonly Entry Uninstaller=new Entry("uninstall.exe",'+u.length+'L,"'+sha(u)+'"); }\n');
 const payload=path.join(output,"image.gz");
 async function* bytes(){
  for(const r of rows)yield* fs.createReadStream(path.join(image,r.path));
  yield u;
 }
 await pipeline(bytes(),createGzip({level:6}),fs.createWriteStream(payload,{flags:"wx"}));
 const args=["/define:ATLAS_BOOTSTRAP","/main:AtlasSetup","/platform:x64","/out:"+setup,"/win32icon:"+icon,
  "/win32manifest:"+source("AtlasSetup.manifest"),"/resource:"+payload+",image.gz",
  "/reference:System.Xml.Linq.dll","/reference:System.Xaml.dll","/reference:System.Windows.Forms.dll",
  "/reference:System.Net.Http.dll","/reference:System.Web.Extensions.dll","/reference:Microsoft.CSharp.dll"];
 for(const name of ["WindowsBase","PresentationCore","PresentationFramework"])
  args.push("/reference:"+path.join(framework(),"WPF",name+".dll"));
 embedAtlas(args,output,read,logo);
 compile("atlas-csc.log",[...args,cs,location,bind,source("AtlasSetup.cs"),source("AtlasInstall.cs"),source("AtlasDownloads.cs"),source("AtlasWindow.cs")]);
 const fd=fs.openSync(setup,"r"),header=Buffer.alloc(4096);
 try{fs.readSync(fd,header);requireGuiHelper(header);}finally{fs.closeSync(fd);}
}

export async function buildReviewedWindows({channel,reviewedCommit,planFile,signatureFile,keyFile,imageRoot,nsisRoot,output,transport}){
 need(process.platform==="win32","Windows release builder requires Windows");
 const expected=readReleaseExpectation({root:ROOT,channel,reviewedCommit});
 const tree=git("rev-parse","HEAD^{tree}").toString().trim();
 // Signature and complete reviewed plan before importing build tools or opening image.
 const bytes=small(planFile),plan=verifyWindowsBuildPlan({bytes,signature:small(signatureFile,64),publicKey:small(keyFile,16384),expectedKeySha256:process.env.ERAFIELD_RELEASE_KEY_SHA256,expected,expectedTree:tree});
 need(absolute(output)&&!fs.existsSync(output),"Fresh build output required");
 dir(path.dirname(output));dir(imageRoot);dir(nsisRoot);
 const overlap=(a,b)=>{const r=path.relative(a,b);return !r||!path.isAbsolute(r)&&r!==".."&&!r.startsWith(".."+path.sep);};
 for(const input of [ROOT,imageRoot,nsisRoot])need(!overlap(input,output)&&!overlap(output,input),"Output overlaps reviewed input");
 await verifyInstallImage(imageRoot,plan.image);await verifyNsisTree(nsisRoot,plan.nsis);
 const csc=plan.cscSha256===hostedCscHash
  ?hostedCompilerPath(process.env.RUNNER_TEMP):path.join(framework(),"csc.exe");
 checkInstallerCompiler(csc,plan.cscSha256);
 // The actual accepted archive is supplied, never fabricated from a blocked
 // launch record. Recheck every member, the native admission and stage custody.
 const {verifyPayloadArchive}=await import("./erafield-payload-archive.mjs");
 const {readConnectedAdmission}=await import("../electron/erafieldConnectedDesktopEntry.mjs");
 const {verifyTrustedRuntime}=await import("../electron/erafieldConnectedRuntimeVerification.mjs");
 const {readOwnedIcons,embedOwnedIcons,readOwnedInstallerIcon}=await import("./erafield-windows-icon.mjs");
 const asar=require("@electron/asar"),archive=path.join(imageRoot,"resources","app.asar");
 verifyPayloadArchive(asar,archive,plan.archiveInventory);
 const member=p=>asar.extractFile(archive,p.split("/").join(path.sep),false);
 const json=p=>JSON.parse(member(p));
 const identity=normalizeGameBuildIdentity(json("dist/assets/erafield-build.json"));
 need(identity&&JSON.stringify(identity)===JSON.stringify(normalizeGameBuildIdentity(plan.identity)),"Embedded compiler identity mismatch");
 const pkg=json("package.json");
 need(pkg.name==="erafield"&&pkg.version===expected.gameVersion&&pkg.erafieldChannel===expected.channel&&pkg.main==="electron/erafieldConnectedMain.mjs","Unexpected packaged entrypoint");
 const launch=json("electron/erafield-connected-launch.json");
 need(Object.keys(launch).sort().join(",")==="admissionSha256,schema,status"&&launch.schema==="erafield-connected-launch/1"&&launch.status==="approved"&&launch.admissionSha256===plan.admissionSha256,"Launch admission remains blocked");
 const res=path.join(imageRoot,"resources","erafield-connected-admission"),ad=readConnectedAdmission({file:path.join(res,"admission.json"),expectedSha256:plan.admissionSha256});
 verifyWorkshopEvidence(res,ad);
 const refs={"host-evidence.json":ad.hostEvidenceSha256,"geography-evidence.json":ad.geographyEvidenceSha256,"catalogue-review.json":ad.catalogueReviewSha256};
 if(ad.accountLifecycle){refs["challenge-evidence.json"]=ad.accountLifecycle.challengeEvidenceSha256;refs["provider-evidence.json"]=ad.accountLifecycle.providerEvidenceSha256;}
 if(ad.communityLifecycle)refs["community-lifecycle-evidence.json"]=ad.communityLifecycle.evidenceSha256;
 if(ad.mode==="production-full"){refs["content-policy-review.json"]=ad.contentPolicyReviewSha256;need(sha(member("electron/erafieldProductionContentPolicy.mjs"))===ad.contentPolicySha256,"Content policy source pin mismatch");}
 for(const [f,h] of Object.entries(refs))need(sha(small(path.join(res,f),2_000_000))===h,"Admission evidence mismatch: "+f);
 need(small(path.join(res,"verify-profile-acl.exe"),65536).equals(sourceBytes("build-erafield/verify-profile-acl.exe",reviewedCommit)),"Profile ACL helper differs from reviewed source");
 const runtime=verifyTrustedRuntime({root:path.join(res,"trusted-runtime-stage"),receiptPath:path.join(res,"trusted-stage-receipt.json"),receiptSha256:ad.runtimeReceiptSha256,inventorySha256:ad.runtimeInventorySha256});
 const closure=JSON.parse(sourceBytes("community-services/trusted-runtime-closure.json",reviewedCommit)),runtimeReceipt=JSON.parse(small(path.join(res,"trusted-stage-receipt.json"),2_000_000));
 need(closure.schema==="erafield-trusted-runtime-closure/1"&&closure.sourceClosureInventory===runtime.inventorySha256&&JSON.stringify(closure.rows)===JSON.stringify(runtimeReceipt.rows),"Trusted runtime differs from reviewed source closure");
 const geo=json("electron/erafield-desktop-geography.json"),map=member("scripts/map-assets.json");
 need(geo.status==="approved-private-desktop"&&geo.reviewedBy&&geo.geographyEvidence&&geo.manifestSha256===sha(map)&&sha(member("electron/erafield-desktop-geography.json"))===ad.geographyEvidenceSha256,"Geography acceptance missing or not bound to admission");
 need(map.equals(sourceBytes("scripts/map-assets.json",reviewedCommit)),"Geography manifest differs from reviewed source");
 const seeds=["server/seed/default/regions.geojson","server/seed/default/cities.geojson","server/seed/earlier/fault-lines-2014-v1.geojson"];
 need(Object.keys(geo.seedSha256??{}).sort().join(",")===seeds.slice().sort().join(",")&&seeds.every(p=>sha(member(p))===geo.seedSha256[p]),"Geographic seeds differ from admission");
 const geography=fixedProfileGeography(JSON.parse(map));
 const html=member("dist/index.html").toString("utf8");
 need(html.split('<meta name="erafield-private-renderer" content="desktop">').length===2&&html.split('<meta name="erafield-game-version" content="'+expected.gameVersion+'">').length===2&&html.split('<meta name="erafield-release-channel" content="'+expected.channel+'">').length===2&&(html.match(/erafield-release-channel/gi)||[]).length===1,"Renderer identity mismatch");
 need(member("electron/erafieldDesktopGate.cjs").equals(sourceBytes("electron/erafieldDesktopGate.cjs",reviewedCommit)),"Native quarantine source mismatch");
 const {requiredPayloadSourcePaths}=await import("./erafield-payload-stage.mjs");
 const heldHistorical="server/seed/earlier/modern-day-world-2026-10-v1.geojson";
 // The four withheld geographic inputs are independently bound by the signed
 // archive inventory and geography review. Do not copy or acquire them here.
 const approvedOverrides=new Set(["electron/erafield-connected-launch.json","electron/erafield-desktop-geography.json",...seeds,heldHistorical]);
 for(const p of [...seeds,heldHistorical]){
  const tracked=git("ls-tree",reviewedCommit,"--",p).length>0;
  if(tracked)need(member(p).equals(sourceBytes(p,reviewedCommit)),"Tracked geographic input differs: "+p);
  else need(member(p).length>0,"Reviewed held geographic input missing: "+p);
 }
 for(const p of requiredPayloadSourcePaths(ROOT,"connected-quarantined")){
  if(approvedOverrides.has(p))continue;
  if(p===MODERN_DAY_REGIONS){
   need(!plan.archiveInventory.some(row=>row.path===p),"Duplicate raw Modern Day map");
   // The uncompressed checkout is bounded by the exact reviewed Git blob.
   // The shipped member still has to meet the 16 MiB source limit.
   const original=git("show",reviewedCommit+":"+p);
   need(small(path.join(ROOT,p),original.length).equals(original),"Release source blob differs: "+p);
   verifyPackedRegions(member(packedRegions),original);
  }else need(member(p).equals(sourceBytes(p,reviewedCommit)),"Packaged source mismatch: "+p);
 }
 // Preserve every non-icon PE resource; compiler outputs are unsigned until
 // a separate accepted Authenticode signing step. No existing image is edited.
 const iconSet=readOwnedIcons(ROOT,channel),icon=readOwnedInstallerIcon(ROOT,channel);
 const stamped=embedOwnedIcons(small(path.join(imageRoot,"erafield.exe"),512*1024*1024),iconSet,channel);
 fs.mkdirSync(output);const image=path.join(output,"image");fs.mkdirSync(image);
 const rows=plan.image.map(r=>r.path==="erafield.exe"?{path:r.path,bytes:stamped.output.length,sha256:sha(stamped.output)}:r);
 normalizedRows(rows,{image:true});
 for(const r of rows){
  const dest=path.join(image,r.path);fs.mkdirSync(path.dirname(dest),{recursive:true});
  if(r.path==="erafield.exe")put(dest,stamped.output);else fs.copyFileSync(path.join(imageRoot,r.path),dest,fs.constants.COPYFILE_EXCL);
 }
 await verifyInstallImage(image,rows);
 const c=installerPlan(plan),cs=path.join(output,"VerifyInstall.cs"),helper=path.join(output,"verify-install.exe"),ico=path.join(output,"installer.ico"),nsi=path.join(output,"installer.nsi"),setup=path.join(output,c.artifactName);
 put(ico,icon.bytes);put(cs,renderInstallVerifier(sourceBytes("build-erafield/VerifyInstall.cs",reviewedCommit).toString("utf8"),plan,rows,geography,sha(map)));
 let shell;
 if(channel==="beta"&&plan.cscSha256===hostedCscHash){
  const pins=setupMapPins(transport,sha(map),pkg.erafieldUpdateClientId);
  await buildAtlasBeta({csc,digest:plan.cscSha256,output,cs,helper,image,rows,p:plan,setup,nsisRoot,pins,
   read:file=>sourceBytes(file,reviewedCommit),icon:ico,logo:readOwnedIcons(ROOT,"stable").find(row=>row.size===256).bytes});
  shell=setup;
 }else{
 compileInstallerHelper(csc,plan.cscSha256,output,cs,helper,channel==="stable"?
  {map,downloads:sourceBytes("build-erafield/AtlasDownloads.cs",reviewedCommit)}:null);
 shell=compileAtlasSetup({csc,digest:plan.cscSha256,output,read:file=>sourceBytes(file,reviewedCommit),
  logo:readOwnedIcons(ROOT,"stable").find(row=>row.size===256).bytes,icon:ico});
 put(nsi,renderInstallerScript({p:plan,image,helper,icon:ico,shell,output:setup,rows}));
 // Recheck the tool and image just before the only installer compiler call.
 await verifyNsisTree(nsisRoot,plan.nsis);await verifyInstallImage(image,rows);
 put(path.join(output,"nsis.log"),execFileSync(path.join(nsisRoot,"Bin","makensis.exe"),["/NOCONFIG","/V2",nsi],{cwd:output,windowsHide:true,maxBuffer:8*1024*1024}));
 }
 await verifyInstallImage(image,rows);await verifyInstallImage(imageRoot,plan.image);
 const installer=await digestFile(setup);need(installer.bytes<2*1024**3,"Installer exceeds GitHub release asset limit");
 const receipt={schema:"erafield-windows-builder-receipt/1",status:"unsigned-installer-compiled",identity,sourceTree:tree,planSha256:sha(bytes),installer:{path:c.artifactName,...installer},image:rows,admissionSha256:plan.admissionSha256,verifiedRuntimeFiles:runtime.verifiedFiles,installerIconSha256:icon.sha256,peIconGroup:stamped.group,helper:await digestFile(helper),setupUi:await digestFile(shell),freshGeographyProvisioningRequired:true,predecessor:plan.predecessor?.identity??null,additionalPredecessors:(plan.additionalPredecessors??[]).map(x=>x.identity),signatureAccepted:false,installedAcceptance:false,releasePublished:false};
 put(path.join(output,"windows-builder-receipt.json"),JSON.stringify(receipt,null,2)+"\n");
 return receipt;
}
// Deterministic image construction from separately reviewed inputs, not an
// installed predecessor or an edited archive. No launch or admission writes.
export async function assembleReviewedInstallImage({plan,electronRoot,approvedArchive,admissionRoot,output}){
 const {distribution,image,archive,admission}=deriveReviewedImageRows(plan);
 need(absolute(output)&&!fs.existsSync(output),"Fresh image directory required");
 dir(path.dirname(output));dir(electronRoot);dir(admissionRoot);
 need(absolute(approvedArchive)&&approvedArchive.endsWith(".asar")&&!fs.existsSync(approvedArchive+".unpacked"),"Exact packed ASAR required");
 const relation=(a,b)=>{const r=path.relative(a,b);return !r||!path.isAbsolute(r)&&r!==".."&&!r.startsWith(".."+path.sep);};
 for(const input of [electronRoot,admissionRoot,approvedArchive])need(!relation(input,output)&&!relation(output,input),"Image output overlaps input");
 need(!relation(electronRoot,admissionRoot)&&!relation(admissionRoot,electronRoot)&&!relation(electronRoot,approvedArchive)&&!relation(admissionRoot,approvedArchive),"Reviewed image inputs overlap");
 await verifyExactTree(electronRoot,distribution);await verifyExactTree(admissionRoot,admission);
 const actual=await digestFile(approvedArchive);need(actual.bytes===archive.bytes&&actual.sha256===archive.sha256,"Reviewed archive mismatch");
 fs.mkdirSync(output);
 const prefix="resources/erafield-connected-admission/";
 for(const r of image){
  const source=r.path==="resources/app.asar"?approvedArchive:r.path.startsWith(prefix)?path.join(admissionRoot,r.path.slice(prefix.length)):path.join(electronRoot,r.path==="erafield.exe"?"electron.exe":r.path);
  const target=path.join(output,r.path);fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(source,target,fs.constants.COPYFILE_EXCL);
 }
 await verifyInstallImage(output,image);
 await verifyExactTree(electronRoot,distribution);await verifyExactTree(admissionRoot,admission);
 const after=await digestFile(approvedArchive);need(after.bytes===archive.bytes&&after.sha256===archive.sha256,"Reviewed archive changed");
 return {image:output,rows:image};
}
export async function assembleAndBuildReviewedWindows({channel,reviewedCommit,planFile,signatureFile,keyFile,electronRoot,approvedArchive,admissionRoot,nsisRoot,output,transport}){
 need(process.platform==="win32","Windows release builder requires Windows");
 const expected=readReleaseExpectation({root:ROOT,channel,reviewedCommit}),tree=git("rev-parse","HEAD^{tree}").toString().trim();
 const plan=verifyWindowsBuildPlan({bytes:small(planFile),signature:small(signatureFile,64),publicKey:small(keyFile,16384),expectedKeySha256:process.env.ERAFIELD_RELEASE_KEY_SHA256,expected,expectedTree:tree});
 need(absolute(output)&&!fs.existsSync(output),"Fresh build output required");
 dir(path.dirname(output));
 const relation=(a,b)=>{const r=path.relative(a,b);return !r||!path.isAbsolute(r)&&r!==".."&&!r.startsWith(".."+path.sep);};
 for(const input of [ROOT,electronRoot,approvedArchive,admissionRoot,nsisRoot,planFile,signatureFile,keyFile])need(absolute(input)&&!relation(input,output)&&!relation(output,input),"Build output overlaps input");
 const lock=JSON.parse(sourceBytes("package-lock.json",reviewedCommit));
 const electronVersion=lock.packages?.["node_modules/electron"]?.version;
 need(typeof electronVersion==="string"&&/^\d+\.\d+\.\d+$/.test(electronVersion),"Missing locked Electron version");
 dir(electronRoot);need(small(path.join(electronRoot,"version"),256).toString("utf8").trim()===electronVersion,"Electron distribution version differs from lock");
 fs.mkdirSync(output);
 const inputImage=path.join(output,"input-image");
 await assembleReviewedInstallImage({plan,electronRoot,approvedArchive,admissionRoot,output:inputImage});
 return buildReviewedWindows({channel,reviewedCommit,planFile,signatureFile,keyFile,imageRoot:inputImage,nsisRoot,transport,output:path.join(output,"compiled")});
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const [channel,reviewedCommit,planFile,signatureFile,keyFile,electronRoot,approvedArchive,admissionRoot,nsisRoot,output,...extra]=process.argv.slice(2);
 if(extra.length||![planFile,signatureFile,keyFile,electronRoot,approvedArchive,admissionRoot,nsisRoot,output].every(absolute))throw Error("Supply channel, reviewed commit and eight absolute paths.");
 assembleAndBuildReviewedWindows({channel,reviewedCommit,planFile,signatureFile,keyFile,electronRoot,approvedArchive,admissionRoot,nsisRoot,output}).then(r=>console.log(JSON.stringify({status:r.status,installer:r.installer,identity:r.identity}))).catch(e=>{console.error(e.message);process.exitCode=1;});
}
