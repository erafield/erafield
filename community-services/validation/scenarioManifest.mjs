// erafield E001: offline structural manifest checks, not content/rights admission.
// Exact current native full bundle contract; legacy variants require a separate adapter.
import { visit } from 'jsonc-parser';
import { inspectJsonAssetContent,JSON_CONTENT_LIMITS } from './scenarioJsonContent.mjs';
export const MANIFEST_LIMITS=Object.freeze({
  manifestBytes:32_000_000, licenseBytes:65_536, depth:64, values:1_000_000
});
const DATA_KEYS=['actions','advisor','chat','events','game','prompts','world'];
const SLOTS=Object.freeze({
  cover:['binary','cover-image.bin'],
  cities:['binary','cities.pmtiles'], countries:['binary','countries.pmtiles'],
  regions:['binary','regions.pmtiles'],
  colors:['json','colors.json'], flags:['json','flags.json'],
  institutionLogos:['json','institution-logos.json','institutionLogos.json'],
  tags:['json','tags.json'], stats:['json','stats.json'],
  regionsGeojson:['json','regions.geojson'], citiesGeojson:['json','cities.geojson'],
  backgroundData:['json','background.json'], ownBasemapsData:['json','own-basemaps.json']
});
function fail(code){const e=new Error(code);e.code=code;throw e;}
function check(ok,code){if(!ok)fail(code);}
const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const objectOrArray=v=>v!==null&&typeof v==='object';
const own=(v,k)=>Object.hasOwn(v,k);
const text=(v,max)=>typeof v==='string'&&v.trim().length>0&&v.length<=max&&!/[\u0000-\u001f\u007f]/.test(v);
function utf8(bytes,max,code){
  check(bytes instanceof Uint8Array&&bytes.byteLength>0&&bytes.byteLength<=max,code);
  try{return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);}
  catch{fail('INVALID_UTF8');}
}
export function strictJson(bytes,max=MANIFEST_LIMITS.manifestBytes,code='MANIFEST_SIZE_LIMIT'){
  return parseBoundedJson(bytes,max,code,MANIFEST_LIMITS.values);
}
// Dedicated exact lifted region slot, not a general JSON cap increase.
export function strictLiftedRegionJson(bytes){return parseBoundedJson(bytes,JSON_CONTENT_LIMITS.regionBytes,'LIFTED_JSON_SIZE_LIMIT',JSON_CONTENT_LIMITS.regionValues);}
// Separate operator-pinned local stock catalog domain. Never used for ZIP
// manifests, lifted user assets, PMTiles metadata or uploaded JSON.
export const LOCAL_REGION_JSON_LIMITS=Object.freeze({bytes:64_000_000,values:12_000_000});
export function strictLocalRegionJson(bytes){
 return parseBoundedJson(bytes,LOCAL_REGION_JSON_LIMITS.bytes,'LOCAL_REGION_JSON_SIZE_LIMIT',LOCAL_REGION_JSON_LIMITS.values);
}
function parseBoundedJson(bytes,max,code,maxValues){
  const source=utf8(bytes,max,code);
  const stack=[];let count=0;
  const tick=()=>check(++count<=maxValues,'JSON_VALUE_LIMIT');
  const enter=frame=>{tick();check(stack.length<MANIFEST_LIMITS.depth,'JSON_DEPTH_LIMIT');stack.push(frame);};
  // Visitor catches duplicates (including escaped spellings), bounds recursion and
  // rejects ambiguous properties before ordinary JSON.parse materializes a tree.
  visit(source,{
    onObjectBegin:()=>{enter(new Set());},
    onArrayBegin:()=>{enter(null);},
    onObjectProperty:key=>{
      tick();const frame=stack.at(-1);
      check(frame instanceof Set,'INVALID_JSON');
      check(!frame.has(key),'DUPLICATE_JSON_KEY');
      check(!['__proto__','constructor','prototype'].includes(key),'UNSAFE_JSON_KEY');
      frame.add(key);
    },
    onObjectEnd:()=>{stack.pop();},onArrayEnd:()=>{stack.pop();},
    onLiteralValue:v=>{tick();check(typeof v!=='number'||Number.isFinite(v),'INVALID_JSON_NUMBER');},
    onError:()=>fail('INVALID_JSON')
  },{disallowComments:true,allowTrailingComma:false,allowEmptyContent:false});
  try{return JSON.parse(source);}catch{fail('INVALID_JSON');}
}
function validBase64(s){
  if(typeof s!=='string'||s.length===0||s.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/.test(s))return false;
  const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  if(s.endsWith('=='))return (alphabet.indexOf(s.at(-3))&15)===0;
  if(s.endsWith('='))return (alphabet.indexOf(s.at(-2))&3)===0;
  return true;
}
function fields(obj,allowed,code){
  check(record(obj)&&Object.keys(obj).every(k=>allowed.includes(k)),code);
}
function exactKeys(obj,keys,code){
  fields(obj,keys,code);check(keys.every(k=>own(obj,k)),code);
}

