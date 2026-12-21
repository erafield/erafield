// erafield E001: narrow offline ZIP envelope inspection, not publication admission.
// Uses yauzl (MIT) for archive enumeration and node:zlib for decompression; no disk extraction.
import yauzl from 'yauzl';
import { crc32, createInflateRaw } from 'node:zlib';
import { createHash } from 'node:crypto';
import { inspectArchiveInventory, inspectOrdinaryArchiveInventory, inspectCloudArchiveInventory, PROTOTYPE_LIMITS } from './archiveInventory.mjs';
import { HOSTED_COMPRESSED_LIMIT_BYTES } from './uploadReceipt.mjs';
import { inspectScenarioManifest, MANIFEST_LIMITS, strictJson,strictLiftedRegionJson } from './scenarioManifest.mjs';
import { inspectPortableManifest, inspectCloudSaveManifest, CLOUD_SAVE_LIMITS } from './cloudSaveManifest.mjs';
import { JSON_CONTENT_LIMITS,isLiftedRegionPath,inspectJsonAssetContent } from './scenarioJsonContent.mjs';
import {collectScenarioDependencyRequirements} from './scenarioDependencies.mjs';
import {inspectScenarioBinaryContent,MEDIA_LIMITS} from './scenarioBinaryContent.mjs';
import {inspectNativeReferences} from './scenarioNativeReferences.mjs';
import {collectNativeResolverInput} from './scenarioNativeResolverInput.mjs';
import {projectRegionCatalogIdentity} from './nativeMapIdentity.mjs';
import {collectPublicationInventory} from './scenarioPublicationInventory.mjs';
import {collectScenarioPresentation,PRESENTATION_COVER_LIMIT} from './scenarioPresentation.mjs';
import {parseOrdinaryScenarioJson,assertOrdinaryScenarioBundle} from './ordinaryScenarioJson.mjs';
import {ordinaryCoverInput,COVER_INPUT_LIMIT} from './ordinaryCoverInput.mjs';

function fail(code) { const e = new Error(code); e.code = code; throw e; }
function assert(condition, code) { if (!condition) fail(code); }
const open = bytes => new Promise((resolve, reject) => {
  yauzl.fromBuffer(bytes, { autoClose:false, lazyEntries:true, decodeStrings:false,
    validateEntrySizes:true, strictFileNames:true }, (e, zip) => e ? reject(e) : resolve(zip));
});
function next(zip) {
  return new Promise((resolve, reject) => {
    const cleanup = () => { zip.off('entry', onEntry); zip.off('end', onEnd); zip.off('error', onError); };
    const onEntry = value => { cleanup(); resolve(value); };
    const onEnd = () => { cleanup(); resolve(null); };
    const onError = e => { cleanup(); reject(e); };
    zip.once('entry', onEntry); zip.once('end', onEnd); zip.once('error', onError);
    try { zip.readEntry(); } catch(e) { onError(e); }
  });
}
// Decompression below uses verified byte ranges and native zlib.

