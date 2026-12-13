// Narrow PMTiles v3 directory/metadata/range evidence, not tile payload or
// geographic coverage validation. Format: Protomaps PMTiles v3 spec §§2-5,
// confirmed against erafield's installed pmtiles 4.4.0 decoder.
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {validPmtilesHeader} from './pmtilesHeader.mjs';
import {strictJson} from './scenarioManifest.mjs';
import {createTileCompressionInspector} from './pmtilesTileCompression.mjs';
import {createTileFormatInspector} from './pmtilesTileFormat.mjs';
export const PMTILES_DIRECTORY_LIMITS=Object.freeze({archiveBytes:50_000_000,aggregateArchiveBytes:96_000_000,rootEnd:16_384,depth:4,
 directories:4096,entries:250_000,oneDirectoryBytes:8_000_000,metadataBytes:4_000_000,decodedInternalBytes:32_000_000,maxZoom:26,vectorLayers:4096});
const L=PMTILES_DIRECTORY_LIMITS;
const check=(v,code)=>{if(!v)throw Object.assign(Error(code),{code});};
const obj=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const start=z=>Number((4n**BigInt(z)-1n)/3n); // exact cumulative Hilbert IDs through z=27 boundary
const safeAdd=(a,b)=>{const n=a+b;check(Number.isSafeInteger(n),'PMTILES_INTEGER_OVERFLOW');return n;};
const sha=b=>createHash('sha256').update(b).digest('hex');
function exactCover(ranges,length,code){
 const sorted=[...ranges].sort((a,b)=>a[0]-b[0]);let end=0;
 for(const [offset,n] of sorted){check(offset===end,code);end=safeAdd(offset,n);}
 check(end===length,code);
}
function decodeDirectory(raw,budget){
 let pos=0;
 const read=()=>{
  let v=0n;
  for(let i=0;i<8;i++){
   check(pos<raw.length,'PMTILES_TRUNCATED_VARINT');
   const b=raw[pos++];v|=BigInt(b&127)<<BigInt(7*i);
   if(!(b&128)){
    check(i===0||(b&127)!==0,'PMTILES_NONCANONICAL_VARINT');
    check(v<=BigInt(Number.MAX_SAFE_INTEGER),'PMTILES_INTEGER_OVERFLOW');
    return Number(v);
   }
  }
  check(false,'PMTILES_INTEGER_OVERFLOW');
 };
 const n=read();
 check(n>0&&n<=Math.floor((raw.length-pos)/4),'INVALID_PMTILES_DIRECTORY_COUNT');
 check(budget.entries+n<=L.entries,'PMTILES_DIRECTORY_ENTRY_LIMIT');budget.entries+=n;
 const rows=new Array(n);let previous=0;
 for(let i=0;i<n;i++){
  const delta=read();check(i===0||delta>0,'PMTILES_UNSORTED_TILE_IDS');
  const id=safeAdd(previous,delta);rows[i]={id};previous=id;
 }
 for(const r of rows)r.run=read();
 for(const r of rows){r.length=read();check(r.length>0,'PMTILES_ZERO_ENTRY_LENGTH');}
 for(let i=0;i<n;i++){
  const x=read();
  check(i>0||x>0,'PMTILES_INVALID_FIRST_OFFSET');
  rows[i].offset=x===0?safeAdd(rows[i-1].offset,rows[i-1].length):x-1;
 }
 check(pos===raw.length,'PMTILES_TRAILING_DIRECTORY_BYTES');return rows;
}
function inflateInternal(bytes,compression,limit,budget){
 const max=Math.min(limit,L.decodedInternalBytes-budget.decoded);
 check(max>0,'PMTILES_INTERNAL_DECODE_LIMIT');
 let raw;
 if(compression===1){check(bytes.length<=max,'PMTILES_INTERNAL_DECODE_LIMIT');raw=bytes;}
 else{
  let decoded;
  try{decoded=gunzipSync(bytes,{info:true,maxOutputLength:max});}
  catch(e){check(false,e?.code==='ERR_BUFFER_TOO_LARGE'?'PMTILES_INTERNAL_DECODE_LIMIT':'INVALID_PMTILES_INTERNAL_COMPRESSION');}
  check(decoded.engine.bytesWritten===bytes.length,'PMTILES_TRAILING_COMPRESSED_BYTES');raw=decoded.buffer;
 }
 check(raw.length>0&&raw.length<=max,'PMTILES_INTERNAL_DECODE_LIMIT');budget.decoded+=raw.length;return raw;
}
function inspect(input,budget,inspectCompression=null,context=null){
 check(input instanceof Uint8Array&&input.byteLength>=127&&input.byteLength<=L.archiveBytes,'PMTILES_ARCHIVE_LIMIT');
 check(budget.bytes+input.byteLength<=L.aggregateArchiveBytes,'PMTILES_AGGREGATE_ARCHIVE_LIMIT');budget.bytes+=input.byteLength;
 const b=Buffer.from(input); // immutable-to-caller exact bytes
 const h=b.subarray(0,127);
 check(validPmtilesHeader(h,BigInt(b.length)),'INVALID_PMTILES_HEADER');
 const sections=[8,24,40,56].map(i=>({offset:Number(h.readBigUInt64LE(i)),length:Number(h.readBigUInt64LE(i+8))}));
 const [root,metadata,leaf,tile]=sections;
 const unclassifiedArchiveBytes=b.length-127-sections.reduce((sum,s)=>sum+s.length,0);
 check(root.offset+root.length<=L.rootEnd,'PMTILES_ROOT_OUTSIDE_PREFIX');
 const [clustered,internalCompression,tileCompression,tileType,minZoom,maxZoom]=h.subarray(96,102);
 check(clustered<=1&&internalCompression<=4&&tileCompression<=4&&tileType<=6,'INVALID_PMTILES_HEADER_ENUM');
 check(minZoom<=maxZoom&&maxZoom<=L.maxZoom,'INVALID_PMTILES_ZOOM_RANGE');
 check(metadata.length>0,'MISSING_PMTILES_METADATA');
 const base={schema:'erafield-pmtiles-directory-evidence/1',archiveSha256:sha(b),archiveBytes:b.length,
  internalCompression,tileCompression,tileType,clustered:clustered===1,minZoom,maxZoom,unclassifiedArchiveBytes,declaredSectionsCoverArchive:unclassifiedArchiveBytes===0,
  tilePayloadsVerified:false,geographicCoverageVerified:false,rightsVerified:false,admissionAllowed:false};
 // Only native-compatible known none/gzip. Unknown is not evidence of no
 // compression; unsupported algorithms never receive directory success.
 if(![1,2].includes(internalCompression))return Object.freeze({...base,status:'unsupported-internal-compression',directoryStructureVerified:false});
 const slice=(section,offset,length)=>{
  check(offset>=0&&length>0&&safeAdd(offset,length)<=section.length,'PMTILES_ENTRY_RANGE');
  return b.subarray(section.offset+offset,section.offset+offset+length);
 };
 const before={...budget};
 const metaRaw=inflateInternal(slice(metadata,0,metadata.length),internalCompression,L.metadataBytes,budget);
 let meta;
 try{meta=strictJson(metaRaw,L.metadataBytes,'PMTILES_METADATA_LIMIT');}
 catch{check(false,'INVALID_PMTILES_METADATA');}
 check(obj(meta),'INVALID_PMTILES_METADATA');
 let vectorLayerCount=null,metadataLayerNames=null;
 if(tileType===1){
  check(Array.isArray(meta.vector_layers)&&meta.vector_layers.length<=L.vectorLayers,'INVALID_PMTILES_VECTOR_LAYERS');
  const ids=new Set();
  for(const layer of meta.vector_layers){
   check(obj(layer)&&typeof layer.id==='string'&&layer.id.length>0&&layer.id.length<=256&&!ids.has(layer.id)&&obj(layer.fields)&&Object.values(layer.fields).every(v=>typeof v==='string'),'INVALID_PMTILES_VECTOR_LAYERS');
   ids.add(layer.id);
  }
  vectorLayerCount=ids.size;metadataLayerNames=ids;
 }
 const leafRanges=new Map(),tileRanges=new Map();
 let first=null,lastEnd=null,addressed=0,tileEntries=0,clusteredEnd=0,maxDirectoryDepth=0,rootOffset=null;
 const walk=(section,offset,length,lower,upper,depth,isRoot=false)=>{
  check(depth<L.depth,'PMTILES_DIRECTORY_DEPTH_LIMIT');
  check(++budget.directories<=L.directories,'PMTILES_DIRECTORY_COUNT_LIMIT');maxDirectoryDepth=Math.max(maxDirectoryDepth,depth+1);
  const bytes=slice(section,offset,length),raw=inflateInternal(bytes,internalCompression,L.oneDirectoryBytes,budget);
  const entries=decodeDirectory(raw,budget);
  if(!isRoot)check(entries[0].id===lower,'PMTILES_LEAF_START_MISMATCH');
  for(const [i,e] of entries.entries()){
   const next=entries[i+1]?.id??upper;
   check(e.id>=lower&&e.id<upper&&next<=upper,'PMTILES_TILE_ID_RANGE');
   if(e.run===0){
    check(safeAdd(e.offset,e.length)<=leaf.length,'PMTILES_ENTRY_RANGE');
    check(!leafRanges.has(e.offset),'PMTILES_REPEATED_LEAF_RANGE');
    leafRanges.set(e.offset,e.length);
    walk(leaf,e.offset,e.length,e.id,next,depth+1);
    continue;
   }
   const end=safeAdd(e.id,e.run);
   check(end<=next&&(lastEnd===null||e.id>=lastEnd),'PMTILES_OVERLAPPING_TILE_IDS');
   check(safeAdd(e.offset,e.length)<=tile.length,'PMTILES_ENTRY_RANGE');
   if(tileRanges.has(e.offset))check(tileRanges.get(e.offset)===e.length,'PMTILES_OVERLAPPING_TILE_RANGES');
   else{
    if(clustered===1){check(e.offset===clusteredEnd,'PMTILES_CLUSTERED_ORDER');clusteredEnd=safeAdd(clusteredEnd,e.length);}
    tileRanges.set(e.offset,e.length);
   }
   if(e.id===0)rootOffset=e.offset;
   if(first===null)first=e.id;lastEnd=end;addressed=safeAdd(addressed,e.run);tileEntries++;
  }
 };
 walk(root,0,root.length,start(minZoom),start(maxZoom+1),0,true);
 check(first!==null&&first<start(minZoom+1)&&lastEnd>start(maxZoom),'PMTILES_ZOOM_COUNT_MISMATCH');
 exactCover(leafRanges,leaf.length,'PMTILES_LEAF_SECTION_COVERAGE');
 exactCover(tileRanges,tile.length,'PMTILES_TILE_SECTION_COVERAGE');
 for(const [offset,value] of [[72,addressed],[80,tileEntries],[88,tileRanges.size]]){
  const declared=h.readBigUInt64LE(offset);check(declared===0n||declared===BigInt(value),'PMTILES_HEADER_COUNT_MISMATCH');
 }
 const payloadCompression=inspectCompression?inspectCompression(b,tile,tileRanges,tileCompression,tileType,metadataLayerNames,context?{...context,rootOffset}:null):undefined;
 return Object.freeze({...base,...(payloadCompression?{payloadCompression}:{}),status:unclassifiedArchiveBytes===0?'directories-verified':'directories-verified-with-unclassified-bytes',directoryStructureVerified:true,metadataObjectVerified:true,vectorLayerCount,
  metadataDecodedBytes:metaRaw.length,internalDecodedBytes:budget.decoded-before.decoded,directories:budget.directories-before.directories,
  directoryEntries:budget.entries-before.entries,maxDirectoryDepth,leafDirectories:leafRanges.size,addressedTiles:addressed,
  tileEntries,tileContents:tileRanges.size,tileDataBytes:tile.length,firstTileId:first,lastTileId:lastEnd-1,
  declaredCountsKnown:Object.freeze({addressedTiles:h.readBigUInt64LE(72)!==0n,tileEntries:h.readBigUInt64LE(80)!==0n,tileContents:h.readBigUInt64LE(88)!==0n})});
}
// One budget per complete package, not one fresh budget per embedded archive.
export function createPmtilesDirectoryInspector(){
 const budget={bytes:0,decoded:0,directories:0,entries:0};
 return input=>inspect(input,budget);
}
export const inspectPmtilesDirectoryStructure=input=>createPmtilesDirectoryInspector()(input);

