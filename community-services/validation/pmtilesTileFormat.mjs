// Per-archive bounded tile format evidence; shares aggregate budgets across
// every archive in the package. Internal caller supplies the CP40 metadata
// layer set and the CP41 exact decoded storage stream, not client offsets.
import {createMvtTileInspector} from './mvtTile.mjs';
import {createNativeMapCollector} from './nativeMapIdentity.mjs';
import {inspectFlagPng,FLAG_PNG_LIMITS} from './flagPng.mjs';
export const PMTILES_CONTENT_LIMITS=Object.freeze({distinctLayerNames:4096,pngPixels:64_000_000});
const check=(v,code)=>{if(!v)throw Object.assign(Error(code),{code});};
const supportedMvtGap=new Set(['MVT_UNSUPPORTED_FIELD','MVT_UNSUPPORTED_PACKING','MVT_UNSUPPORTED_GEOMETRY_TYPE','MVT_UNSUPPORTED_LAYER_VERSION']);
const pngSignature=Buffer.from([137,80,78,71,13,10,26,10]);
export function createTileFormatInspector(){
 const mvt=createMvtTileInspector();let pngPixels=0;
 return (type,metadataLayerNames,context=null)=>{
  const declared=new Set(metadataLayerNames??[]),observed=new Set();
  const native=context?.slot?createNativeMapCollector(context.slot,context.geometry,declared,context.rootOffset):null;
  let examined=0,checked=0,unsupported=0,empty=0,undeclared=0,pixelCount=0;
  const counts={layers:0,features:0,keys:0,values:0,tagPairs:0,positions:0,geometryParts:0,defaultedExtents:0,unsafeFeatureIds:0,unsafeIntegerValues:0,wireValues:0};
  const geometryTypes={1:0,2:0,3:0},gaps=Object.create(null);
  const gap=code=>{unsupported++;gaps[code]=(gaps[code]??0)+1;};
  return {
   observe(raw,offset){
    examined++;if(raw.length===0)empty++;
    if(type===1){
     const projection=native?.begin(offset);let r;
     try{r=mvt(raw,projection?.projection);}catch(e){if(supportedMvtGap.has(e.code)){gap(e.code);return;}throw e;}
     for(const key of Object.keys(counts))counts[key]+=r[key];
     for(const key of Object.keys(geometryTypes))geometryTypes[key]+=r.geometryTypes[key];
     for(const name of r.layerNames){
      observed.add(name);check(observed.size<=PMTILES_CONTENT_LIMITS.distinctLayerNames,'MVT_ARCHIVE_LAYER_LIMIT');
      if(!declared.has(name))undeclared++;
     }
     checked++;projection?.commit();
    }else if(type===2){
     check(raw.length>=8&&raw.subarray(0,8).equals(pngSignature),'PMTILES_PNG_SIGNATURE');
     if(raw.length>FLAG_PNG_LIMITS.bytes){gap('PNG_UNSUPPORTED_SIZE');return;}
     if(raw.length>=24){
      const w=raw.readUInt32BE(16),h=raw.readUInt32BE(20);
      if(w>0&&h>0&&(w>FLAG_PNG_LIMITS.width||h>FLAG_PNG_LIMITS.height||w*h>FLAG_PNG_LIMITS.pixels)){gap('PNG_UNSUPPORTED_DIMENSIONS');return;}
      if(w>0&&h>0){check(w*h<=PMTILES_CONTENT_LIMITS.pngPixels-pngPixels,'PMTILES_PNG_PIXEL_LIMIT');pngPixels+=w*h;pixelCount+=w*h;}
     }
     try{inspectFlagPng(raw);}catch(e){
      if(['FLAG_PNG_UNSUPPORTED_CHUNK','FLAG_PNG_UNSUPPORTED_PROFILE'].includes(e.code)){gap(e.code);return;}throw e;
     }
     checked++;
    }else gap('UNSUPPORTED_TILE_TYPE');
   },
   finish(){
    const complete=examined>0&&checked===examined&&undeclared===0&&counts.unsafeFeatureIds===0&&counts.unsafeIntegerValues===0;
    const evidence={schema:'erafield-pmtiles-tile-format-evidence/1',tileType:type,profile:type===1?'mvt-v2-wire-command-subset':type===2?'static-png-subset':'unsupported',
     status:complete?'supported-content-checked':'partial-content-evidence',examinedRanges:examined,checkedRanges:checked,unsupportedRanges:unsupported,emptyRanges:empty,
     unsupportedReasons:Object.freeze({...gaps}),allStoredRangesChecked:complete,
     ...(type===1?{...counts,geometryTypes:Object.freeze(geometryTypes),declaredLayerNames:declared.size,observedLayerNames:observed.size,undeclaredLayerOccurrences:undeclared,unobservedDeclaredLayerNames:[...declared].filter(n=>!observed.has(n)).length}:{}),
     ...(type===2?{chargedPngPixels:pixelCount}:{}),topologyVerified:false,geographicCoverageVerified:false,rightsVerified:false,admissionAllowed:false};
    return Object.freeze({...evidence,...(native?{nativeMap:native.finish(evidence)}:{})});
   }
  };
 };
}