// Deliberately narrow classic ZIP subset, matching simple JSZip exports.
// No ZIP64, encryption, descriptor records, extra fields, comments, prefixes,
// gaps or overlays. These are prototype compatibility constraints.
function endRecord(b) {
  const pos = b.length - 22;
  assert(pos >= 0 && b.readUInt32LE(pos) === 0x06054b50, 'INVALID_EOCD');
  assert(b.readUInt16LE(pos+4) === 0 && b.readUInt16LE(pos+6) === 0 &&
    b.readUInt16LE(pos+20) === 0, 'UNSUPPORTED_ZIP');
  const count = b.readUInt16LE(pos+10), centralSize = b.readUInt32LE(pos+12),
    centralStart = b.readUInt32LE(pos+16);
  assert(count > 0 && count <= PROTOTYPE_LIMITS.maxEntries, 'ENTRY_COUNT_LIMIT');
  assert(b.readUInt16LE(pos+8) === count && centralStart + centralSize === pos, 'INVALID_CENTRAL_RANGE');
  return {count, centralStart, centralEnd:pos};
}
function verifyRecord(b, entry, cursor, end) {
  assert(cursor+46 <= end.centralEnd && b.readUInt32LE(cursor) === 0x02014b50, 'INVALID_CENTRAL_HEADER');
  const n=b.readUInt16LE(cursor+28), x=b.readUInt16LE(cursor+30), c=b.readUInt16LE(cursor+32);
  assert(n > 0 && n <= PROTOTYPE_LIMITS.maxPathBytes && cursor+46+n+x+c <= end.centralEnd, 'INVALID_CENTRAL_RANGE');
  assert(x===0 && c===0 && b.readUInt16LE(cursor+34)===0, 'UNSUPPORTED_ZIP');
  const flags=entry.generalPurposeBitFlag, method=entry.compressionMethod;
  assert((flags & ~0x800)===0 && (method===0 || method===8), 'UNSUPPORTED_ZIP');
  const nameBytes=b.subarray(cursor+46,cursor+46+n);
  assert(Buffer.isBuffer(entry.fileName) && entry.fileName.equals(nameBytes), 'NAME_MISMATCH');
  assert(nameBytes.every(v=>v>=0x20 && v<=0x7e), 'INVALID_PATH');
  const name=nameBytes.toString('ascii');
  const attr=entry.externalFileAttributes >>> 0, mode=(attr>>>16)&0xf000;
  const kind=name.endsWith('/')?'directory':'file';
  assert((mode===0 || mode===(kind==='directory'?0x4000:0x8000)) &&
    (attr&0x08)===0 && !(kind==='file'&&(attr&0x10)), 'UNSUPPORTED_ENTRY');
  const start=entry.relativeOffsetOfLocalHeader;
  assert(Number.isSafeInteger(start) && start>=0 && start+30<=end.centralStart &&
    b.readUInt32LE(start)===0x04034b50, 'INVALID_LOCAL_HEADER');
  const ln=b.readUInt16LE(start+26), lx=b.readUInt16LE(start+28);
  assert(ln===n && lx===0 && start+30+ln<=end.centralStart &&
    b.subarray(start+30,start+30+ln).equals(nameBytes), 'LOCAL_NAME_MISMATCH');
  assert(b.readUInt16LE(start+4)===b.readUInt16LE(cursor+6) &&
    b.readUInt16LE(start+6)===flags && b.readUInt16LE(start+8)===method &&
    b.readUInt32LE(start+14)===entry.crc32 &&
    b.readUInt32LE(start+18)===entry.compressedSize &&
    b.readUInt32LE(start+22)===entry.uncompressedSize, 'LOCAL_METADATA_MISMATCH');
  const finish=start+30+ln+entry.compressedSize;
  assert(Number.isSafeInteger(finish) && finish<=end.centralStart, 'INVALID_LOCAL_RANGE');
  return {entry, name, kind, start, finish, dataStart:start+30+ln, compressedBytes:entry.compressedSize,
    decodedBytes:entry.uncompressedSize, next:cursor+46+n};
}

/** Bounded, copied in-memory input. No payloads returned; only structural receipt.
 * Node prototype; production worker deadlines/memory, durable storage binding,
 * manifest/content validation and native import remain independent requirements.
 */
