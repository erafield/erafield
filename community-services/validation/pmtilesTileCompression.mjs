// Private exact-range decoder. Call only after CP40 directory reconciliation
// over the same archive snapshot; does not parse MVT/raster payloads.
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
export const PMTILES_TILE_COMPRESSION_LIMITS=Object.freeze({oneDecodedTileBytes:8_000_000,aggregateDecodedTileBytes:512_000_000,distinctStoredRanges:64_000});
const L=PMTILES_TILE_COMPRESSION_LIMITS;
const check=(v,code)=>{if(!v)throw Object.assign(Error(code),{code});};
export function createTileCompressionInspector({maxDecodedBytes=L.aggregateDecodedTileBytes,maxStoredRanges=L.distinctStoredRanges}={},createFormat=null){
 check(Number.isSafeInteger(maxDecodedBytes)&&maxDecodedBytes>0&&maxDecodedBytes<=L.aggregateDecodedTileBytes&&Number.isSafeInteger(maxStoredRanges)&&maxStoredRanges>0&&maxStoredRanges<=L.distinctStoredRanges,'INVALID_PMTILES_TILE_COMPRESSION_LIMITS');
 let usedBytes=0,usedRanges=0;
 return (snapshot,tileSection,ranges,compression,tileType,metadataLayerNames,context=null)=>{
  const base={schema:'erafield-pmtiles-tile-compression-evidence/1',tileCompression:compression,storedRanges:ranges.size,
   decodedRanges:0,storedBytes:tileSection.length,decodedBytes:0,emptyDecodedRanges:0,maxDecodedRangeBytes:0,allStoredPayloadsDecoded:false,tilePayloadsVerified:false};
  if(![1,2].includes(compression))return Object.freeze({...base,status:'unsupported-tile-compression'});
  check(ranges.size<=maxStoredRanges-usedRanges,'PMTILES_TILE_RANGE_BUDGET');
  // Charge before decompression; no cross-archive reset or duplicate logical
  // tile expansion. Every distinct storage range, not every addressed tile.
  usedRanges+=ranges.size;
  const format=createFormat?createFormat(tileType,metadataLayerNames,context):null;
  const digest=createHash('sha256');digest.update('erafield-pmtiles-decoded-ranges/1\0');
  let decodedBytes=0,maxDecodedRangeBytes=0,emptyDecodedRanges=0,decodedRanges=0,storedBytes=0;
  for(const [offset,length] of [...ranges].sort((a,b)=>a[0]-b[0])){
   check(offset===storedBytes&&length>0&&offset+length<=tileSection.length,'PMTILES_TILE_RANGE_INVARIANT');
   const stored=snapshot.subarray(tileSection.offset+offset,tileSection.offset+offset+length);
   check(stored.length===length,'PMTILES_TILE_RANGE_INVARIANT');storedBytes+=length;
   const remaining=maxDecodedBytes-usedBytes;
   const cap=Math.min(L.oneDecodedTileBytes,remaining);
   let raw;
   if(compression===1){check(stored.length<=cap,'PMTILES_TILE_DECODE_LIMIT');raw=stored;}
   else{
    // Node requires a positive maxOutputLength. A valid empty gzip result
    // remains observable at the exact aggregate limit; never allow extra bytes.
    let result;
    try{result=gunzipSync(stored,{info:true,maxOutputLength:Math.max(1,cap)});}
    catch(e){check(false,e?.code==='ERR_BUFFER_TOO_LARGE'?'PMTILES_TILE_DECODE_LIMIT':'INVALID_PMTILES_TILE_COMPRESSION');}
    check(result.engine.bytesWritten===stored.length,'PMTILES_TILE_TRAILING_COMPRESSED_BYTES');
    raw=result.buffer;check(raw.length<=cap,'PMTILES_TILE_DECODE_LIMIT');
   }
   usedBytes+=raw.length;decodedBytes+=raw.length;decodedRanges++;
   maxDecodedRangeBytes=Math.max(maxDecodedRangeBytes,raw.length);if(raw.length===0)emptyDecodedRanges++;
   // Length-framed, storage-order digest of exact decoded bytes. Not a tile
   // coordinate identity or claim that a decoded payload has valid semantics.
   const frame=Buffer.alloc(24);frame.writeBigUInt64LE(BigInt(offset),0);frame.writeBigUInt64LE(BigInt(length),8);frame.writeBigUInt64LE(BigInt(raw.length),16);
   digest.update(frame);digest.update(raw);
   format?.observe(raw,offset);
  }
  check(decodedRanges===ranges.size&&storedBytes===tileSection.length,'PMTILES_TILE_RANGE_INVARIANT');
  return Object.freeze({...base,status:'all-stored-ranges-decoded',decodedRanges,decodedBytes,emptyDecodedRanges,maxDecodedRangeBytes,
   decodedRangesSha256:digest.digest('hex'),allStoredPayloadsDecoded:true,...(format?{formatEvidence:format.finish()}:{})});
 };
}

