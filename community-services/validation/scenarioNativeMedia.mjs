// E001 CP36: inspect authored native media declarations, not resolved rendering.
// The caller owns the same verified ZIP snapshot and aggregate media budgets.
const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const own=(v,k)=>Object.hasOwn(v,k);
const check=(v,code)=>{if(!v)throw Object.assign(Error(code),{code});};
export const NATIVE_MEDIA_LIMITS=Object.freeze({rows:10_000});
const ledger=(v,code)=>{
 if(v==null)return {};
 check(record(v)&&Object.keys(v).length<=NATIVE_MEDIA_LIMITS.rows,code);return v;
};
const stringDeclaration=(row,field)=>{
 const v=row[field];if(v==null||v==='')return null;
 check(typeof v==='string','INVALID_NATIVE_MEDIA_DECLARATION');
 return v.trim()?v:null;
};
export function inspectNativeMediaDeclarations(world,{keyOK,dataImage,addReference,assetReceipts,flagKeys}){
 const polities=ledger(world.polityOverrides,'INVALID_NATIVE_POLITY_LEDGER');
 const institutions=ledger(world.institutions,'INVALID_NATIVE_INSTITUTION_LEDGER');
 if(own(institutions,'byId'))check(record(institutions.byId),'INVALID_NATIVE_INSTITUTION_LEDGER');
 const rows=own(institutions,'byId')?ledger(institutions.byId,'INVALID_NATIVE_INSTITUTION_LEDGER'):institutions;
 const start=assetReceipts.length;
 let institutionRows=0;
 for(const [key,row] of Object.entries(polities)){
  check(keyOK(key)&&record(row),'INVALID_NATIVE_POLITY_RECORD');
  const flag=stringDeclaration(row,'flag');
  if(flag!==null)dataImage('nativePolity.flag',key,flag);
 }
 for(const [key,row] of Object.entries(rows)){
  if(rows===institutions&&['schemaVersion','ledgerVersion'].includes(key))continue;
  check(keyOK(key)&&record(row),'INVALID_NATIVE_INSTITUTION_RECORD');institutionRows++;
  // Inspect every authored field, including shadowed values; never choose a
  // winning URL or normalize a legacy identity on behalf of the runtime.
  for(const field of ['logoUrl','logo','emblemUrl','emblem']){
   const value=stringDeclaration(row,field);
   if(value!==null)dataImage('nativeInstitution.'+field,key,value);
  }
  check(row.logoAsset==null||typeof row.logoAsset==='boolean','INVALID_NATIVE_MEDIA_DECLARATION');
  if(row.logoAsset===true){
   const canonical=typeof row.id==='string'&&row.id===key&&key.length<=72&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(key);
   const asset=canonical?assetReceipts.find(r=>r.slot==='institutionLogos'&&r.key===key):null;
   const verified=asset?.status==='static-png-verified';
   addReference({slot:'nativeInstitution.logoAsset',key,status:!canonical?'unresolved-institution-identity':verified?'linked-static-png-bytes':'unresolved-institution-logo-asset',...(verified?{sha256:asset.sha256,bytes:asset.bytes}:{})});
  }
  const badge=stringDeclaration(row,'badgeKey'),short=stringDeclaration(row,'shortName');
  if(badge!==null||short!==null)addReference({slot:'nativeInstitution.'+(badge!==null?'badgeKey':'shortName'),key,status:'unresolved-badge-candidate'});
 }
 // Native custom flag lookup folds case; exact package keys can collide.
 // Record ambiguous declarations without selecting a last-writer winner.
 const groups=new Map();
 for(const key of flagKeys){const folded=key.toLowerCase();const keys=groups.get(folded)??[];keys.push(key);groups.set(folded,keys);}
 const collisions=Object.freeze([...groups.values()].filter(keys=>keys.length>1).map(keys=>Object.freeze([...keys].sort())));
 return Object.freeze({schema:'erafield-native-media-declarations/1',polityRows:Object.keys(polities).length,institutionRows,
  declarations:assetReceipts.length-start,flagKeyCollisions:collisions,stockFlagFallbacksInspected:false,
  effectiveResolutionVerified:false,nativeSemanticsVerified:false,admissionAllowed:false});
}
