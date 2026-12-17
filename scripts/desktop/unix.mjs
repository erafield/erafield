import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {execFileSync as exec} from "node:child_process";
import assert from "node:assert/strict";
import {pipeline} from "node:stream/promises";
const pins={
 "darwin-arm64":"a8711350df6d9bafb8348f11fa7310a8d580edff476caafbf69d50dbf2d8043b",
 "linux-x64":"043327f5bf2c492f744a806544d1aabd0dbec8674f10d3043ef0c455291b3a33"
};
export async function packageUnix({target,version,temp,archive,digest,adm,map,renderPosix,file,predecessors}){
 assert(Object.hasOwn(pins,target));
 const mac=target==="darwin-arm64",join=path.join;
 const zip=join(temp,"electron.zip"),dir=join(temp,"electron"),image=join(temp,"image");
 const resources=join(image,mac?"Contents/Resources":"resources");
 exec("curl",["-fsSL","--proto","=https","--retry","3","-o",zip,
  "https://github.com/electron/electron/releases/download/v44.1.1/electron-v44.1.1-"+target+".zip"]);
 assert.equal(createHash("sha256").update(fs.readFileSync(zip)).digest("hex"),pins[target]);
 exec("unzip",["-q",zip,"-d",dir]);
 fs.renameSync(mac?join(dir,"Electron.app"):dir,image);
 fs.unlinkSync(join(resources,"default_app.asar"));
 fs.copyFileSync(archive,join(resources,"app.asar"),fs.constants.COPYFILE_EXCL);
 fs.cpSync(adm,join(resources,"erafield-connected-admission"),{recursive:true,errorOnExist:true,force:false});
 if(mac){
  for(const name of ["LICENSE","LICENSES.chromium.html"])fs.copyFileSync(join(dir,name),join(resources,name));
  const plist=join(image,"Contents/Info.plist");
  for(const [key,value] of Object.entries({CFBundleExecutable:"erafield",CFBundleIdentifier:"net.erafield.beta",
   CFBundleName:"erafield Beta",CFBundleDisplayName:"erafield Beta",CFBundleVersion:version,CFBundleShortVersionString:version})){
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
