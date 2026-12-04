// Offline Windows PE icon preparation. This is not a signing or release step.
// Never rewrite an existing executable. Only the exact approved logo derivatives
// enter the group; every other resource and non-resource section is checked.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import {NtExecutable,NtExecutableResource} from "pe-library";
import {Data,Resource} from "resedit";

const root=fileURLToPath(new URL("../",import.meta.url));
const sha=b=>createHash("sha256").update(b).digest("hex");
const ICON_SHA="41540434846a6ebd8dd9c5c3d69456eca6c292a56cece688663a41bd559962f3";
const sizes=[16,32,48,256];
const iconHashes=["4122549ec1191e492d62276fcbef594f5115421ecea69efa06550c9a62f8ed3e","6b49096dc1b03b426aa1ff18c28e30d376ac69d1d603531c0ed39b28956a6be0","27eab734e480450409150fb18e4f0fbd3428b51073709f1e0e2fee01c36a9863",ICON_SHA];
const byKey=(a,b)=>a.key.localeCompare(b.key,"en");
const otherResources=entries=>entries.filter(e=>e.type!==3&&e.type!==14).map(e=>({key:JSON.stringify([e.type,e.id,e.lang,e.codepage]),hash:sha(Buffer.from(e.bin))})).sort(byKey);
const otherSections=exe=>exe.getAllSections().filter(e=>e.info.name!==".rsrc").map(e=>({key:e.info.name,hash:sha(Buffer.from(e.data??new ArrayBuffer(0)))})).sort(byKey);
function same(a,b,message){if(JSON.stringify(a)!==JSON.stringify(b))throw Error(message);}
function readRegular(file,max=512*1024*1024){
 if(!path.isAbsolute(file)||path.normalize(file)!==file)throw Error("Absolute normalized input required.");
 const s=fs.lstatSync(file);
 if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1||s.size<1||s.size>max||path.relative(fs.realpathSync.native(file),file)!=="")throw Error("Non-regular input.");
 return fs.readFileSync(file);
}
function pngSize(b,n){
 if(b.length<33||b.subarray(0,8).toString("hex")!=="89504e470d0a1a0a"||b.toString("ascii",12,16)!=="IHDR"||b.readUInt32BE(16)!==n||b.readUInt32BE(20)!==n)throw Error("Invalid icon PNG: "+n);
}
export function readOwnedIcons(sourceRoot=root){
 return sizes.map((size,i)=>{
  const relative=size===256?"build-erafield/icon.png":"public/icon-"+size+".png";
  const bytes=readRegular(path.join(sourceRoot,relative),1024*1024);pngSize(bytes,size);
  if(sha(bytes)!==iconHashes[i])throw Error("Approved Living Mosaic icon mismatch.");
  return {size,bytes,relative};
 });
}
export function embedOwnedIcons(binary,icons){
 if(!Buffer.isBuffer(binary)||binary.subarray(0,2).toString()!=="MZ")throw Error("Invalid Electron PE.");
 if(!Array.isArray(icons)||icons.length!==sizes.length)throw Error("Incomplete icon set.");
 for(let i=0;i<sizes.length;i++){if(icons[i].size!==sizes[i])throw Error("Invalid icon order.");pngSize(icons[i].bytes,sizes[i]);if(sha(icons[i].bytes)!==iconHashes[i])throw Error("Approved Living Mosaic icon mismatch.");}
 // Refuse signed input rather than silently stripping a certificate.
 const exe=NtExecutable.from(binary);
 const res=NtExecutableResource.from(exe);
 const groups=Resource.IconGroupEntry.fromEntries(res.entries);
 if(groups.length!==1||typeof groups[0].id!=="number"||typeof groups[0].lang!=="number")throw Error("Unexpected Electron icon group.");
 const {id,lang}=groups[0];
 const resources=otherResources(res.entries),sections=otherSections(exe);
 const extra=exe.getExtraData();
 Resource.IconGroupEntry.replaceIconsForResource(res.entries,id,lang,icons.map(({size,bytes})=>Data.RawIconItem.from(bytes,size,size,32)));
 res.outputResource(exe);
 const output=Buffer.from(exe.generate());
 const parsed=NtExecutable.from(output),out=NtExecutableResource.from(parsed);
 same(otherResources(out.entries),resources,"Non-icon resource changed.");
 same(otherSections(parsed),sections,"Non-resource section changed.");
 same(sha(Buffer.from(parsed.getExtraData()??new ArrayBuffer(0))),sha(Buffer.from(extra??new ArrayBuffer(0))),"Executable overlay changed.");
 const checked=Resource.IconGroupEntry.fromEntries(out.entries);
 if(checked.length!==1||checked[0].id!==id||checked[0].lang!==lang||checked[0].icons.length!==icons.length)throw Error("Output icon group mismatch.");
 const images=checked[0].getIconItemsFromEntries(out.entries);
 for(let i=0;i<icons.length;i++){
  const n=icons[i].size,row=checked[0].icons[i];
  if((row.width||256)!==n||(row.height||256)!==n||row.bitCount!==32||!images[i].isRaw()||sha(Buffer.from(images[i].bin))!==sha(icons[i].bytes))throw Error("Output icon data mismatch.");
 }
 return {output,group:{id,lang,sizes:[...sizes]},preservedNonIconResources:resources.length,preservedNonResourceSections:sections.length};
}
export function stampQaIcon({source,output,expectedSha256,sourceRoot=root}){
 if(process.platform!=="win32")throw Error("Windows QA icon preparation only.");
 if(!path.isAbsolute(output)||path.normalize(output)!==output||path.extname(output)!==".exe"||
    path.relative(path.dirname(source),path.dirname(output))===""||path.relative(fs.realpathSync.native(path.dirname(output)),path.dirname(output))!=="")throw Error("Separate canonical output directory required.");
 if(!/^[a-f0-9]{64}$/.test(expectedSha256))throw Error("Explicit source digest required.");
 const input=readRegular(source);
 if(sha(input)!==expectedSha256)throw Error("Electron source digest mismatch.");
 const icons=readOwnedIcons(sourceRoot);
 const result=embedOwnedIcons(input,icons);
 fs.writeFileSync(output,result.output,{flag:"wx"});
 if(sha(readRegular(output))!==sha(result.output)||sha(readRegular(source))!==expectedSha256)throw Error("Executable checksum changed.");
 return {status:"unsigned-qa-icon-only",sourceSha256:expectedSha256,outputSha256:sha(result.output),group:result.group,
  icons:icons.map(e=>({path:e.relative,size:e.size,sha256:sha(e.bytes)})),preservedNonIconResources:result.preservedNonIconResources,preservedNonResourceSections:result.preservedNonResourceSections,signatureAccepted:false,productionAccepted:false};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  if(process.argv.length!==5)throw Error("Supply source exe, separate output exe and exact source SHA256.");
  console.log(JSON.stringify(stampQaIcon({source:process.argv[2],output:process.argv[3],expectedSha256:process.argv[4]}),null,2));
 }catch(e){console.error(e.message);process.exitCode=1;}
}