async function inspectEnvelope(input, checkManifest, includeRegionProjection=false,includePublicationInventory=false,includePresentation=false) {
  assert(input instanceof Uint8Array, 'INVALID_INPUT');
  assert(input.byteLength<=HOSTED_COMPRESSED_LIMIT_BYTES, 'TOO_LARGE');
  const bytes=Buffer.from(input); // immutable-to-caller snapshot for whole operation
  const end=endRecord(bytes);
  const zip=await open(bytes);
  // Keep an error listener across async reads; each pending operation rejects.
  let zipError;
  zip.on('error', e=>{zipError=e;});
  try {
    assert(zip.entryCount===end.count, 'ENTRY_COUNT_MISMATCH');
    let cursor=end.centralStart;
    const records=[];
    for (let i=0;i<end.count;i++) {
      const entry=await next(zip);
      assert(entry!==null,'ENTRY_COUNT_MISMATCH');
      const record=verifyRecord(bytes,entry,cursor,end);
      cursor=record.next;
      records.push(record);
    }
    assert(cursor===end.centralEnd,'INVALID_CENTRAL_RANGE');
    assert(await next(zip)===null,'ENTRY_COUNT_MISMATCH');
    if(zipError) throw zipError;
    const portable=checkManifest==='portable-save';
    const cloud=checkManifest==='cloud-save'||checkManifest==='cloud-save-presentation';
    const ordinary=checkManifest==='ordinary-workshop';
    const inventory=portable?inspectOrdinaryArchiveInventory(records):cloud?inspectCloudArchiveInventory(records):ordinary?inspectOrdinaryArchiveInventory(records):inspectArchiveInventory(records);
    let at=0;
    for(const r of [...records].sort((a,b)=>a.start-b.start)) {
      assert(r.start===at,'OVERLAP_OR_GAP');
      at=r.finish;
    }
    assert(at===end.centralStart,'OVERLAP_OR_GAP');
    const captured=new Map();
    if(portable){
      const limits=new Map([['cloud.json',65536],['game.json',CLOUD_SAVE_LIMITS.game],
        ['scenario.json',96_000_000],['snapshots.json',CLOUD_SAVE_LIMITS.snapshots]]);
      if(records.some(r=>r.name==='assets/regions.geojson'))limits.set('assets/regions.geojson',JSON_CONTENT_LIMITS.regionBytes);
      const regionBytes=records.find(r=>r.name==='assets/regions.geojson')?.decodedBytes??0;
      const scenarioBytes=records.find(r=>r.name==='scenario.json')?.decodedBytes;
      assert(records.length===limits.size&&inventory.declaredDecodedBytes<=160_000_000&&
        regionBytes+scenarioBytes<=JSON_CONTENT_LIMITS.regionCaptureBytes,'CLOUD_CAPTURE_LIMIT');
      for(const r of records){
        assert(r.kind==='file'&&r.decodedBytes>0&&r.decodedBytes<=limits.get(r.name),'CLOUD_ENTRY_LIMIT');
        captured.set(r.name,Buffer.alloc(r.decodedBytes));
      }
    }else if(cloud){
      let total=0;
      for(const r of records){
        const max=r.name==='cloud.json'?CLOUD_SAVE_LIMITS.manifest:r.name==='game.json'?CLOUD_SAVE_LIMITS.game:CLOUD_SAVE_LIMITS.snapshots;
        assert(r.decodedBytes>0&&r.decodedBytes<=max,'CLOUD_ENTRY_LIMIT');
        total+=r.decodedBytes;
        assert(total<=CLOUD_SAVE_LIMITS.total,'CLOUD_CAPTURE_LIMIT');
      }
      for(const r of records)captured.set(r.name,Buffer.alloc(r.decodedBytes));
    }else if(ordinary){
      const r=records.find(e=>e.name==='scenario.json'&&e.kind==='file');
      assert(r&&r.decodedBytes<=96_000_000,'MANIFEST_SIZE_LIMIT');
      captured.set(r.name,Buffer.alloc(r.decodedBytes));
      const notice=records.find(e=>e.name==='LICENSE.txt'&&e.kind==='file');
      assert(!notice||notice.decodedBytes<=65536,'LICENSE_SIZE_LIMIT');
    }else if(checkManifest){
      for(const [name,max,code] of [['scenario.json',MANIFEST_LIMITS.manifestBytes,'MANIFEST_SIZE_LIMIT'],['LICENSE.txt',MANIFEST_LIMITS.licenseBytes,'LICENSE_SIZE_LIMIT']]){
        const r=records.find(e=>e.name===name&&e.kind==='file');
        assert(r&&r.decodedBytes<=max,code);
        captured.set(name,Buffer.alloc(r.decodedBytes));
      }
    }
    if(['json-content','dependencies','media','native-media','native-references','native-institution-references','native-resolver-input','pmtiles-directories','pmtiles-tile-compression','pmtiles-tile-content','native-maps','native-map-dependencies'].includes(checkManifest)){
      let total=[...captured.values()].reduce((n,b)=>n+b.length,0),ordinary=total,regionSeen=false;
      for(const r of records){
        if(r.kind!=='file'||!r.name.startsWith('assets/')||!/\.(?:json|geojson)$/.test(r.name))continue;
        const region=isLiftedRegionPath(r.name);
        assert(!region||!regionSeen,'DUPLICATE_REGION_PAYLOAD');if(region)regionSeen=true;
        assert(r.decodedBytes<=(region?JSON_CONTENT_LIMITS.regionBytes:JSON_CONTENT_LIMITS.liftedJsonBytes),'LIFTED_JSON_SIZE_LIMIT');
        total+=r.decodedBytes;if(!region)ordinary+=r.decodedBytes;
        assert(ordinary<=JSON_CONTENT_LIMITS.capturedBytes&&total<=JSON_CONTENT_LIMITS.regionCaptureBytes,'JSON_CAPTURE_LIMIT');
        captured.set(r.name,Buffer.alloc(r.decodedBytes));
      }
    }
    if(['media','native-media','pmtiles-directories','pmtiles-tile-compression','pmtiles-tile-content','native-maps','native-map-dependencies'].includes(checkManifest)){
      let total=[...captured.values()].reduce((n,b)=>n+b.length,0);
      for(const r of records){
        if(r.kind!=='file'||!r.name.startsWith('assets/')||!/\.(?:pmtiles|bin)$/.test(r.name))continue;
        const max=r.name.endsWith('.pmtiles')?MEDIA_LIMITS.tileBytes:MEDIA_LIMITS.coverBytes;
        assert(r.decodedBytes<=max,'MEDIA_BINARY_LIMIT');total+=r.decodedBytes;
        assert(total<=MEDIA_LIMITS.captureBytes,'MEDIA_CAPTURE_LIMIT');captured.set(r.name,Buffer.alloc(r.decodedBytes));
      }
    }
    if(includePresentation){
      // Capture only the bounded possible lifted cover, never the map assets.
      for(const r of records)if(r.kind==='file'&&['assets/cover-image.bin','assets/cover/cover-image.bin'].includes(r.name)&&r.decodedBytes<=(ordinary?COVER_INPUT_LIMIT:PRESENTATION_COVER_LIMIT))captured.set(r.name,Buffer.alloc(r.decodedBytes));
    }
    for(const r of records) {
      // Include directories: empty stored directory data must also match CRC.
      const compressed=bytes.subarray(r.dataStart,r.finish);
      const inflater=r.entry.compressionMethod===8?createInflateRaw({chunkSize:64*1024}):null;
      const source=inflater??[compressed];
      let count=0, checksum=0;
      try {
        if(inflater) inflater.end(compressed);
        for await(const chunk of source) {
          assert(chunk.byteLength<=r.decodedBytes-count,'DECODED_SIZE_MISMATCH');
          const dest=captured.get(r.name);
          if(dest) chunk.copy(dest,count);
          count+=chunk.byteLength;
          checksum=crc32(chunk,checksum);
        }
        if(inflater) assert(inflater.bytesWritten===compressed.length,'TRAILING_COMPRESSED_DATA');
      } finally { if(inflater) inflater.destroy(); }
      assert(count===r.decodedBytes,'DECODED_SIZE_MISMATCH');
      assert((checksum>>>0)===(r.entry.crc32>>>0),'CRC_MISMATCH');
      if(zipError) throw zipError;
    }
    if(portable){
      const scenario=raw=>{
        const file='assets/regions.geojson',b=strictJson(raw,96_000_000);
        if(captured.has(file)){
          const d=b?.assets?.regionsGeojson;
          assert(d?.mode==='file'&&d.file===file&&d.format==='json'&&!Object.hasOwn(d,'data')&&!Object.hasOwn(d,'encoding'),'INVALID_CLOUD_REGION');
          const data=strictLiftedRegionJson(captured.get(file));
          inspectJsonAssetContent({assets:{regionsGeojson:d},data:{world:{}}},captured,strictJson,null,()=>data);
          const {format,file:source,...metadata}=d;
          b.assets.regionsGeojson={...metadata,mode:'embedded',data};
        }
        return assertOrdinaryScenarioBundle(b);
      };
      return {...inspectPortableManifest(captured,strictJson,scenario),bytes:bytes.length,
        sha256:createHash('sha256').update(bytes).digest('hex')};
    }
    if(ordinary){
      const b=parseOrdinaryScenarioJson(captured.get('scenario.json'));
      assertOrdinaryScenarioBundle(b,inventory.entries);
      return Object.freeze({bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),entries:inventory.entries,decodedBytes:inventory.declaredDecodedBytes,...(includePresentation?{coverInput:ordinaryCoverInput(b,captured)}:{})});
    }
    const structure=cloud?inspectCloudSaveManifest(captured,strictJson,{includePresentation:checkManifest==='cloud-save-presentation'}):checkManifest?inspectScenarioManifest(captured.get('scenario.json'),captured.get('LICENSE.txt'),inventory.entries,['json-content','dependencies','media','native-media','native-references','native-institution-references','native-resolver-input','pmtiles-directories','pmtiles-tile-compression','pmtiles-tile-content','native-maps','native-map-dependencies'].includes(checkManifest)?captured:undefined):undefined;
    const dependencies=(checkManifest==='dependencies'||checkManifest==='native-map-dependencies')?collectScenarioDependencyRequirements(strictJson(captured.get('scenario.json'))):undefined;
    const media=['media','native-media','pmtiles-directories','pmtiles-tile-compression','pmtiles-tile-content','native-maps','native-map-dependencies'].includes(checkManifest)?inspectScenarioBinaryContent(strictJson(captured.get('scenario.json')),captured,{includeNativeDeclarations:checkManifest==='native-media'||checkManifest==='pmtiles-directories'||checkManifest==='pmtiles-tile-compression'||checkManifest==='pmtiles-tile-content'||(checkManifest==='native-maps'||checkManifest==='native-map-dependencies'),includePmtilesDirectories:checkManifest==='pmtiles-directories',includePmtilesTileCompression:checkManifest==='pmtiles-tile-compression',includePmtilesTileContent:checkManifest==='pmtiles-tile-content'||checkManifest==='native-maps'||checkManifest==='native-map-dependencies',includeNativeMaps:checkManifest==='native-maps'||checkManifest==='native-map-dependencies'}):undefined;
    const nativeReferences=['native-references','native-institution-references'].includes(checkManifest)?inspectNativeReferences(strictJson(captured.get('scenario.json')),captured,strictLiftedRegionJson,{includeInstitutions:checkManifest==='native-institution-references'}):undefined;
    if(checkManifest==='native-resolver-input'){
      const probe=collectNativeResolverInput(strictJson(captured.get('scenario.json')),captured,strictLiftedRegionJson);
      return Object.freeze({bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),...probe});
    }
    let regionProjection;
    if(includeRegionProjection){
      const bundle=strictJson(captured.get('scenario.json')),d=bundle.assets.regionsGeojson;
      const customRegionsRaw=typeof bundle.data.world.customRegions==='boolean'?bundle.data.world.customRegions:null;
      regionProjection=d.mode==='default'?{mode:'default',customRegionsRaw,project:null}:{mode:d.mode,customRegionsRaw,project:projectRegionCatalogIdentity(d.mode==='embedded'?d.data:strictLiftedRegionJson(captured.get(d.file)))};
    }
    const presentation=includePresentation?collectScenarioPresentation(strictJson(captured.get('scenario.json')),captured):undefined;
    const publicationInventory=includePublicationInventory?collectPublicationInventory(strictJson(captured.get('scenario.json')),captured,captured.get('LICENSE.txt'),media):undefined;
    return Object.freeze({bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),...(dependencies?{dependencies}:{}),...(media?{media}:{}),...(nativeReferences?{nativeReferences}:{}),...(regionProjection?{regionProjection}:{}),...(publicationInventory?{publicationInventory}:{}),...(presentation?{presentation}:{}),
      entries:inventory.entries,decodedBytes:inventory.declaredDecodedBytes,...(checkManifest?{structure}:{})});
  } finally { zip.close(); }
}