/** Internal structure layer. Only call with manifest and license bytes plus
 * inventory from the SAME fully verified immutable ZIP envelope. Not authority
 * to publish; does not parse lifted assets or resolve default dependencies.
 */
export function inspectScenarioManifest(manifestBytes,licenseBytes,entries,verifiedJsonPayloads){
  const b=strictJson(manifestBytes);
  const licenseText=utf8(licenseBytes,MANIFEST_LIMITS.licenseBytes,'LICENSE_SIZE_LIMIT');
  check(licenseText.trim().length>0&&!licenseText.includes('\u0000'),'INVALID_LICENSE_TEXT');
  fields(b,['schema','version','mode','exportedAt','scenario','data','assets','license'],'INVALID_BUNDLE_FIELDS');
  check(b.schema==='open-historia-scenario-bundle/2'&&b.version===2&&b.mode==='full','UNSUPPORTED_BUNDLE');
  check(record(b.scenario)&&text(b.scenario.id,256)&&text(b.scenario.name,512),'INVALID_SCENARIO_METADATA');
  if(own(b,'exportedAt'))check(text(b.exportedAt,128),'INVALID_SCENARIO_METADATA');
  check(record(b.license)&&text(b.license.id,128)&&text(b.license.name,512)&&text(b.license.url,2048),'INVALID_LICENSE_METADATA');
  exactKeys(b.data,DATA_KEYS,'INVALID_DATA_FIELDS');
  for(const key of DATA_KEYS)check(objectOrArray(b.data[key]),'INVALID_DATA_FIELDS');
  exactKeys(b.assets,Object.keys(SLOTS),'INVALID_ASSET_SLOTS');
  const index=new Map(entries.map(e=>[e.name,e]));
  const referenced=new Set(['scenario.json','LICENSE.txt']);
  let defaults=0,embedded=0,files=0;
  for(const [key,[type,...names]] of Object.entries(SLOTS)){
    const d=b.assets[key];
    fields(d,['mode','fileName','contentType','data','encoding','file','format'],'INVALID_ASSET_DESCRIPTOR');
    check(names.includes(d.fileName),'INVALID_ASSET_FILENAME');
    if(own(d,'contentType'))check(text(d.contentType,128),'INVALID_ASSET_DESCRIPTOR');
    if(d.mode==='default'){
      check(!['data','encoding','file','format'].some(k=>own(d,k)),'INVALID_ASSET_DESCRIPTOR');
      defaults++;continue;
    }
    if(d.mode==='embedded'){
      check(!own(d,'file')&&!own(d,'format')&&own(d,'data'),'INVALID_ASSET_DESCRIPTOR');
      if(type==='binary')check(d.encoding==='base64'&&validBase64(d.data),'INVALID_EMBEDDED_ASSET');
      else check(!own(d,'encoding')&&objectOrArray(d.data),'INVALID_EMBEDDED_ASSET');
      embedded++;continue;
    }
    check(d.mode==='file','UNSUPPORTED_ASSET_MODE');
    check(!own(d,'data')&&!own(d,'encoding'),'INVALID_ASSET_DESCRIPTOR');
    check(d.format===(type==='binary'?'base64':'json'),'INVALID_ASSET_FORMAT');
    check(d.file===`assets/${d.fileName}`||d.file===`assets/${key}/${d.fileName}`,'INVALID_ASSET_REFERENCE');
    const target=index.get(d.file);
    check(target&&target.decodedBytes>0,'MISSING_ASSET_REFERENCE');
    check(!referenced.has(d.file),'DUPLICATE_ASSET_REFERENCE');
    referenced.add(d.file);files++;
  }
  check(entries.every(e=>referenced.has(e.name)),'UNREFERENCED_ARCHIVE_ENTRY');
  const jsonContent=verifiedJsonPayloads?inspectJsonAssetContent(b,verifiedJsonPayloads,strictJson,validBase64,strictLiftedRegionJson):undefined;
  return Object.freeze({schema:b.schema,version:b.version,mode:b.mode,
    assetCounts:Object.freeze({defaults,embedded,files}),...(jsonContent?{jsonContent}:{})});
}
