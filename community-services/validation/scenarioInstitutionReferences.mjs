// E001 CP38: authored institution identity and membership diagnostics.
// Uses CP37's exact evidence classifier and shared occurrence budget.
// The native normalizer, not this diagnostic, owns effective institution state.
const fixedId=v=>typeof v==='string'&&v.length<=72&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(v);
export function inspectInstitutionReferences(world,{obj,own,valid,check,record,list,counter,limits,polity}){
 const ledger=record(world.institutions,limits.polities,'INVALID_REFERENCE_INSTITUTION_LEDGER');
 if(own(ledger,'byId'))check(obj(ledger.byId),'INVALID_REFERENCE_INSTITUTION_LEDGER');
 const rows=own(ledger,'byId')?record(ledger.byId,limits.polities,'INVALID_REFERENCE_INSTITUTION_LEDGER'):ledger;
 const identity=counter(),members=counter(),leaders=counter(),issues=counter(),candidateIds=new Map();
 let institutionRows=0;
 for(const [key,row] of Object.entries(rows)){
  if(rows===ledger&&['schemaVersion','ledgerVersion'].includes(key))continue;
  check(valid(key)&&obj(row),'INVALID_REFERENCE_INSTITUTION_RECORD');institutionRows++;
  const explicit=row.id!=null&&row.id!=='',raw=explicit?row.id:key;
  const location={institutionKey:key};
  const status=explicit&&typeof raw!=='string'?'invalid-institution-id':
   !fixedId(raw)?'normalization-dependent-institution-id':
   !explicit?'fallback-key-candidate':raw===key?'exact-fixed-point-key':'explicit-id-key-mismatch';
  identity.add(status,location,status!=='exact-fixed-point-key');
  if(fixedId(raw))candidateIds.set(raw,(candidateIds.get(raw)??0)+1);
  const seenMembers=new Set(),seenLeaders=new Set();
  for(const [index,member] of list(row.members,limits.rows,'INVALID_REFERENCE_INSTITUTION_MEMBERS').entries()){
   const loc={source:'institutions.members',...location,index};
   if(!obj(member)){issues.add('malformed-member-record',loc);polity(undefined,loc,{sink:members});continue;}
   // Same selection order as normalizeMember; inspect raw evidence, never
   // call native coercion or guess whether different declarations are aliases.
   const selected=member.polity||member.country||member.member;
   if([member.polity,member.country,member.member].some(v=>v&&v!==selected))issues.add('different-shadowed-member-declaration',loc);
   polity(selected,loc,{sink:members});
   if(!valid(selected))continue;
   if(seenMembers.has(selected))issues.add('duplicate-exact-member-token',loc);
   seenMembers.add(selected);
  }
  for(const [index,value] of list(row.leaders,limits.rows,'INVALID_REFERENCE_INSTITUTION_LEADERS').entries()){
   const loc={source:'institutions.leaders',...location,index};
   polity(value,loc,{sink:leaders});
   if(!valid(value))continue;
   if(seenLeaders.has(value))issues.add('duplicate-exact-leader-token',loc);
   seenLeaders.add(value);
   // Leadership can be independent of authored member rows. This is review
   // evidence, not an assertion that the native institution is invalid.
   if(!seenMembers.has(value))issues.add('leader-not-in-authored-member-list',loc);
  }
 }
 for(const [id,n] of candidateIds)if(n>1)identity.add('duplicate-fixed-point-id-candidate',{institutionId:id,occurrences:n});
 return Object.freeze({schema:'erafield-institution-reference-diagnostics/1',institutionRows,
  identities:identity.finish(),memberReferences:members.finish(),leaderReferences:leaders.finish(),membershipIssues:issues.finish(),
  effectiveMembershipVerified:false,normalizedIdentityVerified:false,nativeSemanticsVerified:false,admissionAllowed:false});
}