export const inspectPortableSave=input=>inspectEnvelope(input,'portable-save');
export const inspectZipEnvelope=input=>inspectEnvelope(input,false);
export const inspectOrdinaryWorkshopZip=input=>inspectEnvelope(input,'ordinary-workshop');
// Server-only call site consumes the extracted raster bytes; default inspection remains unchanged.
export const inspectOrdinaryWorkshopCover=input=>inspectEnvelope(input,'ordinary-workshop',false,false,true);
// Same immutable snapshot and full CRC validation; never trusts a separate manifest.
export const inspectScenarioPackageStructure=input=>inspectEnvelope(input,true);

// Partial JSON content inspection, not an admission or publication decision.
export const inspectScenarioPackageJsonContent=input=>inspectEnvelope(input,'json-content');
// Trusted ingest only; do not expose this receipt directly to public clients.
export const inspectScenarioPackagePresentation=input=>inspectEnvelope(input,'json-content',false,false,true);

// Strict separate cloud package profile. Partial receipt; never final admission.
export const inspectCloudSavePackage=input=>inspectEnvelope(input,'cloud-save');
// Trusted private ingest only. Same validated bytes; no raw save payload returned.
export const inspectCloudSavePackagePresentation=input=>inspectEnvelope(input,'cloud-save-presentation');

