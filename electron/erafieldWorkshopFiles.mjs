// Ordinary Workshop file preparation. The shared ZIP envelope reader is
// injected by the trusted host; no review, geographic or dependency admission.
// Keep the original file bytes for upload and use the existing bundle codecs.
import {createHash} from "node:crypto";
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
export function createWorkshopFileDecoder({inspectZip,parseJson,parseRegionJson}={}){
 fail([inspectZip,parseJson,parseRegionJson].every(f=>typeof f==="function"),"INVALID_WORKSHOP_FILE_CODEC");
 const parse=b=>parseJson(b,bundleLimit);
 return async function decode(input,mediaType){
  fail(input instanceof Uint8Array&&input.byteLength>0&&input.byteLength<=limit&&media(mediaType),"INVALID_SCENARIO_FILE");
  const bytes=Buffer.from(input);let bundle,notice=null;
  if(mediaType==="application/json"){fail(!looksLikeZip(bytes),"SCENARIO_FILE_TYPE_MISMATCH");bundle=parse(bytes);}
  else{
   fail(looksLikeZip(bytes),"SCENARIO_FILE_TYPE_MISMATCH");
   const safe=await inspectZip(bytes);
   fail(safe?.bytes===bytes.length&&safe.sha256===hash(bytes)&&Number.isSafeInteger(safe.decodedBytes)&&safe.decodedBytes>=0&&safe.decodedBytes<=decodedLimit&&Array.isArray(safe.entries)&&safe.entries.length<=1024,"INVALID_ZIP_ENVELOPE");
   const entries=new Map(safe.entries.map(e=>[e.name,e]));fail(entries.size===safe.entries.length&&entries.has("scenario.json"),"MISSING_SCENARIO_JSON");
   const zip=await unzipBundle(bytes);
   fail(zip.names().length===entries.size&&zip.names().every(n=>entries.has(n)),"ZIP_INVENTORY_MISMATCH");
   const read=async n=>{const e=entries.get(n);fail(e&&zip.has(n),"MISSING_SCENARIO_ASSET");const b=await zip.bytes(n);fail(b&&b.length===e.decodedBytes,"ZIP_ENTRY_SIZE_MISMATCH");return Buffer.from(b);};
   bundle=parse(await read("scenario.json"));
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
  return {bundle,notice};
 };
}

export async function encodeWorkshopFile(bundle,notice=null){
 fail(obj(bundle)&&schema(bundle.schema)&&(notice===null||Buffer.isBuffer(notice)&&notice.length<=65536),"INVALID_SCENARIO_FILE");
 const json=Buffer.from(JSON.stringify(bundle));fail(json.length>0&&json.length<=bundleLimit,"SCENARIO_BUNDLE_LIMIT");
 if(notice===null&&json.length<=limit)return {bytes:json,mediaType:"application/json",sha256:hash(json)};
 const {bundle:manifest,files}=splitBundleFiles(bundle),blob=await zipBundle({"scenario.json":JSON.stringify(manifest),...files,...(notice===null?{}:{"LICENSE.txt":notice})}),bytes=Buffer.from(await blob.arrayBuffer());
 fail(bytes.length>0&&bytes.length<=limit,"SCENARIO_FILE_LIMIT");return {bytes,mediaType:"application/zip",sha256:hash(bytes)};
}
