// Bounded presentation projection, exclusively from the verified package snapshot.
// Cover bytes are technical evidence only. A trusted publication policy must
// independently allow a preview and bind its attribution before delivery.
import {inspectFlagPng} from './flagPng.mjs';
export const PRESENTATION_COVER_LIMIT=64_000;
const text=(v,max,multiline=false)=>typeof v==='string'&&v.trim()&&[...v].length<=max&&![...v].some(c=>{
 const n=c.codePointAt(0);return n<32&&!(multiline&&(n===9||n===10||n===13))||n>=127&&n<=159||n>=0xd800&&n<=0xdfff;
})?v:null;
export function collectScenarioPresentation(bundle,captured){
 const description=text(bundle.scenario.description,4000,true);
 // Native catalogue precedence, preserving the raw date for the native parser.
 const rawDate=bundle.data.game?.startDate||bundle.data.game?.gameDate;
 const startDate=typeof rawDate==='string'?text(rawDate.trim(),64):null;
 const d=bundle.assets.cover;let cover=null;
 if(d.mode!=='default'&&[undefined,'image/png','application/octet-stream'].includes(d.contentType)){
  const b=d.mode==='file'?captured.get(d.file):d.data.length<=4*Math.ceil(PRESENTATION_COVER_LIMIT/3)?Buffer.from(d.data,'base64'):null;
  if(b&&b.length>=24&&b.length<=PRESENTATION_COVER_LIMIT&&b.readUInt32BE(16)<=1024&&b.readUInt32BE(20)<=768){
   try{const p=inspectFlagPng(b);cover=Object.freeze({sha256:p.sha256,bytes:b.length,width:p.widthPx,height:p.heightPx,base64:b.toString('base64')});}
   catch{/* Unsupported/invalid preview is not a new admission decision. */}
  }
 }
 return Object.freeze({description,startDate,cover});
}
