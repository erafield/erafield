// Private trusted adapter input; never serve this projection on a client route.
import {inspectNativeReferences,REFERENCE_LIMITS} from './scenarioNativeReferences.mjs';
export const NATIVE_PROBE_LIMITS=Object.freeze({uniqueDomainTokens:4096,identityWork:2_000_000,projectionBytes:8_000_000,sourceBytes:256_000});
const check=(v,code)=>{if(!v)throw Object.assign(Error(code),{code});};
const obj=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const token=v=>typeof v==='string'&&v.length<=REFERENCE_LIMITS.tokenLength&&!/[\x00-\x1f\x7f-\x9f]/.test(v);
const sources=Object.freeze({'geometry.owner':'owner-canonicalization','geometry.country':'owner-canonicalization','geometry.claimants':'owner-canonicalization',
 regionOwnershipOverrides:'owner-canonicalization',regionSovereigntyOverrides:'owner-canonicalization',regionClaimants:'owner-canonicalization',
 ownerCodes:'owner-canonicalization','game.country':'scripted-seat-probe','institutions.members':'strict-institution-polity-probe','institutions.leaders':'strict-institution-polity-probe'});
export function collectNativeResolverInput(bundle,payloads,parseJson){
 const groups=new Map();let unique=0;
 const diagnostics=inspectNativeReferences(bundle,payloads,parseJson,{includeInstitutions:true,observePolity(value,location,status){
  const domain=location.source,policy=sources[domain];check(typeof policy==='string','UNKNOWN_NATIVE_PROBE_DOMAIN');
  const g=groups.get(domain)??{domain,policy,tokens:new Map(),empty:0,invalid:0};
  groups.set(domain,g);
  if(status==='empty'){g.empty++;return;}if(status==='invalid'){g.invalid++;return;}
  if(!g.tokens.has(value))check(++unique<=NATIVE_PROBE_LIMITS.uniqueDomainTokens,'NATIVE_PROBE_DISTINCT_LIMIT');
  g.tokens.set(value,(g.tokens.get(value)??0)+1);
 }});
 const expected=diagnostics.polityReferences.total+diagnostics.institutionReferences.memberReferences.total+diagnostics.institutionReferences.leaderReferences.total;
 const observed=[...groups.values()].reduce((n,g)=>n+g.empty+g.invalid+[...g.tokens.values()].reduce((a,b)=>a+b,0),0);
 check(observed===expected,'NATIVE_PROBE_OCCURRENCE_MISMATCH');
 const w=bundle.data.world,polities=Object.create(null),owners=Object.create(null);
 let terms=0;
 const text=v=>{check(token(v),'INVALID_NATIVE_PROBE_WORLD');return v;};
 const arr=v=>{check(Array.isArray(v),'INVALID_NATIVE_PROBE_WORLD');terms+=v.length;check(terms<=REFERENCE_LIMITS.identityTerms,'NATIVE_PROBE_TERM_LIMIT');return v.map(text);};
 for(const [key,row] of Object.entries(w.polityOverrides??{})){
  const p={};for(const field of ['code','name','status'])if(row[field]!=null)p[field]=text(row[field]);
  for(const field of ['aliases','formerNames'])if(row[field]!=null)p[field]=arr(row[field]);
  if(row.mapRefs!=null){
   check(obj(row.mapRefs),'INVALID_NATIVE_PROBE_WORLD');
   if(row.mapRefs.gadm0!=null)p.mapRefs={gadm0:arr(row.mapRefs.gadm0)};
  }
  polities[key]=p;
 }
 for(const [key,value] of Object.entries(w.regionOwnershipOverrides??{}))owners[text(key)]=text(value);
 const ownerCodes=(w.ownerCodes??[]).map(text);
 check(w.customRegions==null||typeof w.customRegions==='boolean','INVALID_NATIVE_PROBE_WORLD');
 const nonOwnerUnique=[...groups.values()].filter(g=>g.policy!=='owner-canonicalization').reduce((n,g)=>n+g.tokens.size,0);
 check(Math.max(1,diagnostics.polityRows)*nonOwnerUnique<=NATIVE_PROBE_LIMITS.identityWork,'NATIVE_PROBE_IDENTITY_WORK_LIMIT');
 const input={world:{polityOverrides:polities,regionOwnershipOverrides:owners,ownerCodes,customRegions:w.customRegions??false},
  groups:[...groups.values()].sort((a,b)=>a.domain<b.domain?-1:a.domain>b.domain?1:0).map(g=>({...g,tokens:[...g.tokens].sort(([a],[b])=>a<b?-1:a>b?1:0)}))};
 const json=JSON.stringify(input);check(Buffer.byteLength(json)<=NATIVE_PROBE_LIMITS.projectionBytes,'NATIVE_PROBE_INPUT_LIMIT');
 return {diagnostics,projectionJson:json};
}
