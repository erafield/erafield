// E001: exact authored references, not a second native polity/region resolver.
// Called only with the same CRC-verified bundle and verified JSON payloads.
import {inspectInstitutionReferences} from './scenarioInstitutionReferences.mjs';
const obj=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const own=(o,k)=>Object.hasOwn(o,k);
const check=(v,code)=>{if(!v)throw Object.assign(Error(code),{code});};
export const REFERENCE_LIMITS=Object.freeze({polities:10_000,rows:100_000,occurrences:250_000,identityTerms:50_000,samples:64,tokenLength:256});
const valid=v=>typeof v==='string'&&v.length>0&&v.length<=REFERENCE_LIMITS.tokenLength&&v.trim()===v&&!/[\x00-\x1f\x7f-\x9f]/.test(v);
function record(v,max,code){
 if(v==null)return {};
 check(obj(v)&&Object.keys(v).length<=max,code);return v;
}
function list(v,max,code){
 if(v==null)return [];
 check(Array.isArray(v)&&v.length<=max,code);return v;
}
// Keep only counts and bounded review locations. Never echo reference payloads.
function counter(){
 const counts=Object.create(null),samples=[];let total=0,problems=0;
 return {
  add(status,location,problem=true){
   counts[status]=(counts[status]??0)+1;total++;
   if(problem){problems++;if(samples.length<REFERENCE_LIMITS.samples)samples.push(Object.freeze({status,...location}));}
  },
  finish(){return Object.freeze({total,counts:Object.freeze({...counts}),samples:Object.freeze(samples),
   samplesTruncated:problems>samples.length});}
 };
}
export function inspectNativeReferences(bundle,payloads,parseJson,{includeInstitutions=false,observePolity}={}){
 const w=bundle.data.world;
 const polities=record(w.polityOverrides,REFERENCE_LIMITS.polities,'INVALID_REFERENCE_POLITY_LEDGER');
 const codes=list(w.ownerCodes,REFERENCE_LIMITS.rows,'INVALID_REFERENCE_OWNER_CODES');
 const declared=new Set(),terms=new Map(),ownerCodes=new Set();
 let termsSeen=0,occurrences=0;
 const identities=counter(),regions=counter(),polityRefs=counter(),regionRefs=counter();
 const charge=()=>check(++occurrences<=REFERENCE_LIMITS.occurrences,'NATIVE_REFERENCE_LIMIT');
 const addTerm=(key,value)=>{
  check(++termsSeen<=REFERENCE_LIMITS.identityTerms,'NATIVE_IDENTITY_TERM_LIMIT');
  if(!valid(value)){identities.add('invalid-identity-term',{key});return;}
  const keys=terms.get(value)??new Set();keys.add(key);terms.set(value,keys);
 };
 for(const [key,row] of Object.entries(polities)){
  check(valid(key)&&obj(row),'INVALID_REFERENCE_POLITY_RECORD');
  declared.add(key);addTerm(key,key);
  for(const field of ['code','name'])if(row[field]!=null&&row[field]!=='')addTerm(key,row[field]);
  for(const field of ['aliases','formerNames'])for(const value of list(row[field],REFERENCE_LIMITS.identityTerms,'INVALID_REFERENCE_IDENTITY_LIST'))addTerm(key,value);
 }
 for(const v of codes)if(valid(v))ownerCodes.add(v);
 for(const [token,keys] of terms)if(keys.size>1)identities.add('shared-exact-identity-term',{candidateCount:keys.size,tokenLength:token.length});
 const polity=(value,location,{empty=false,sink=polityRefs}={})=>{
  charge();
  if(empty&&value===''){observePolity?.(value,location,'empty');sink.add('explicit-empty',location,false);return;}
  if(!valid(value)){observePolity?.(undefined,location,'invalid');sink.add('invalid-token',location);return;}
  observePolity?.(value,location,'valid');
  const candidates=terms.get(value);
  let status;
  if(declared.has(value))status=candidates.size>1?'exact-key-with-other-candidates':'exact-declared-key';
  else if(candidates?.size>1)status='multiple-exact-declaration-candidates';
  else if(candidates?.size===1)status='exact-declared-name-candidate';
  else if(ownerCodes.has(value))status='exact-owner-code-only';
  else status='requires-native-resolution';
  sink.add(status,location,!['exact-declared-key','exact-owner-code-only'].includes(status));
 };
 const d=bundle.assets.regionsGeojson;
 const geometry=d.mode==='default'?null:d.mode==='embedded'?d.data:parseJson(payloads.get(d.file));
 const ids=new Map(),features=geometry?.features??[];
 check(features.length<=REFERENCE_LIMITS.rows,'NATIVE_REGION_ROW_LIMIT');
 // Native server/regionFacts.js precedence: properties.id, GID_1, gid_1,
 // HASC_1, feature.id. No fallback on explicit empty; no coercing objects.
 const idText=v=>typeof v==='number'&&Number.isSafeInteger(v)?String(v):v;
 const readId=f=>{
  const p=f.properties??{},values=[p.id,p.GID_1,p.gid_1,p.HASC_1,f.id].filter(v=>v!=null);
  return {id:idText(values[0]),alternates:values.slice(1).map(idText)};
 };
 for(const [i,f] of features.entries()){
  const {id,alternates}=readId(f),location={feature:i};
  if(!valid(id)){regions.add('missing-or-invalid-region-id',location);continue;}
  ids.set(id,(ids.get(id)??0)+1);
  if(alternates.some(v=>!valid(v)||v!==id))regions.add('conflicting-region-id-fields',location);
 }
 for(const [id,n] of ids)if(n>1)regions.add('duplicate-region-id',{regionId:id,occurrences:n});
 const region=(value,location)=>{
  charge();
  const id=idText(value);
  const status=!valid(id)?'invalid-region-reference':geometry===null?'catalog-not-in-package':!ids.has(id)?'not-in-package-catalog':ids.get(id)>1?'ambiguous-package-region':'exact-package-region';
  regionRefs.add(status,location,status!=='exact-package-region');
 };
 for(const [i,f] of features.entries()){
  const p=f.properties??{},loc={feature:i};
  // Explicit empty owner is a valid unowned seed. Geographic country is only
  // a fallback when owner is absent; gid0/GID_0 is provenance, not polity.
  if(own(p,'owner'))polity(p.owner??'',{source:'geometry.owner',...loc},{empty:true});
  else if(own(p,'country'))polity(p.country,{source:'geometry.country',...loc},{empty:true});
  for(const [index,v] of list(p.claimants,REFERENCE_LIMITS.rows,'INVALID_REFERENCE_CLAIMANT_LIST').entries())polity(v,{source:'geometry.claimants',...loc,index});
  for(const [index,v] of list(p.adjacencies,REFERENCE_LIMITS.rows,'INVALID_REFERENCE_ADJACENCY_LIST').entries())region(v,{source:'geometry.adjacencies',...loc,index});
 }
 for(const source of ['regionOwnershipOverrides','regionSovereigntyOverrides','regionClaimants']){
  for(const [key,value] of Object.entries(record(w[source],REFERENCE_LIMITS.rows,'INVALID_REFERENCE_REGION_LEDGER'))){
   region(key,{source,key});
   if(source==='regionClaimants'){
    for(const [index,v] of list(value,REFERENCE_LIMITS.rows,'INVALID_REFERENCE_CLAIMANT_LIST').entries())polity(v,{source,key,index});
   }else polity(value,{source,key},{empty:source==='regionOwnershipOverrides'});
  }
 }
 for(const [index,v] of list(w.settledRegionClaims,REFERENCE_LIMITS.rows,'INVALID_REFERENCE_SETTLED_LIST').entries())region(v,{source:'settledRegionClaims',index});
 for(const [index,v] of codes.entries())polity(v,{source:'ownerCodes',index});
 if(own(bundle.data.game,'country'))polity(bundle.data.game.country,{source:'game.country'},{empty:true});
 const institutionReferences=includeInstitutions?inspectInstitutionReferences(w,{obj,own,valid,check,record,list,counter,limits:REFERENCE_LIMITS,polity}):undefined;
 return Object.freeze({schema:includeInstitutions?'erafield-scenario-native-references/2':'erafield-scenario-native-references/1',polityRows:declared.size,identityTerms:termsSeen,...(institutionReferences?{institutionReferences}:{}),
  packageRegionCatalog:geometry===null?'absent':'authored',packageRegionFeatures:features.length,distinctPackageRegionIds:ids.size,
  identities:identities.finish(),regionIdentities:regions.finish(),polityReferences:polityRefs.finish(),regionReferences:regionRefs.finish(),
  occurrences,stockCatalogInspected:false,nativeResolverExecuted:false,nativeSemanticsVerified:false,admissionAllowed:false});
}
