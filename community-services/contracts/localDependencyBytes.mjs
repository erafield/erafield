// Read-only local QA byte verifier. The path map is trusted operator
// configuration, never derived from an archive, URL or client-supplied path.
import {open,lstat,realpath} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {strictJson,strictLocalRegionJson,LOCAL_REGION_JSON_LIMITS} from '../validation/scenarioManifest.mjs';
import {projectRegionCatalogIdentity} from '../validation/nativeMapIdentity.mjs';
import {validPmtilesHeader} from '../validation/pmtilesHeader.mjs';
import {createPmtilesDependencyInspector,PMTILES_DIRECTORY_LIMITS} from '../validation/pmtilesDirectories.mjs';
const digest=v=>typeof v==='string'&&v.length===64&&/^[a-f0-9]+$/.test(v);
const kinds=['pmtiles','palette-json','regions-geojson','tiled-map'];
const valid=a=>a&&digest(a.sha256)&&Number.isSafeInteger(a.bytes)&&a.bytes>=1&&a.bytes<=10_000_000_000&&kinds.includes(a.kind);
const result=(a,status,formatCheck='not-checked')=>Object.freeze({sha256:a.sha256,bytes:a.bytes,kind:a.kind,status,formatCheck});
// Header validation is shared with the package media inspector.
export function createLocalDependencyVerifier(paths,options){
 return createVerifier(paths,options,null);
}
// Separate opt-in: never change the byte-only SQL binding receipt schema.
export function createLocalDependencyContentVerifier(paths,options){
 return createContentVerifier(paths,options,false);
}
const verifiedCatalogs=new WeakMap();
export const getLocalRegionCatalogProjection=receipt=>verifiedCatalogs.get(receipt)??null;
export function createLocalDependencyRegionVerifier(paths,options){
 return createContentVerifier(paths,options,true);
}
function createContentVerifier(paths,{maxTotalBytes=500_000_000,maxMapCaptureBytes=PMTILES_DIRECTORY_LIMITS.aggregateArchiveBytes}={},includeRegionCatalog){
 if(!Number.isSafeInteger(maxMapCaptureBytes)||maxMapCaptureBytes<1||maxMapCaptureBytes>PMTILES_DIRECTORY_LIMITS.aggregateArchiveBytes||!Number.isSafeInteger(maxTotalBytes)||maxTotalBytes>500_000_000)throw Error('INVALID_LOCAL_DEPENDENCY_CONFIG');
 return createVerifier(paths,{maxTotalBytes}, {inspect:createPmtilesDependencyInspector(),maxMapCaptureBytes,includeRegionCatalog});
}
function createVerifier(paths,{maxTotalBytes=500_000_000}={},content){
 if(!(paths instanceof Map)||!Number.isSafeInteger(maxTotalBytes)||maxTotalBytes<1||maxTotalBytes>10_000_000_000)throw Error('INVALID_LOCAL_DEPENDENCY_CONFIG');
 const files=new Map(paths);
 for(const [d,p] of files)if(!digest(d)||typeof p!=='string'||!path.isAbsolute(p))throw Error('INVALID_LOCAL_DEPENDENCY_CONFIG');
 let charged=0,captured=0;const receipts=new Map();
 return async (asset,slot=null)=>{
  if(!valid(asset))throw Error('INVALID_LOCAL_DEPENDENCY_IDENTITY');
  const a=Object.freeze({sha256:asset.sha256,bytes:asset.bytes,kind:asset.kind});
  if(content&&(a.kind==='pmtiles'?!['cities','countries','regions'].includes(slot):slot!==null))throw Error('INVALID_LOCAL_MAP_ROLE');
  const key=JSON.stringify(content?[a,slot]:a);
  if(receipts.has(key))return receipts.get(key);
  // One verifier per bounded plan. Cache promise to deduplicate concurrent reads.
  const pending=(async()=>{
   const p=files.get(a.sha256);if(!p)return result(a,'not-configured');
   if(a.bytes>maxTotalBytes-charged)return result(a,'verification-budget-exceeded');
   charged+=a.bytes;
   let file;
   try{
    const entry=await lstat(p,{bigint:true});if(!entry.isFile()||entry.isSymbolicLink())return result(a,'not-regular-file');
    // Lexical exclusions in the production profile are not sufficient for
    // an ancestor symlink/junction or a replaced path. Read only the exact
    // configured canonical file, and recheck its identity before returning.
    if(path.normalize(p)!==p||path.relative(p,await realpath(p))!=='')return result(a,'noncanonical-path');
    const same=(x,y)=>x.isFile()&&y.isFile()&&x.dev===y.dev&&x.ino===y.ino&&x.size===y.size&&x.mtimeNs===y.mtimeNs&&x.ctimeNs===y.ctimeNs;
    file=await open(p,'r');const before=await file.stat({bigint:true});
    if(!same(entry,before))return result(a,'changed-during-read');
    if(before.size!==BigInt(a.bytes))return result(a,'size-mismatch');
    const hash=createHash('sha256'),buf=Buffer.alloc(262144),header=Buffer.alloc(127);
    const palette=a.kind==='palette-json'&&a.bytes<=1_000_000?Buffer.alloc(a.bytes):null;
    const isMap=a.kind==='pmtiles'||a.kind==='tiled-map';
    const captureStatus=!content||!isMap?null:a.bytes>PMTILES_DIRECTORY_LIMITS.archiveBytes?'unsupported-size':a.bytes>content.maxMapCaptureBytes-captured?'capture-budget-exceeded':'capture';
    const mapBytes=captureStatus==='capture'?Buffer.alloc(a.bytes):null;
    if(mapBytes)captured+=a.bytes;
    const captureRegion=content?.includeRegionCatalog&&a.kind==='regions-geojson';
    const regionBytes=captureRegion&&a.bytes<=LOCAL_REGION_JSON_LIMITS.bytes?Buffer.alloc(a.bytes):null;
    let offset=0;
    while(offset<a.bytes){
     const {bytesRead}=await file.read(buf,0,Math.min(buf.length,a.bytes-offset),offset);
     if(bytesRead===0)return result(a,'size-mismatch');
     const part=buf.subarray(0,bytesRead);hash.update(part);
     if(offset<header.length)part.copy(header,offset,0,Math.min(bytesRead,header.length-offset));
     if(palette)part.copy(palette,offset);
     if(mapBytes)part.copy(mapBytes,offset);
     if(regionBytes)part.copy(regionBytes,offset);
     offset+=bytesRead;
    }
    const after=await file.stat({bigint:true}),atPath=await lstat(p,{bigint:true});
    if(!same(before,after)||!same(after,atPath)||atPath.isSymbolicLink()||path.relative(p,await realpath(p))!=='')return result(a,'changed-during-read');
    if(hash.digest('hex')!==a.sha256)return result(a,'hash-mismatch');
    if(isMap){
     if(a.bytes<127||!validPmtilesHeader(header,before.size))return result(a,'format-rejected');
     const byteReceipt=result(a,'byte-match','pmtiles-v3-header-only');
     if(!content)return byteReceipt;
     const finish=(status,checked,extra={})=>Object.freeze({...byteReceipt,mapContent:Object.freeze({schema:'erafield-local-map-content-evidence/1',slot,status,checked,...extra})});
     if(!mapBytes)return finish(captureStatus,false);
     try{
      const evidence=content.inspect(mapBytes,slot);
      if(evidence.archiveSha256!==a.sha256||evidence.archiveBytes!==a.bytes)throw Error('LOCAL_MAP_IDENTITY_MISMATCH');
      const f=evidence.payloadCompression?.formatEvidence;
      const checked=evidence.directoryStructureVerified===true&&evidence.declaredSectionsCoverArchive===true&&f?.allStoredRangesChecked===true&&(slot===null||f.nativeMap?.slotProfileChecked===true);
      return finish(checked?'supported-content-checked':'partial',checked,{evidence});
     }catch(e){
      return finish('rejected',false,{errorCode:typeof e?.code==='string'&&/^[A-Z0-9_]{1,96}$/.test(e.code)?e.code:'LOCAL_MAP_INSPECTION_FAILED'});
     }
    }
    if(a.kind==='palette-json'){
     if(!palette)return result(a,'format-rejected');
     let v;try{v=strictJson(palette,1_000_000,'PALETTE_LIMIT');}catch{return result(a,'format-rejected');}
     if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length===0||!Object.values(v).every(c=>Array.isArray(c)&&c.length===3&&c.every(n=>Number.isInteger(n)&&n>=0&&n<=255)))return result(a,'format-rejected');
     return result(a,'byte-match','rgb-json-shape');
    }
    const byteReceipt=result(a,'byte-match','geojson-bytes-only');
    if(!captureRegion)return byteReceipt;
    const finish=(status,extra={})=>Object.freeze({...byteReceipt,regionCatalogContent:Object.freeze({schema:'erafield-local-region-catalog/1',status,...extra})});
    if(!regionBytes)return finish('unsupported-size');
    try{
     const project=projectRegionCatalogIdentity(strictLocalRegionJson(regionBytes));
     const receipt=finish('identity-projected',{geometryFeatures:project.geometryFeatures});
     verifiedCatalogs.set(receipt,project);return receipt;
    }catch(e){return finish('rejected',{errorCode:typeof e?.code==='string'&&/^[A-Z0-9_]{1,96}$/.test(e.code)?e.code:'LOCAL_REGION_CATALOG_FAILED'});}
   }catch(e){return result(a,e.code==='ENOENT'?'missing':'read-failed');}
   finally{if(file)await file.close();}
  })();
  receipts.set(key,pending);return pending;
 };
}
