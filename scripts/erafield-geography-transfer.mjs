// Local release geography transport: split oversized assets into ordinary
// release-sized parts, then reconstruct directly into the verified cache.
// No network, publication, rights decision or production key access.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {Transform} from "node:stream";
import {pipeline} from "node:stream/promises";
import {fileURLToPath} from "node:url";
import {DESKTOP_ASSET_PATHS,verifyDesktopAssetsAsync,findVerifiedGeographyCache,materializeDesktopGeographyCache,desktopGeographyCacheRoot} from "./erafield-desktop-assets.mjs";
const MAX_PART_BYTES=1024**3, MAX_PARTS=128, INDEX="geography-parts.json";
const need=(v,m)=>{if(!v)throw Error(m);};
const hex=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const sha=b=>createHash("sha256").update(b).digest("hex");
const keys=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).sort().join(",")===k.slice().sort().join(",");
function directory(p){
 need(typeof p==="string"&&path.isAbsolute(p)&&path.normalize(p)===p,"Canonical absolute transfer directory required.");
 const s=fs.lstatSync(p);need(s.isDirectory()&&!s.isSymbolicLink()&&path.relative(fs.realpathSync.native(p),p)==="","Redirected transfer directory.");
}
function regular(f){
 const s=fs.lstatSync(f);need(s.isFile()&&!s.isSymbolicLink()&&path.relative(fs.realpathSync.native(f),f)==="","Redirected transfer input.");
 return s;
}
function disjoint(a,b){
 const within=(a,b)=>{const r=path.relative(a,b);return !r||!path.isAbsolute(r)&&r!==".."&&!r.startsWith(".."+path.sep);};
 need(!within(a,b)&&!within(b,a),"Geography transfer roots overlap.");
}
function plan(manifestBytes,partBytes){
 need(Buffer.isBuffer(manifestBytes)&&manifestBytes.length>0&&manifestBytes.length<=1024*1024,"Exact manifest bytes required.");
 need(Number.isSafeInteger(partBytes)&&partBytes>0&&partBytes<=MAX_PART_BYTES,"Invalid geography part size.");
 const manifest=JSON.parse(manifestBytes.toString("utf8")),expected=new Set(DESKTOP_ASSET_PATHS),byDigest=new Map();
 need(Array.isArray(manifest.assets)&&manifest.assets.length===expected.size,"Incomplete geography manifest.");
 for(const r of manifest.assets){
  need(expected.delete(r?.path)&&Number.isSafeInteger(r.bytes)&&r.bytes>0&&hex(r.sha256),"Invalid geography manifest row.");
  const old=byDigest.get(r.sha256);
  if(old){need(old.bytes===r.bytes,"Conflicting content identity.");old.paths.push(r.path);}
  else byDigest.set(r.sha256,{sha256:r.sha256,bytes:r.bytes,paths:[r.path],parts:[]});
 }
 let count=0;
 const objects=[...byDigest.values()].sort((a,b)=>a.sha256<b.sha256?-1:1);
 for(const object of objects){
  object.paths.sort();
  for(let offset=0,i=0;offset<object.bytes;offset+=partBytes,i++){
   need(++count<=MAX_PARTS,"Geography part count exceeds bound.");
   object.parts.push({name:"erafield-geo-"+object.sha256+"-"+String(i).padStart(4,"0")+".part",bytes:Math.min(partBytes,object.bytes-offset)});
  }
 }
 return {manifest,manifestSha256:sha(manifestBytes),partBytes,objects};
}
export function geographyPartNames(manifestBytes,partBytes=MAX_PART_BYTES){
 return plan(manifestBytes,partBytes).objects.flatMap(o=>o.parts.map(p=>p.name));
}
export async function packGeographyParts({sourceRoot,manifestBytes,outputRoot,partBytes=MAX_PART_BYTES}){
 const p=plan(manifestBytes,partBytes);directory(sourceRoot);directory(path.dirname(outputRoot));disjoint(sourceRoot,outputRoot);
 need(!fs.existsSync(outputRoot),"Fresh geography transfer output required.");
 await verifyDesktopAssetsAsync({root:sourceRoot,manifest:p.manifest});
 fs.mkdirSync(outputRoot);
 for(const o of p.objects){
  const source=path.join(sourceRoot,o.paths[0]);need(regular(source).size===o.bytes,"Geography source size changed.");
  let offset=0;const whole=createHash("sha256");
  for(const part of o.parts){
   const h=createHash("sha256");let count=0;
   const check=new Transform({transform(b,_e,cb){count+=b.length;whole.update(b);h.update(b);cb(null,b);}});
   await pipeline(fs.createReadStream(source,{start:offset,end:offset+part.bytes-1}),check,fs.createWriteStream(path.join(outputRoot,part.name),{flags:"wx"}));
   need(count===part.bytes,"Geography source changed while packing.");part.sha256=h.digest("hex");offset+=count;
  }
  need(offset===o.bytes&&whole.digest("hex")===o.sha256,"Whole geography digest mismatch.");
 }
 await verifyDesktopAssetsAsync({root:sourceRoot,manifest:p.manifest});
 const index={schema:"erafield-geography-parts/1",manifestSha256:p.manifestSha256,partBytes,objects:p.objects};
 fs.writeFileSync(path.join(outputRoot,INDEX),JSON.stringify(index,null,2)+"\n",{flag:"wx"});
 return index;
}
function readIndex(partsRoot,expected){
 directory(partsRoot);
 const f=path.join(partsRoot,INDEX),stat=regular(f);need(stat.size>0&&stat.size<=1024*1024,"Invalid geography part index size.");
 const i=JSON.parse(fs.readFileSync(f,"utf8"));
 need(keys(i,["schema","manifestSha256","partBytes","objects"])&&i.schema==="erafield-geography-parts/1"&&i.manifestSha256===expected.manifestSha256&&i.partBytes===expected.partBytes&&Array.isArray(i.objects)&&i.objects.length===expected.objects.length,"Geography part index differs from manifest.");
 const names=[INDEX];
 for(let n=0;n<i.objects.length;n++){
  const o=i.objects[n],e=expected.objects[n];
  need(keys(o,["sha256","bytes","paths","parts"])&&o.sha256===e.sha256&&o.bytes===e.bytes&&JSON.stringify(o.paths)===JSON.stringify(e.paths)&&Array.isArray(o.parts)&&o.parts.length===e.parts.length,"Geography object identity mismatch.");
  for(let j=0;j<o.parts.length;j++){
   const part=o.parts[j],ep=e.parts[j];
   need(keys(part,["name","bytes","sha256"])&&part.name===ep.name&&part.bytes===ep.bytes&&hex(part.sha256),"Invalid geography part pin.");
   need(regular(path.join(partsRoot,part.name)).size===part.bytes,"Geography part size mismatch.");names.push(part.name);
  }
 }
 need(JSON.stringify(fs.readdirSync(partsRoot).sort())===JSON.stringify(names.sort()),"Unexpected or missing geography parts.");
 return i;
}
async function writeAll(handle,buffer){
 for(let off=0;off<buffer.length;){
  const {bytesWritten}=await handle.write(buffer,off,buffer.length-off,null);need(bytesWritten>0,"Geography write made no progress.");off+=bytesWritten;
 }
}
export async function restoreGeographyParts({cacheRoot,partsRoot,manifestBytes,partBytes=MAX_PART_BYTES}){
 const existing=await findVerifiedGeographyCache({cacheRoot,manifestBytes});if(existing)return {...existing,reused:true};
 const expected=plan(manifestBytes,partBytes);disjoint(cacheRoot,partsRoot);const index=readIndex(partsRoot,expected);
 return materializeDesktopGeographyCache({cacheRoot,manifestBytes,materialize:async stage=>{
  for(const o of index.objects){
   const destination=path.join(stage,o.paths[0]);fs.mkdirSync(path.dirname(destination),{recursive:true});
   const fd=await fs.promises.open(destination,"wx");let total=0;const whole=createHash("sha256");
   try{
    for(const part of o.parts){
     const f=path.join(partsRoot,part.name);need(regular(f).size===part.bytes,"Geography part size changed.");
     const h=createHash("sha256");let count=0;
     for await(const b of fs.createReadStream(f)){
      count+=b.length;need(count<=part.bytes,"Geography part exceeds pin.");
      h.update(b);whole.update(b);await writeAll(fd,b);
     }
     need(count===part.bytes&&h.digest("hex")===part.sha256,"Geography part hash mismatch.");total+=count;
    }
    need(total===o.bytes&&whole.digest("hex")===o.sha256,"Geography object hash mismatch.");
   }finally{await fd.close();}
   for(const relative of o.paths.slice(1)){
    const dest=path.join(stage,relative);fs.mkdirSync(path.dirname(dest),{recursive:true});await fs.promises.copyFile(destination,dest,fs.constants.COPYFILE_EXCL);
   }
  }
 }});
}
async function main(){
 const [command,manifestPath,source,output,...extra]=process.argv.slice(2);
 need(!extra.length&&[manifestPath,source,output].every(p=>typeof p==="string"&&path.isAbsolute(p)),"Usage: pack|restore ABS_REVIEWED_MANIFEST ABS_SOURCE ABS_OUTPUT");
 const s=regular(manifestPath);need(s.size>0&&s.size<=1024*1024,"Manifest size invalid.");
 const manifestBytes=fs.readFileSync(manifestPath);
 if(command==="pack"){
  const i=await packGeographyParts({sourceRoot:source,manifestBytes,outputRoot:output});console.log(JSON.stringify({status:"local-geography-parts-only",manifestSha256:i.manifestSha256,objects:i.objects.length,parts:i.objects.flatMap(o=>o.parts).length}));return;
 }
 if(command==="restore"){
  const r=await restoreGeographyParts({cacheRoot:desktopGeographyCacheRoot(output),partsRoot:source,manifestBytes});console.log(JSON.stringify({status:"verified-local-geography-cache",manifestSha256:r.manifestSha256,reused:r.reused,assets:r.assets.length}));return;
 }
 throw Error("Use pack or restore.");
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(e=>{console.error(e.message);process.exitCode=1;});
