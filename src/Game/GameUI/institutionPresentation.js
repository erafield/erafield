/*! erafield | Read-only campaign presentation. AGPL-3.0-or-later. */
const key = s=>String(s??"").trim().toLowerCase();

// Only the scenario supplies names. Commands always receive the original polity.
export function describeCountry(polity,record){
  const name=String(record?.name||polity).trim();
  const aliases=(Array.isArray(record?.aliases)?record.aliases:[]).filter(s=>typeof s==="string"&&s.trim());
  const short=String(record?.shortName||"").trim() || aliases.find(alias=>{
    const term=key(alias),full=key(name);
    if(term.length<4||term.length>=full.length)return false;
    // Search aliases include fragments such as "America" and "Bosnia".
    return full===term+" republic"||(/^(?:[\w-]+ )?(?:republic|kingdom|duchy|principality|state|commonwealth) of /.test(full)&&full.endsWith(" of "+term))||
      full.startsWith(term+" of ")||full===term+" federation";
  }) || name;
  return {name,short,search:[polity,name,short,...aliases].map(key)};
}
export function otherBusiness(model){
  const votes=new Set(model.votingAttention.map(row=>JSON.stringify([row.institutionId,"proposal:"+row.proposalId])));
  return model.ownAgenda.filter(item=>item.status!=="formal"||!votes.has(JSON.stringify([item.institutionId,item.issueRef])));
}
export function groupedMembership(members=[]){
  const counts=new Map();
  for(const row of members){
    const status=key(row.status)||"member";
    counts.set(status,(counts.get(status)||0)+1);
  }
  return ["member",...[...counts.keys()].filter(k=>k!=="member")].map(status=>{
    const n=counts.get(status)||0;
    return n+" "+status+(n===1||status==="suspended"?"":"s");
  }).join(" · ");
}
export function ballotOptions(proposal){
  const automatic=proposal.playerCanVeto && proposal.decisionRule?.negativeVoteIsVeto;
  return [["yes","Yes"],["no",automatic?"No (veto)":"No"],["abstain","Abstain"],
    ...(proposal.playerCanVeto&&!automatic?[["veto","Veto"]]:[])];
}
