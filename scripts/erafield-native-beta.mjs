import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {execFileSync} from "node:child_process";
import {pipeline} from "node:stream/promises";
import {rebuild} from "./erafield-rebuild-beta.mjs";
import {context,attest,reviewed,prepareSeeds,fingerprint} from "./erafield-release-custody.mjs";
import {authority,formats,installerName,requireUpdate as check,sha,blockSize} from "../electron/erafieldDesktopIndex.mjs";
import {identity,releaseTag} from "../electron/erafieldReleaseVerification.mjs";
import {createHash} from "node:crypto";
import {DESKTOP_ASSET_PATHS} from "./erafield-desktop-assets.mjs";
import {readConnectedAdmission} from "../electron/erafieldConnectedDesktopEntry.mjs";
import {verifyTrustedRuntime} from "../electron/erafieldConnectedRuntimeVerification.mjs";
import {verifyPayloadArchive} from "./erafield-payload-archive.mjs";
import {assembleAndBuildReviewedWindows,verifyWorkshopEvidence} from "./erafield-build-windows-release.mjs";

export async function describeInstaller(file,from){
 const stat=fs.lstatSync(file);
 check(stat.isFile()&&stat.nlink===1&&stat.size>0&&stat.size<2**31);
 const hash=createHash("sha256"),blocks=[];
 const handle=await fs.promises.open(file,"r");
 try{
  for(let n=0;n<stat.size;n+=blockSize){
   const data=Buffer.alloc(Math.min(blockSize,stat.size-n));
   // Read one independently verifiable range at a time.
   let pos=0;
   while(pos<data.length){
    const {bytesRead}=await handle.read(data,pos,data.length-pos,n+pos);
    check(bytesRead>0);pos+=bytesRead;
   }
   hash.update(data);blocks.push(sha(data));
  }
 }finally{await handle.close();}
 return {name:path.basename(file),bytes:stat.size,sha256:hash.digest("hex"),blocks,from};
}
export function renderPosix({target,version,review,map}){
 const mac=target==="darwin-arm64";
 check(mac||target==="linux-x64");
 installerName(version,target);
 const digest=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
 const previous=Object.values(review.predecessors);
 check(previous.every(digest)&&digest(review.payload)&&digest(review.archive));
 const entries=JSON.parse(map).assets,required=new Set(DESKTOP_ASSET_PATHS),parts=[],verify=[],preflight=new Map();
 for(const {path:file,bytes,sha256} of entries){
  check(required.delete(file)&&digest(sha256)&&Number.isSafeInteger(bytes)&&bytes>0&&bytes<=8*1024**3);
  const files=Array.from({length:Math.ceil(bytes/1024**3)},(_,i)=>"erafield-geo-"+sha256+"-"+String(i).padStart(4,"0")+".part");
  const names=files.map(name=>'"$(part_path '+name+')"');
  const validate='[[ "$(hash_file "$geo/'+file+'")" == "'+sha256+'" ]] || fail "Invalid map data."';
  files.forEach((name,i)=>{
   const size=Math.min(1024**3,bytes-i*1024**3);
   check(!preflight.has(name)||preflight.get(name)===size,"Conflicting map part sizes");
   preflight.set(name,size);
  });
  parts.push('mkdir -p "$geo/'+path.posix.dirname(file)+'"','cat '+names.join(" ")+' > "$geo/'+file+'"',validate);
  verify.push(validate);
 }
 check(!required.size);
 const vars={MACHINE:mac?"Darwin-arm64":"Linux-x86_64",VERSION:version,ASAR:(mac?"Contents/Resources":"resources")+"/app.asar",
  PREVIOUS:previous.join("|")||"no-prior-installation",PAYLOAD:review.payload,ARCHIVE:review.archive,GEO:sha(map),TAG:releaseTag("beta",version),COUNT:preflight.size,
  MB:Math.ceil([...preflight.values()].reduce((a,b)=>a+b,0)/1e6),
  CLEANUP:[...preflight.keys()].map(name=>'rm -f "$downloads/'+name+'" "$downloads/'+name+'.partial" || true').join("\n    "),
  PREFLIGHT:[...preflight].map(([name,size])=>"check_part "+name+" "+size).join("\n  "),PARTS:parts.join("\n  "),VERIFY:verify.join("\n")};
 const text=fs.readFileSync(new URL("../build-erafield/install-beta.sh",import.meta.url),"utf8").replaceAll("\r","")
  .replace(/__([A-Z]+)__/g,(s,key)=>vars[key]??s).trimEnd()+"\n";
 return text.replace("__START__",String(text.split("\n").length));
}
export function verifyUpdater(archive){
 const asar=createRequire(import.meta.url)("@electron/asar");
 const member=n=>asar.extractFile(archive,n.split("/").join(path.sep),false);
 const pkg=JSON.parse(member("package.json"));
 check(pkg.erafieldUpdateClientId===process.env.ERAFIELD_UPDATE_CLIENT_ID&&pkg.main==="electron/erafieldConnectedMain.mjs"&&
  pkg.erafieldChannel==="beta"&&pkg.version===JSON.parse(member("dist/assets/erafield-build.json")).gameVersion,"Invalid updater client or entrypoint");
 check(JSON.parse(member("electron/erafield-connected-launch.json")).status==="approved");

 for(const name of ["DesktopUpdates","UpdateWorker","GithubUpdates","SetupMaps","UpdateCache","DesktopIndex","ReleaseVerification","ConnectedMain","ConnectedDesktopEntry"]){
  const n="electron/erafield"+name+".mjs";
  check(member(n).equals(fs.readFileSync(n)),"Stale updater assembly");
 }
 check(member("electron/erafieldDesktopRuntime.cjs").equals(fs.readFileSync("electron/erafieldDesktopRuntime.cjs")));
 check(member("scripts/map-assets.json").equals(fs.readFileSync("scripts/map-assets.json")));
 return name=>JSON.parse(member(name));
}
async function posix({input,temp,target,version,expected,file}){
 const review=reviewed(path.join(input,"plan.json"));
 check(review.schema==="erafield-posix-build/1"&&review.target===target);
 const id=identity(review.identity,expected,"desktop");
 const archive=path.join(input,"image.tar.gz");
 check((await describeInstaller(archive,[])).sha256===review.payload);
 const stage=fs.mkdtempSync(path.join(temp,"ef-native-"));
 execFileSync("tar",["-xzf",archive,"-C",stage]);
 const image=path.join(stage,"image"),mac=target==="darwin-arm64";
 const res=path.join(image,mac?"Contents/Resources":"resources"),app=path.join(res,"app.asar");
 check((await describeInstaller(app,[])).sha256===review.archive);
 if(mac)execFileSync("/usr/bin/codesign",["--verify","--deep","--strict",image]);
 const asar=createRequire(import.meta.url)("@electron/asar");
 verifyPayloadArchive(asar,app,review.archiveInventory);
 const read=verifyUpdater(app);
 check(JSON.stringify(identity(read("dist/assets/erafield-build.json"),expected,"desktop"))===JSON.stringify(id));
 const launch=read("electron/erafield-connected-launch.json");
 check(launch.status==="approved"&&launch.admissionSha256===review.admissionSha256);
 const root=path.join(res,"erafield-connected-admission");
 const ad=readConnectedAdmission({file:path.join(root,"admission.json"),expectedSha256:review.admissionSha256});
 check(ad.schema==="erafield-connected-desktop-admission/12");
 verifyWorkshopEvidence(root,ad);
 verifyTrustedRuntime({root:path.join(root,"trusted-runtime-stage"),receiptPath:path.join(root,"trusted-stage-receipt.json"),receiptSha256:ad.runtimeReceiptSha256,inventorySha256:ad.runtimeInventorySha256});
 const header=renderPosix({target,version,review,map:fs.readFileSync("scripts/map-assets.json")});
 fs.writeFileSync(file,header,{mode:0o700,flag:"wx"});
 await pipeline(fs.createReadStream(archive),fs.createWriteStream(file,{flags:"a"}));
 return {identity:id,from:Object.keys(review.predecessors)};
}
async function windows({input,temp,commit,file,version,archive}){
 const output=path.join(temp,"ef-windows");
 const keyFile=path.join(temp,"beta-public.pem");
 fs.writeFileSync(keyFile,authority,{flag:"wx"});
 process.env.ERAFIELD_RELEASE_KEY_SHA256=fingerprint;
 const build=await assembleAndBuildReviewedWindows({channel:"beta",reviewedCommit:commit,
  planFile:path.join(input,"plan.json"),signatureFile:path.join(input,"plan.json.sig"),keyFile,
  electronRoot:path.join(input,"electron"),approvedArchive:archive,admissionRoot:path.join(input,"admission"),
  nsisRoot:path.join(input,"nsis"),output});
 verifyUpdater(archive);
 const ad=readConnectedAdmission({file:path.join(input,"admission","admission.json"),expectedSha256:build.admissionSha256});
 check(ad.schema==="erafield-connected-desktop-admission/12","Updater requires ordinary desktop admission");
 const from=[build.predecessor,...build.additionalPredecessors].filter(Boolean).map(v=>v.gameVersion);
 check(from.length>0,"A reviewed Windows upgrade path is required");
 if(version==="0.1.4")check(["0.1.0-beta.2","0.1.3"].every(v=>from.includes(v)),"Both reviewed Windows predecessors required");
 fs.copyFileSync(path.join(output,"compiled",build.installer.path),file,fs.constants.COPYFILE_EXCL);
 attest("windows",file);
 execFileSync("pwsh",["-NoProfile","-NonInteractive","-File",path.resolve("build-erafield/verify-beta-signature.ps1"),
  path.join(output,"compiled",build.installer.path),file,build.installer.sha256],{stdio:"inherit"});
 return {identity:build.identity,from};
}
async function main(){
 const [mode,target]=process.argv.slice(2);
 const ctx=context();
 check(Object.hasOwn(formats,target)&&target===process.platform+"-"+process.arch);
 if(mode==="prepare")return prepareSeeds(path.join(ctx.root,"seeds"));
 check(mode==="build"&&/^[A-Za-z0-9._-]{8,64}$/.test(process.env.ERAFIELD_UPDATE_CLIENT_ID??""),"Configure the private updater client ID before packaging");
 const out=path.join(ctx.temp,"erafield-out");fs.mkdirSync(out);
 const file=path.join(out,installerName(ctx.version,target));
 const opts={...ctx,target,file,input:path.join(ctx.root,target)};
 const plan=reviewed(path.join(opts.input,"plan.json"));
 check(target==="win32-x64"?plan.schema==="erafield-windows-build/2"||plan.schema==="erafield-windows-build/1":plan.schema==="erafield-posix-build/1"&&plan.target===target);
 opts.archive=await rebuild(opts,plan);
 const {from,identity}=await (target==="win32-x64"?windows:posix)(opts);
 const installer=await describeInstaller(file,from);
 const receipt=path.join(out,"receipt.json");
 fs.writeFileSync(receipt,JSON.stringify({schema:"erafield-native/1",target,run:ctx.run,identity,installer}),{flag:"wx"});
 attest("receipt",receipt);
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await main();