// A separate opt-in shares the exact verified range inventory and budget.
export function createPmtilesTileCompressionInspector(options){
 const budget={bytes:0,decoded:0,directories:0,entries:0},compression=createTileCompressionInspector(options);
 return input=>inspect(input,budget,compression);
}
export const inspectPmtilesTileCompression=input=>createPmtilesTileCompressionInspector()(input);

// Content checks reuse CP40/41 exact snapshots and storage ranges.
export function createPmtilesTileContentInspector(){
 const budget={bytes:0,decoded:0,directories:0,entries:0},compression=createTileCompressionInspector({},createTileFormatInspector());
 return input=>inspect(input,budget,compression);
}
export const inspectPmtilesTileContent=input=>createPmtilesTileContentInspector()(input);

// Native slot evidence uses only the verified root tile ID and private catalog projection.
export function createPmtilesNativeMapInspector(){
 const budget={bytes:0,decoded:0,directories:0,entries:0},compression=createTileCompressionInspector({},createTileFormatInspector());
 return (input,slot,geometry=null)=>{check(['cities','countries','regions'].includes(slot),'INVALID_NATIVE_MAP_SLOT');return inspect(input,budget,compression,{slot,geometry});};
}
export const inspectPmtilesNativeMap=(input,slot,geometry=null)=>createPmtilesNativeMapInspector()(input,slot,geometry);
// A single local dependency domain shares budgets across native and generic roles.
export function createPmtilesDependencyInspector(){
 const budget={bytes:0,decoded:0,directories:0,entries:0},compression=createTileCompressionInspector({},createTileFormatInspector());
 return (input,slot=null)=>{
  check(slot===null||['cities','countries','regions'].includes(slot),'INVALID_NATIVE_MAP_SLOT');
  return inspect(input,budget,compression,slot===null?null:{slot,geometry:null});
 };
}
