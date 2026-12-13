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
const ICON_SHA="8540b6ebd6a87bececa0e55d06eccf35e6c009abd1d66d71770859c4ba74a573";
const sizes=[16,32,48,256];
const iconHashes=["477642f4343882661496b69906c1ca59011e4fb5eef082d491f058afd5a26371","a7e321cabfc1a48fba3d3b80d7b50c91247b40fb66e218fa3afdd72c5eaea915","4a037c93e1b64e095f1e5e8db85525bffa9dfaa28781785feab7adaac3584b60",ICON_SHA];
const betaHashes=["acba49e8a90058196ce666c673d25407e21e9524d79ddb710ad94a741a29f73a","4984293feae8af7958a46f29739051969f50a386e7b4ba6abe6c5d2512dbda6c","06e7243dfb790de4772e3dcd4ef393fa7bc8e547b602ce139acabed2f4938867","35356ec04625f670b5f3645e6ce59b112caba42b6566bcce3babd6b53da17ed0"];
const hashesFor=channel=>{if(channel==="stable")return iconHashes;if(channel==="beta")return betaHashes;throw Error("Invalid icon channel.");};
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
// Choose the exact owner-reviewed installer icon without modifying package defaults.
export function readOwnedInstallerIcon(sourceRoot=root,channel="stable"){
 hashesFor(channel);
 const relative=channel==="beta"?"build-erafield/beta-installer.ico":"build-erafield/installer.ico";
 const bytes=readRegular(path.join(sourceRoot,relative),1024*1024);
 const expected=channel==="beta"?"d3e943a651670c6260aedd2233ab57a1254e7e1ad211fa8a778f6a0fdcfe2574":"ab80c6db3e93f14326f935093ef5ad278d57903f78da041b4bb612f7e5f16866";
 if(sha(bytes)!==expected||bytes.length<6||bytes.readUInt16LE(0)!==0||bytes.readUInt16LE(2)!==1||bytes.readUInt16LE(4)<1)throw Error("Unreviewed installer icon.");
 return {relative,bytes,sha256:expected};
}
export function readOwnedIcons(sourceRoot=root,channel="stable"){
 const hashes=hashesFor(channel);
 return sizes.map((size,i)=>{
  const relative=channel==="beta"?"public/branding/beta/erafield-beta-compact-"+size+".png":size===256?"build-erafield/icon.png":"public/icon-"+size+".png";
  const bytes=readRegular(path.join(sourceRoot,relative),1024*1024);pngSize(bytes,size);
  if(sha(bytes)!==hashes[i])throw Error("Approved Logo-V3 icon mismatch.");
  return {size,bytes,relative};
 });
}
export function embedOwnedIcons(binary,icons,channel="stable"){
 const hashes=hashesFor(channel);
 if(!Buffer.isBuffer(binary)||binary.subarray(0,2).toString()!=="MZ")throw Error("Invalid Electron PE.");
 if(!Array.isArray(icons)||icons.length!==sizes.length)throw Error("Incomplete icon set.");
 for(let i=0;i<sizes.length;i++){if(icons[i].size!==sizes[i])throw Error("Invalid icon order.");pngSize(icons[i].bytes,sizes[i]);if(sha(icons[i].bytes)!==hashes[i])throw Error("Approved Logo-V3 icon mismatch.");}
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
export function stampQaIcon({source,output,expectedSha256,sourceRoot=root,channel="stable"}){
 if(process.platform!=="win32")throw Error("Windows QA icon preparation only.");
 if(!path.isAbsolute(output)||path.normalize(output)!==output||path.extname(output)!==".exe"||
    path.relative(path.dirname(source),path.dirname(output))===""||path.relative(fs.realpathSync.native(path.dirname(output)),path.dirname(output))!=="")throw Error("Separate canonical output directory required.");
 if(!/^[a-f0-9]{64}$/.test(expectedSha256))throw Error("Explicit source digest required.");
 const input=readRegular(source);
 if(sha(input)!==expectedSha256)throw Error("Electron source digest mismatch.");
 const icons=readOwnedIcons(sourceRoot,channel);
 const result=embedOwnedIcons(input,icons,channel);
 fs.writeFileSync(output,result.output,{flag:"wx"});
 if(sha(readRegular(output))!==sha(result.output)||sha(readRegular(source))!==expectedSha256)throw Error("Executable checksum changed.");
 return {status:"unsigned-qa-icon-only",channel,sourceSha256:expectedSha256,outputSha256:sha(result.output),group:result.group,
  icons:icons.map(e=>({path:e.relative,size:e.size,sha256:sha(e.bytes)})),preservedNonIconResources:result.preservedNonIconResources,preservedNonResourceSections:result.preservedNonResourceSections,signatureAccepted:false,productionAccepted:false};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  if(process.argv.length!==5&&process.argv.length!==6)throw Error("Supply source exe, separate output exe and exact source SHA256.");
  console.log(JSON.stringify(stampQaIcon({source:process.argv[2],output:process.argv[3],expectedSha256:process.argv[4],channel:process.argv[5]??"stable"}),null,2));
 }catch(e){console.error(e.message);process.exitCode=1;}
}
