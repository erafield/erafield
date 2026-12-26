// Opt-in narrow media inspection of the same CRC-verified archive snapshot.
import {createHash} from 'node:crypto';
import {inspectFlagPng,FLAG_PNG_LIMITS} from './flagPng.mjs';
import {validPmtilesHeader} from './pmtilesHeader.mjs';
import {createPmtilesDirectoryInspector,createPmtilesTileCompressionInspector,createPmtilesTileContentInspector,createPmtilesNativeMapInspector} from './pmtilesDirectories.mjs';
import {strictJson,strictLiftedRegionJson} from './scenarioManifest.mjs';
import {inspectNativeMediaDeclarations} from './scenarioNativeMedia.mjs';
export const MEDIA_LIMITS=Object.freeze({captureBytes:96_000_000,tileBytes:50_000_000,coverBytes:8_000_000,imageBytes:32_000_000,imagePixels:64_000_000,references:1024});
const hash=b=>createHash('sha256').update(b).digest('hex');
const png=Buffer.from([137,80,78,71,13,10,26,10]);
const fail=code=>{throw Object.assign(Error(code),{code});};
const check=(v,code)=>{if(!v)fail(code);};
const keyOK=v=>typeof v==='string'&&v.length>=1&&v.length<=256&&v.trim()===v&&!/[\x00-\x1f\x7f-\x9f]/.test(v);
function decode(s,max){
 check(typeof s==='string'&&s.length>0&&s.length%4===0&&s.length<=4*Math.ceil(max/3),'MEDIA_BASE64_LIMIT');
 // Re-encode to reject whitespace, ignored punctuation and noncanonical pad bits.
 const b=Buffer.from(s,'base64');check(b.length>0&&b.length<=max&&b.toString('base64')===s,'INVALID_MEDIA_BASE64');return b;
}
export function inspectScenarioBinaryContent(bundle,payloads,{includeNativeDeclarations=false,includePmtilesDirectories=false,includePmtilesTileCompression=false,includePmtilesTileContent=false,includeNativeMaps=false}={}){
 const receipts=[],seen=new Map();let totalBytes=0,pixels=0,occurrences=0;
 const directoryInspector=includeNativeMaps?createPmtilesNativeMapInspector():includePmtilesTileContent?createPmtilesTileContentInspector():includePmtilesTileCompression?createPmtilesTileCompressionInspector():includePmtilesDirectories?createPmtilesDirectoryInspector():null;
 const tick=()=>check(++occurrences<=MEDIA_LIMITS.references,'MEDIA_REFERENCE_LIMIT');
 const get=slot=>{const d=bundle.assets[slot];return d.mode==='default'?null:d.mode==='embedded'?d.data:(slot==='regionsGeojson'?strictLiftedRegionJson:strictJson)(payloads.get(d.file));};
 const binary=(slot,max)=>{
  const d=bundle.assets[slot];if(d.mode==='default')return null;
  const b=d.mode==='embedded'?decode(d.data,max):payloads.get(d.file);
  check(Buffer.isBuffer(b)&&b.length>0&&b.length<=max,'MEDIA_BINARY_LIMIT');return b;
 };
 const image=(slot,key,b,mime)=>{
  tick();const digest=hash(b),identity={slot,key,sha256:digest,bytes:b.length};
  // Every occurrence charged for references; decode distinct image once.
  const cacheKey=mime+'\0'+digest;
  if(seen.has(cacheKey)){receipts.push(Object.freeze({...identity,...seen.get(cacheKey)}));return;}
  totalBytes+=b.length;check(totalBytes<=MEDIA_LIMITS.imageBytes,'MEDIA_IMAGE_BYTE_BUDGET');
  const isPng=b.length>=8&&b.subarray(0,8).equals(png);
  if(mime==='image/png'&&!isPng)fail('MEDIA_TYPE_MISMATCH');
  if(isPng&&mime!==null&&mime!=='application/octet-stream'&&mime!=='image/png')fail('MEDIA_TYPE_MISMATCH');
  let r;
  if(!isPng)r={status:'unsupported-image-format',mediaType:mime};
  else if(b.length>FLAG_PNG_LIMITS.bytes)r={status:'unsupported-png-size',mediaType:'image/png'};
  else{
   if(b.length>=24){const w=b.readUInt32BE(16),h=b.readUInt32BE(20);
    // Oversized dimensions are unsupported by our static PNG subset, not
    // permission to decode. Charge supported dimensions before decompression.
    if(w>0&&h>0&&w<=FLAG_PNG_LIMITS.width&&h<=FLAG_PNG_LIMITS.height&&w*h<=FLAG_PNG_LIMITS.pixels){pixels+=w*h;check(pixels<=MEDIA_LIMITS.imagePixels,'MEDIA_PIXEL_BUDGET');}
   }
   try{const x=inspectFlagPng(b);r={status:'static-png-verified',mediaType:x.mediaType,widthPx:x.widthPx,heightPx:x.heightPx};}
   catch(e){
    const oversized=e.code==='FLAG_PNG_DIMENSIONS'&&b.length>=24&&b.readUInt32BE(16)>0&&b.readUInt32BE(20)>0;
    if(oversized||['FLAG_PNG_UNSUPPORTED_CHUNK','FLAG_PNG_UNSUPPORTED_PROFILE'].includes(e.code))r={status:'unsupported-png-profile',mediaType:'image/png'};else throw e;
   }
  }
  seen.set(cacheKey,r);receipts.push(Object.freeze({...identity,...r}));
 };
 const dataImage=(slot,key,value)=>{
  check(keyOK(key)&&typeof value==='string'&&value.length>0,'INVALID_MEDIA_REFERENCE');
  if(!value.startsWith('data:')){
   // No URLs or path strings returned, fetched, resolved or trusted.
   tick();receipts.push(Object.freeze({slot,key,status:'unresolved-nonembedded-reference'}));return;
  }
  const m=/^data:(image\/[a-z0-9.+-]{1,32});base64,/.exec(value);
  check(m,'INVALID_MEDIA_DATA_URL');
  const b=decode(value.slice(m[0].length),MEDIA_LIMITS.coverBytes);
  image(slot,key,b,m[1]);
 };
 for(const slot of ['cities','countries','regions']){
  const b=binary(slot,MEDIA_LIMITS.tileBytes);if(!b)continue;tick();
  check(b.length>=127&&validPmtilesHeader(b.subarray(0,127),BigInt(b.length)),'INVALID_PMTILES_HEADER');
  const directories=directoryInspector?includeNativeMaps?directoryInspector(b,slot,slot==='regions'?get('regionsGeojson'):null):directoryInspector(b):null;
  receipts.push(Object.freeze({slot,key:null,status:includeNativeMaps&&directories?.directoryStructureVerified&&directories.declaredSectionsCoverArchive&&directories.payloadCompression?.allStoredPayloadsDecoded?(directories.payloadCompression.formatEvidence?.nativeMap?.slotProfileChecked?'pmtiles-v3-native-slot-profile-checked':'pmtiles-v3-native-slot-profile-partial'):!directories?'pmtiles-v3-header-only':directories.directoryStructureVerified?(directories.declaredSectionsCoverArchive?((includePmtilesTileCompression||includePmtilesTileContent)?(directories.payloadCompression?.allStoredPayloadsDecoded?(includePmtilesTileContent?(directories.payloadCompression.formatEvidence?.allStoredRangesChecked?'pmtiles-v3-supported-content-checked':'pmtiles-v3-content-partial'):'pmtiles-v3-stored-ranges-decoded'):'pmtiles-v3-tile-compression-unsupported'):'pmtiles-v3-directories-verified'):'pmtiles-v3-directories-partial'):'pmtiles-v3-directories-unsupported',sha256:hash(b),bytes:b.length,...(directories?{directories}:{})}));
 }
 const cover=binary('cover',MEDIA_LIMITS.coverBytes);
 if(cover)image('cover',null,cover,bundle.assets.cover.contentType??null);
 for(const slot of ['flags','institutionLogos']){
  const v=get(slot);if(v===null)continue;
  for(const [key,value] of Object.entries(v))dataImage(slot,key,value);
 }
 const background=get('backgroundData');
 if(bundle.data.world.background?.kind==='image')dataImage('backgroundData','background',background.dataUrl);
 const maps=get('ownBasemapsData')??{};
 for(const m of bundle.data.world.ownBasemaps??[])if(m.kind==='image')dataImage('ownBasemapsData',m.id,maps[m.id].dataUrl);
 const nativeDeclarations=includeNativeDeclarations?inspectNativeMediaDeclarations(bundle.data.world,{keyOK,dataImage,addReference:r=>{tick();receipts.push(Object.freeze(r));},assetReceipts:receipts,flagKeys:receipts.filter(r=>r.slot==='flags').map(r=>r.key)}):undefined;
 const tileReceipts=receipts.filter(r=>['cities','countries','regions'].includes(r.slot));
 return Object.freeze({schema:includeNativeMaps?'erafield-scenario-media-inspection/5':includePmtilesTileContent?'erafield-scenario-media-inspection/4':includePmtilesTileCompression?'erafield-scenario-media-inspection/3':includePmtilesDirectories?'erafield-scenario-media-inspection/2':'erafield-scenario-media-inspection/1',...(includePmtilesTileCompression||includePmtilesTileContent||includeNativeMaps?{allEmbeddedTileRangesDecoded:tileReceipts.length>0&&tileReceipts.every(r=>r.directories?.declaredSectionsCoverArchive&&r.directories?.payloadCompression?.allStoredPayloadsDecoded===true)}:{}),...(includePmtilesTileContent||includeNativeMaps?{allEmbeddedTileContentChecked:tileReceipts.length>0&&tileReceipts.every(r=>r.directories?.declaredSectionsCoverArchive&&r.directories?.payloadCompression?.formatEvidence?.allStoredRangesChecked===true)}:{}),...(includeNativeMaps?{allEmbeddedNativeMapSlotsChecked:tileReceipts.length>0&&tileReceipts.every(r=>r.status==='pmtiles-v3-native-slot-profile-checked')}:{}),...(includePmtilesDirectories||includePmtilesTileCompression||includePmtilesTileContent||includeNativeMaps?{tilePayloadsVerified:false}:{}),...(nativeDeclarations?{nativeDeclarations}:{}),receipts:Object.freeze(receipts),references:occurrences,distinctImageBytes:totalBytes,checkedPngPixels:pixels,
  unresolved:receipts.filter(r=>!['static-png-verified','pmtiles-v3-header-only','pmtiles-v3-directories-verified','pmtiles-v3-stored-ranges-decoded','pmtiles-v3-supported-content-checked','pmtiles-v3-native-slot-profile-checked','linked-static-png-bytes'].includes(r.status)).length,
  fullPmtilesVerified:false,allNativeMediaReferencesInspected:false,mediaVerified:false,rightsVerified:false,admissionAllowed:false});
}
