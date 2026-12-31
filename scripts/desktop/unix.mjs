import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {execFileSync as exec} from "node:child_process";
import assert from "node:assert/strict";
import {pipeline} from "node:stream/promises";
import {downloadElectron,verifyElectronZip} from "./electron.mjs";
export async function packageUnix({target,version,temp,archive,digest,adm,map,renderPosix,file,predecessors,channel="beta",electronZip,verifyResources}){
 assert(target==="darwin-arm64"||target==="linux-x64");
 assert(channel==="beta"||channel==="stable");
 const mac=target==="darwin-arm64",join=path.join;
 const zip=join(temp,"electron.zip"),dir=join(temp,"electron"),image=join(temp,"image");
 const resources=join(image,mac?"Contents/Resources":"resources");
 if(channel==="stable"){
  assert(typeof electronZip==="string"&&path.isAbsolute(electronZip),"Stable requires a local Electron ZIP");
  const stat=fs.lstatSync(electronZip);
  assert(stat.isFile()&&stat.nlink===1&&stat.size>0&&stat.size<2**31&&fs.realpathSync.native(electronZip)===electronZip,"Expected a canonical Electron ZIP");
  fs.copyFileSync(electronZip,zip,fs.constants.COPYFILE_EXCL);
  verifyElectronZip(target,zip);
 }else downloadElectron(target,zip);
 exec("unzip",["-q",zip,"-d",dir]);
 fs.renameSync(mac?join(dir,"Electron.app"):dir,image);
 fs.unlinkSync(join(resources,"default_app.asar"));
 const imageArchive=join(resources,"app.asar"),imageAdmission=join(resources,"erafield-connected-admission");
 fs.copyFileSync(archive,imageArchive,fs.constants.COPYFILE_EXCL);
 fs.cpSync(adm,imageAdmission,{recursive:true,errorOnExist:true,force:false});
 if(channel==="stable")await verifyResources(imageArchive,imageAdmission);
 if(mac){
  for(const name of ["LICENSE","LICENSES.chromium.html"])fs.copyFileSync(join(dir,name),join(resources,name));
  const plist=join(image,"Contents/Info.plist");
  const brand=channel==="stable"?"erafield":"erafield Beta";
  for(const [key,value] of Object.entries({CFBundleExecutable:"erafield",CFBundleIdentifier:channel==="stable"?"net.erafield":"net.erafield.beta",
   CFBundleName:brand,CFBundleDisplayName:brand,CFBundleVersion:version,CFBundleShortVersionString:version})){
   exec("/usr/bin/plutil",["-replace",key,"-string",value,plist]);
  }
  fs.renameSync(join(image,"Contents/MacOS/Electron"),join(image,"Contents/MacOS/erafield"));
  // Ad-hoc seal on Apple silicon. No Developer ID or notarization claim.
  exec("/usr/bin/codesign",["--force","--deep","--sign","-",image]);
  exec("/usr/bin/codesign",["--verify","--strict","--deep",image]);
 }else fs.renameSync(join(image,"electron"),join(image,"erafield"));
 const payload=join(temp,"image.tar.gz");
 exec("tar",["-czf",payload,"-C",temp,"image"],{env:{...process.env,COPYFILE_DISABLE:"1"}});
 const review={predecessors,archive:digest,payload:createHash("sha256").update(fs.readFileSync(payload)).digest("hex")};
 fs.writeFileSync(file,renderPosix({target,version,review,map}),{mode:0o700,flag:"wx"});
 await pipeline(fs.createReadStream(payload),fs.createWriteStream(file,{flags:"a"}));
}