// Opt-in inventory, bound to verified archive bytes; still not admission.
export const inspectScenarioPackageDependencies=input=>inspectEnvelope(input,'dependencies');

// Opt-in narrow actual embedded/lifted binary/media inspection; not admission.
export const inspectScenarioPackageMedia=input=>inspectEnvelope(input,'media');

// Separate opt-in native declaration coverage; still not runtime or publication acceptance.
export const inspectScenarioPackageNativeMedia=input=>inspectEnvelope(input,'native-media');

// Exact authored references only, not a native resolver or publication decision.
export const inspectScenarioPackageNativeReferences=(input,{includeInstitutions=false}={})=>inspectEnvelope(input,includeInstitutions===true?'native-institution-references':'native-references');

// Private raw projection for the trusted offline adapter; never expose via API.
export const inspectScenarioPackageNativeResolverInput=input=>inspectEnvelope(input,'native-resolver-input');

// Opt-in directory/metadata/range evidence, not tile payloads or admission.
export const inspectScenarioPackagePmtilesDirectories=input=>inspectEnvelope(input,'pmtiles-directories');

// Opt-in all-distinct stored-range decompression, not tile format or admission.
export const inspectScenarioPackagePmtilesTileCompression=input=>inspectEnvelope(input,'pmtiles-tile-compression');

// Opt-in supported tile content subset; no topology or admission.
export const inspectScenarioPackagePmtilesTileContent=input=>inspectEnvelope(input,'pmtiles-tile-content');

// Opt-in expected native layer, root ID and region catalog diagnostics.
export const inspectScenarioPackageNativeMaps=input=>inspectEnvelope(input,'native-maps');
// Combined requirements and embedded map evidence from one verified snapshot.
export const inspectScenarioPackageNativeMapDependencies=input=>inspectEnvelope(input,'native-map-dependencies');
// Internal projection only; bounded ID sets, not a public receipt.
export const inspectScenarioPackageRegionDependencies=input=>inspectEnvelope(input,'native-map-dependencies',true);
export const inspectScenarioPackagePublicationDependencies=input=>inspectEnvelope(input,'native-map-dependencies',true,true);
