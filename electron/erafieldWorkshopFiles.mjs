// Ordinary Workshop file preparation. The shared ZIP envelope reader is
// injected by the trusted host; no review, geographic or dependency admission.
// Keep the original file bytes for upload and use the existing bundle codecs.
import {createHash} from "node:crypto";
import {crc32} from "node:zlib";
import {open,lstat,realpath} from "node:fs/promises";
import path from "node:path";
import {unzipBundle,looksLikeZip,zipBundle} from "../src/runtime/bundleZip.js";
import {restoreBundleFiles,splitBundleFiles} from "../src/runtime/bundleFiles.js";
const limit=50_000_000,decodedLimit=250_000_000,bundleLimit=96_000_000;
const fail=(ok,code)=>{if(!ok)throw Object.assign(Error(code),{code});};
const obj=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
const hash=v=>createHash("sha256").update(v).digest("hex");
const schema=v=>typeof v==="string"&&/^[a-z][a-z0-9-]*-scenario-bundle(?:\/2)?$/.test(v);
const media=v=>v==="application/json"||v==="application/zip";
export const workshopFileLimit=limit;
export function workshopMediaType(filename){
 const ext=path.extname(filename).toLowerCase();
 fail(ext===".zip"||ext===".json","UNSUPPORTED_SCENARIO_FILE");
 return ext===".zip"?"application/zip":"application/json";
}
// Called only with a path selected in a native file dialog, not renderer text.
export async function readWorkshopFile(file,isCurrent){
 fail(typeof file==="string"&&path.isAbsolute(file)&&path.normalize(file)===file&&typeof isCurrent==="function"&&isCurrent(),"WORKSHOP_SELECTION_CHANGED");
 const mediaType=workshopMediaType(file),st=await lstat(file);
 fail(st.isFile()&&!st.isSymbolicLink()&&st.size>0&&path.relative(file,await realpath(file))==="","INVALID_SCENARIO_FILE");
 fail(st.size<=limit,"SCENARIO_FILE_LIMIT");
 const h=await open(file,"r");
 try{
  const before=await h.stat();fail(before.dev===st.dev&&before.ino===st.ino&&before.size===st.size,"WORKSHOP_FILE_CHANGED");
  const bytes=Buffer.alloc(before.size);let pos=0;
  while(pos<bytes.length){const r=await h.read(bytes,pos,bytes.length-pos,pos);fail(r.bytesRead>0,"WORKSHOP_FILE_CHANGED");pos+=r.bytesRead;}
  const extra=Buffer.alloc(1),tail=await h.read(extra,0,1,pos),after=await h.stat();
  fail(tail.bytesRead===0&&after.size===before.size&&after.mtimeMs===before.mtimeMs&&after.ctimeMs===before.ctimeMs&&isCurrent(),"WORKSHOP_FILE_CHANGED");
  return {bytes,mediaType,sha256:hash(bytes)};
 }finally{await h.close();}
}
// Native-only thumbnail. The ordinary publication extractor owns which exact
// asset can supply a preview. Never pass full archive or authored image bytes
// through the renderer bridge. The input and decoded pixel budgets match the
// hosted ordinary cover pipeline; the flag validator remains unchanged.
const previewBytes=64_000,previewInputBytes=8_000_000,previewPixels=8_000_000;
const pngSignature=Buffer.from([137,80,78,71,13,10,26,10]);
const safeSize=(width,height)=>Number.isInteger(width)&&Number.isInteger(height)&&width>0&&height>0&&width*height<=previewPixels;
function pngPreviewInput(b){
 if(b.length<57||!b.subarray(0,8).equals(pngSignature))return null;
 let at=8,count=0,width=0,height=0,ended=false,hasData=false;const parts=[pngSignature];
 while(at+12<=b.length&&++count<=4096){
  const n=b.readUInt32BE(at),end=at+12+n;if(end>b.length)return null;
  const tag=b.toString('latin1',at+4,at+8),d=b.subarray(at+8,end-4);
  if(crc32(b.subarray(at+4,end-4))!==b.readUInt32BE(end-4))return null;
  if(count===1){if(tag!=='IHDR'||n!==13)return null;width=d.readUInt32BE(0);height=d.readUInt32BE(4);if(!safeSize(width,height))return null;}
  else if(tag==='IHDR')return null;
  if(['acTL','fcTL','fdAT'].includes(tag))return null;
  if(tag==='IDAT')hasData=true;
  if(['IHDR','PLTE','tRNS','IDAT','IEND'].includes(tag))parts.push(b.subarray(at,end));
  else if((b[at+4]&32)===0)return null;
  // Drop ancillary metadata (including compressed text and ICC profiles)
  // before invoking the native decoder; never alter the source package.
  at=end;if(tag==='IEND'){ended=n===0&&at===b.length;break;}
 }
 return ended&&hasData?{bytes:Buffer.concat(parts),width,height}:null;
}
function jpegPreviewInput(b){
 if(b.length<4||b[0]!==255||b[1]!==216)return null;
 let i=2,width=0,height=0,count=0;
 while(i<b.length&&++count<=4096){
  if(b[i++]!==255)return null;while(i<b.length&&b[i]===255)i++;const m=b[i++];
  if(m===0xda)return safeSize(width,height)?{bytes:b,width,height}:null;
  if(m===0||m===0xd8||m===0xd9||m===1||m>=0xd0&&m<=0xd7||i+2>b.length)return null;
  const n=b.readUInt16BE(i);if(n<2||i+n>b.length)return null;
  if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(m)){
   if(width||n<8)return null;height=b.readUInt16BE(i+3);width=b.readUInt16BE(i+5);if(!safeSize(width,height))return null;
  }
  i+=n;
 }
 return null;
}
export function createWorkshopCoverPreview({nativeImage,extractCover}={}){
 if(typeof nativeImage?.createFromBuffer!=='function'||typeof extractCover!=='function')throw Error('INVALID_WORKSHOP_PREVIEW_CODEC');
 return (manifest,restored)=>{
  try{
   const extracted=extractCover(restored),descriptor=manifest?.assets?.cover;
   // For lifted covers, require the original canonical file descriptor too.
   const b=descriptor?.mode==='file'?extractCover(manifest,new Map([[descriptor.file,extracted]])):extracted;
   if(!Buffer.isBuffer(b)||!b.length||b.length>previewInputBytes)return null;
   const source=pngPreviewInput(b)??jpegPreviewInput(b);if(!source)return null;
   const image=nativeImage.createFromBuffer(source.bytes);if(image.isEmpty())return null;
   const {width,height}=image.getSize();if(!safeSize(width,height)||width*height!==source.width*source.height)return null;
   for(const [maxW,maxH,quality] of [[640,480,82],[480,360,72],[320,240,65],[240,180,60]]){
    const scale=Math.min(1,maxW/width,maxH/height),w=Math.max(1,Math.floor(width*scale)),h=Math.max(1,Math.floor(height*scale));
    const resized=scale===1?image:image.resize({width:w,height:h,quality:'best'}),bytes=resized.toJPEG(quality);
    if(bytes.length>0&&bytes.length<=previewBytes&&bytes[0]===255&&bytes[1]===216){const size=resized.getSize();return {mediaType:'image/jpeg',base64:bytes.toString('base64'),width:size.width,height:size.height};}
   }
  }catch{/* An unsupported or invalid cover never invalidates the package. */}
  return null;
 };
}
export function createWorkshopFileDecoder({inspectZip,parseJson,parseRegionJson,createPreview=null}={}){
 fail([inspectZip,parseJson,parseRegionJson].every(f=>typeof f==="function"),"INVALID_WORKSHOP_FILE_CODEC");
 const parse=b=>parseJson(b,bundleLimit);
 return async function decode(input,mediaType){
  fail(input instanceof Uint8Array&&input.byteLength>0&&input.byteLength<=limit&&media(mediaType),"INVALID_SCENARIO_FILE");
  const bytes=Buffer.from(input);let bundle,notice=null,manifest=null;
  if(mediaType==="application/json"){fail(!looksLikeZip(bytes),"SCENARIO_FILE_TYPE_MISMATCH");bundle=parse(bytes);}
  else{
   fail(looksLikeZip(bytes),"SCENARIO_FILE_TYPE_MISMATCH");
   const safe=await inspectZip(bytes);
   fail(safe?.bytes===bytes.length&&safe.sha256===hash(bytes)&&Number.isSafeInteger(safe.decodedBytes)&&safe.decodedBytes>=0&&safe.decodedBytes<=decodedLimit&&Array.isArray(safe.entries)&&safe.entries.length<=1024,"INVALID_ZIP_ENVELOPE");
   const entries=new Map(safe.entries.map(e=>[e.name,e]));fail(entries.size===safe.entries.length&&entries.has("scenario.json"),"MISSING_SCENARIO_JSON");
   const zip=await unzipBundle(bytes);
   fail(zip.names().length===entries.size&&zip.names().every(n=>entries.has(n)),"ZIP_INVENTORY_MISMATCH");
   const read=async n=>{const e=entries.get(n);fail(e&&zip.has(n),"MISSING_SCENARIO_ASSET");const b=await zip.bytes(n);fail(b&&b.length===e.decodedBytes,"ZIP_ENTRY_SIZE_MISMATCH");return Buffer.from(b);};
   bundle=parse(await read("scenario.json"));manifest=bundle;
   if(entries.has("LICENSE.txt"))notice=await read("LICENSE.txt");
   fail(notice===null||notice.length<=65536,"LICENSE_SIZE_LIMIT");
   // Existing importer supports lifted assets. Check referenced file presence
   // and parse JSON using the ordinary bounded parser before restoration.
   // Use the existing dedicated regional geometry budget only for the exact
   // native lifted region slot/path. Shared or other references remain ordinary JSON.
   const formats=new Map(),regionFiles=new Set(),ordinaryFiles=new Set();
   for(const [slot,d] of Object.entries(bundle?.assets??{}))if(d?.mode==="file"){
    fail(typeof d.file==="string"&&entries.has(d.file)&&!["scenario.json","LICENSE.txt"].includes(d.file)&&["base64","text","json"].includes(d.format),"INVALID_SCENARIO_ASSET_REFERENCE");
    fail(!formats.has(d.file)||formats.get(d.file)===d.format,"INVALID_SCENARIO_ASSET_REFERENCE");formats.set(d.file,d.format);
    if(slot==="regionsGeojson"&&d.format==="json"&&["assets/regions.geojson","assets/regionsGeojson/regions.geojson"].includes(d.file))regionFiles.add(d.file);
    else ordinaryFiles.add(d.file);
   }
   bundle=await restoreBundleFiles(bundle,{has:n=>entries.has(n),bytes:read,text:async n=>{const b=await read(n);if(formats.get(n)==="json"){if(regionFiles.has(n)&&!ordinaryFiles.has(n))parseRegionJson(b);else parse(b);}return new TextDecoder("utf-8",{fatal:true}).decode(b);}});
  }
  fail(obj(bundle)&&schema(bundle.schema)&&obj(bundle.scenario)&&obj(bundle.data)&&(bundle.assets===undefined||obj(bundle.assets)),"UNSUPPORTED_SCENARIO_BUNDLE");
  fail(!Object.values(bundle.assets??{}).some(d=>d?.mode==="file"),"MISSING_SCENARIO_ASSET");
  fail(Buffer.byteLength(JSON.stringify(bundle))<=bundleLimit,"SCENARIO_BUNDLE_LIMIT");
  return {bundle,notice,...(createPreview?{preview:createPreview(manifest??bundle,bundle)}:{})};
 };
}

export async function encodeWorkshopFile(bundle,notice=null){
 fail(obj(bundle)&&schema(bundle.schema)&&(notice===null||Buffer.isBuffer(notice)&&notice.length<=65536),"INVALID_SCENARIO_FILE");
 const json=Buffer.from(JSON.stringify(bundle));fail(json.length>0&&json.length<=bundleLimit,"SCENARIO_BUNDLE_LIMIT");
 if(notice===null&&json.length<=limit)return {bytes:json,mediaType:"application/json",sha256:hash(json)};
 const {bundle:manifest,files}=splitBundleFiles(bundle),blob=await zipBundle({"scenario.json":JSON.stringify(manifest),...files,...(notice===null?{}:{"LICENSE.txt":notice})}),bytes=Buffer.from(await blob.arrayBuffer());
 fail(bytes.length>0&&bytes.length<=limit,"SCENARIO_FILE_LIMIT");return {bytes,mediaType:"application/zip",sha256:hash(bytes)};
}
