// File recognition and safe bounded JSON; no map or licence certification.
import {strictJson} from './scenarioManifest.mjs';
const obj=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const check=(v,code)=>{if(!v)throw Object.assign(Error(code),{code});};
export const parseOrdinaryScenarioJson=(bytes,max=96_000_000)=>strictJson(bytes,Math.min(max,96_000_000));
export function assertOrdinaryScenarioBundle(b,entries=null){
 check(obj(b)&&typeof b.schema==='string'&&/^[a-z][a-z0-9-]*-scenario-bundle(?:\/2)?$/.test(b.schema)&&obj(b.scenario)&&obj(b.data)&&(b.assets===undefined||obj(b.assets)),'UNSUPPORTED_SCENARIO_BUNDLE');
 const files=new Set((entries??[]).map(e=>e.name)),formats=new Map();
 for(const d of Object.values(b.assets??{}))if(d?.mode==='file'){
  check(typeof d.file==='string'&&files.has(d.file)&&!['scenario.json','LICENSE.txt'].includes(d.file)&&['base64','text','json'].includes(d.format)&&(!formats.has(d.file)||formats.get(d.file)===d.format),'INVALID_SCENARIO_ASSET_REFERENCE');
  formats.set(d.file,d.format);
 }
 return b;
}
