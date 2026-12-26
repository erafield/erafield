// Hosted-only image normalization. Sharp decodes a bounded static raster,
 // strips metadata, and creates a small canonical JPEG; never a supplied URL.
import sharp from 'sharp';
import {createHash} from 'node:crypto';
import {inspectOrdinaryWorkshopCover} from '../validation/zipEnvelope.mjs';
import {parseOrdinaryScenarioJson,assertOrdinaryScenarioBundle} from '../validation/ordinaryScenarioJson.mjs';
import {ordinaryCoverInput,COVER_INPUT_LIMIT} from '../validation/ordinaryCoverInput.mjs';
export const COVER_LIMIT=64000;
const sha=b=>createHash('sha256').update(b).digest('hex');
export async function normalizeWorkshopCover(bytes){
 if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>COVER_INPUT_LIMIT)return null;
 try{
  const image=sharp(bytes,{limitInputPixels:8_000_000,failOn:'error',animated:false,sequentialRead:true});
  const m=await image.metadata();if(!['png','jpeg','webp'].includes(m.format)||!m.width||!m.height||m.width*m.height>8_000_000||(m.pages??1)!==1)return null;
  // Try a high-fidelity full-size encode first. Protect type and flag edges
  // from chroma bleed, then step quality down before reducing dimensions.
  for(const [width,quality,chromaSubsampling] of [[640,93,"4:4:4"],[640,88,"4:2:0"],[640,82,"4:2:0"],[640,76,"4:2:0"],[560,78,"4:2:0"],[480,72,"4:2:0"],[320,65,"4:2:0"]]){
   const {data,info}=await image.clone().autoOrient().resize({width,height:480,fit:'inside',withoutEnlargement:true}).flatten({background:'#142629'}).jpeg({quality,chromaSubsampling,mozjpeg:true}).toBuffer({resolveWithObject:true});
   if(data.length<=COVER_LIMIT&&info.width>0&&info.height>0)return Object.freeze({mediaType:'image/jpeg',sha256:sha(data),width:info.width,height:info.height,base64:data.toString('base64')});
  }
 }catch{/* malformed or unsupported artwork is not a new scenario admission gate */}
 return null;
}
export async function inspectOrdinaryHostedPublication(bytes,mediaType){
 try{if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>50_000_000||!['application/zip','application/json'].includes(mediaType))throw Error();
 const inspected=mediaType==='application/zip'?await inspectOrdinaryWorkshopCover(bytes):null;
 const coverInput=inspected?inspected.coverInput:ordinaryCoverInput(assertOrdinaryScenarioBundle(parseOrdinaryScenarioJson(bytes)));
 return Object.freeze({bytes:bytes.length,sha256:sha(bytes),mediaType,cover:await normalizeWorkshopCover(coverInput)});
 }catch{throw Object.assign(Error('INVALID_SCENARIO_FILE'),{code:'INVALID_SCENARIO_FILE'});}
}
