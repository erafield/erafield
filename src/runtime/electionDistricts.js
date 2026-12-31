/*! erafield (district ballots and legislative allocation) - AGPL-3.0-or-later (see LICENSE). */
const count = x => Number.isSafeInteger(x) && x >= 0;
const positive = x => count(x) && x > 0;
const list = x => Array.isArray(x) ? x : [];
const text = x => typeof x === "string" ? x.trim() : "";
const total = (rows, field) => rows.reduce((sum,row) => sum + row[field],0);
const sortedVotes = rows => [...rows].sort((a,b) => b.votes-a.votes);
const unique = (rows,field) => rows.every(row => text(row?.[field]) && row[field] === text(row[field]))
  && new Set(rows.map(row => row[field])).size === rows.length;
const completeVotes = (rows,sum) => positive(sum) && rows.every(row => count(row.votes)) && total(rows,"votes") === sum;

export function electionDistrictsError(districts,partyIds,size) {
  if (!positive(size) || size > 2000 || !Array.isArray(districts) || districts.length !== size) {
    return "Supply one ballot per district, up to 2000 districts.";
  }
  if (!Array.isArray(partyIds) || !partyIds.length || partyIds.length*size > 100000
    || partyIds.some(id => !text(id) || text(id) !== id) || new Set(partyIds).size !== partyIds.length) {
    return "Use distinct parties and at most 100000 district and party combinations.";
  }
  if (!unique(districts,"id")) return "Each district needs a distinct identifier.";
  const roster = new Set(partyIds);
  let aggregate = 0;
  for (const district of districts) {
    const rows = list(district.results);
    if (rows.length > roster.size || !unique(rows,"partyId") || !completeVotes(rows,district.totalVotes)
      || rows.some(row => !roster.has(row.partyId) || row.support !== undefined || row.polling !== undefined
        || row.seats !== undefined) || district.complete === false || district.polling !== undefined
      || district.support !== undefined) {
      return "District votes must be complete, identify existing parties and reconcile to each district total.";
    }
    aggregate += district.totalVotes;
    if (!positive(aggregate)) return "The district vote total is too large.";
  }
  return "";
}

// Uniform changes in party strength retain each district's local distribution.
// Only parties on an existing ballot can gain votes there. Without a change
// keep the exact integer counts, even when the district result was a tie.
export function adjustElectionDistricts(districts,partyIds,multipliers,{unitsPerDistrict,twoRound=false}={}) {
  if (electionDistrictsError(districts,partyIds,districts?.length) || !(multipliers instanceof Map)
    || (unitsPerDistrict !== undefined && !positive(unitsPerDistrict))) return null;
  const sums = new Map(partyIds.map(id => [id,0]));
  for (const [id,value] of multipliers) {
    if (!sums.has(id) || !Number.isFinite(value) || value < 0) return null;
  }
  const returns = [];
  for (const district of districts) {
    const totalVotes = unitsPerDistrict ?? district.totalVotes;
    const shares = district.results.map(({partyId,votes}) => ({partyId,weight:votes*(multipliers.get(partyId) ?? 1)}));
    const weight = total(shares,"weight");
    if (!Number.isFinite(weight) || weight <= 0) return null;
    const quotas = shares.map(({partyId,weight:local}) => {
      const exact = weight === totalVotes ? local : (local/weight)*totalVotes;
      return {partyId,votes:Math.floor(exact),remainder:exact-Math.floor(exact)};
    });
    const extra = totalVotes-total(quotas,"votes");
    if (extra < 0 || extra > quotas.length) return null;
    const byRemainder = [...quotas].sort((a,b) => b.remainder-a.remainder || (a.partyId < b.partyId ? -1 : 1));
    for (let i=0; i<extra; i++) byRemainder[i].votes++;
    // Rounding must not choose a district winner on an exact tie.
    const top = shares.reduce((best,row) => Math.max(best,row.weight),0);
    const tied = shares.filter(row => row.weight === top).length > 1;
    const results = quotas.map(({partyId,votes}) => {
      sums.set(partyId,sums.get(partyId)+votes);
      return {partyId,votes};
    });
    if(twoRound){
      const [a,b,c]=[...shares].sort((a,b)=>b.weight-a.weight);
      if(a.weight<=weight/2 && b && c && b.weight===c.weight)return null;
    }
    if (tied) {
      const [first,second] = sortedVotes(results);
      if (first.votes !== second.votes) return null;
    }
    returns.push({id:district.id,totalVotes,results});
  }
  const results = [...sums].map(([partyId,votes]) => ({partyId,votes}));
  const totalVotes = total(results,"votes");
  return positive(totalVotes) ? {districts:returns,results,totalVotes} : null;
}

// Allocate the Hare quota with exact integer remainders. A tie across the
// last seat needs the real tie-break decision. Array order cannot settle it.
const proportional = (rows,seats,rules) => {
  const threshold = rules.thresholdPercent;
  if (!positive(seats) || typeof threshold !== "number" || threshold < 0 || threshold > 100
    || !count(Math.round(threshold * 100)) || Math.round(threshold * 100)/100 !== threshold) return null;
  const sum = BigInt(total(rows,"votes"));
  const qualified = rows.filter(row => row.votes && BigInt(row.votes)*10000n >= sum*BigInt(Math.round(threshold*100)));
  if (!qualified.length) return null;
  const awards = new Map(rows.map(row => [row.partyId,0]));
  if (rules.method === "largest-remainder") {
    const divisor = BigInt(total(qualified,"votes"));
    const remainders = [];
    let left = seats;
    for (const {partyId,votes} of qualified) {
      const numerator = BigInt(votes)*BigInt(seats);
      const whole = Number(numerator/divisor);
      awards.set(partyId,whole);
      left -= whole;
      remainders.push({partyId,remainder:numerator%divisor});
    }
    remainders.sort((a,b) => a.remainder === b.remainder ? 0 : a.remainder > b.remainder ? -1 : 1);
    if (left && remainders[left-1].remainder === remainders[left]?.remainder) return null;
    for (const {partyId} of remainders.slice(0,left)) awards.set(partyId,awards.get(partyId)+1);
  } else if (["dhondt","sainte-lague"].includes(rules.method)) {
    // Limit expensive divisor expansion for pathological imported rules.
    if (seats*qualified.length > 1000000) return null;
    const step = rules.method === "dhondt" ? 1n : 2n;
    for (let i=0; i<seats; i++) {
      let best, votes = 0n, divisor = 1n, tied = false;
      for (const row of qualified) {
        const d = step*BigInt(awards.get(row.partyId))+1n;
        const v = BigInt(row.votes);
        if (v*divisor > votes*d) {
          best = row.partyId;
          votes = v;
          divisor = d;
          tied = false;
        } else if (v*divisor === votes*d) tied = true;
      }
      if (tied && i === seats-1) return null;
      awards.set(best,awards.get(best)+1);
    }
  } else return null;
  return awards;
};

// One district, one seat. District returns and national list votes in a
// mixed system are different ballots and must never be added together.
const districtSeats = (rows,districts,size,mixed) => {
  if (electionDistrictsError(districts,rows.map(row => row.partyId),size)) return null;
  const awards = new Map(rows.map(row => [row.partyId,0]));
  const votes = new Map(awards);
  for (const district of districts) {
    const ballot = list(district.results);
    for (const row of ballot) {
      votes.set(row.partyId,votes.get(row.partyId)+row.votes);
    }
    const [first,second] = sortedVotes(ballot);
    if (first.votes === second?.votes) return null;
    awards.set(first.partyId,awards.get(first.partyId)+1);
  }
  if (!mixed && rows.some(row => row.votes !== votes.get(row.partyId))) return null;
  return awards;
};

export const computeSeats = (rows,proposal,seats,rules) => {
  if (!rules || !positive(seats) || !Array.isArray(rows) || !unique(rows,"partyId")
    || !completeVotes(rows,total(rows,"votes"))) return null;
  if (rules.system === "pr") return proportional(rows,seats,rules);
  if (!["mixed","fptp"].includes(rules.system)) return null;
  const mixed = rules.system === "mixed";
  const size = rules.districtCount ?? (mixed ? null : seats);
  if (mixed ? !(size < seats) : size !== seats) return null;
  const direct = districtSeats(rows,list(proposal?.districts),size,mixed);
  if (!direct || !mixed) return direct;
  if (!["parallel","compensatory"].includes(rules.mixedMode)) return null;
  const parallel = rules.mixedMode === "parallel";
  const allocated = proportional(rows,parallel ? seats-size : seats,rules);
  if (!allocated) return null;
  for (const [partyId,mandates] of direct) {
    if (parallel) allocated.set(partyId,allocated.get(partyId)+mandates);
    else if (allocated.get(partyId) < mandates) return null; // Unspecified overhang rule.
  }
  return allocated;
};

// A recorded first round must fit in the political ledger without truncation.
// Each district keeps its id and one integer per party. Leave room for the
// national results, the simulation explanation and any transfer instructions.
export function runoffSizeError(size, parties) {
  return !positive(size) || size>1024 || !positive(parties) || parties>256 ||
    size*(parties+2)+parties*8>13500
    ? "This two-round election exceeds the district or party limit for saved returns." : "";
}

// Opt-in scenario model only. One row per equally sized constituency, one
// column per party. Start with repeatable local variation and give previously
// represented parties a home district for each outgoing seat, scaled to the
// new chamber. Iterative proportional fitting restores the national shares.
// No geography or measured vote is inferred from the district labels.
export function estimateElectionDistricts(weighted,parties,size,identity) {
  if (runoffSizeError(size,weighted.length) || !unique(weighted,"id")) return null;
  const seats = new Map(parties.map(p=>[p.id,count(p.seats) ? p.seats : 0]));
  const inputs = [...weighted].sort((a,b)=>a.id<b.id ? -1 : 1);
  const sum = total(inputs,"weight");
  if (!(sum>0) || !Number.isFinite(sum) || inputs.some(x=>x.weight<0 || !seats.has(x.id))) return null;
  const targets = inputs.map(x=>size*x.weight/sum);
  const known = inputs.reduce((n,x)=>n+seats.get(x.id),0);
  const scale = size/Math.max(size,known);
  let edge=0;
  const bounds = inputs.map(x=>(edge+=seats.get(x.id)*scale));
  // These constants set dispersion for all scenarios. The stable stream is
  // independent of party insertion order, retries, jump length and provider.
  let state=2166136261;
  for (const c of identity) state=Math.imul(state^c.charCodeAt(0),16777619);
  const next=()=>{
    state=(Math.imul(state,1664525)+1013904223)>>>0;
    return (state+0.5)/4294967296;
  };
  const matrix=Array.from({length:size},(_,i)=>{
    const home=bounds.findIndex(bound=>bound>i+0.5);
    // Prior to balancing, half the local electorate backs the outgoing
    // representative and half follows national support. Adding a local
    // share, rather than multiplying national popularity, allows a small
    // regional party to remain competitive where it already held seats.
    return targets.map((share,j)=>(share+(j===home && share>0 ? size : 0))*Math.exp((next()-0.5)*2));
  });
  const normalize=()=>{
    const sums=targets.map(()=>0);
    for(const values of matrix){
      const combined=values.reduce((a,b)=>a+b,0);
      for(let j=0;j<values.length;j++) sums[j]+=(values[j]/=combined);
    }
    return sums;
  };
  for(let pass=0;pass<64;pass++){
    const sums=normalize();
    if(sums.every((v,j)=>Math.abs(v-targets[j])<=1e-8))break;
    if(pass===63)return null;
    const factors=sums.map((v,j)=>v ? targets[j]/v : 0);
    for(const values of matrix)for(let j=0;j<values.length;j++)values[j]*=factors[j];
  }
  const districts=matrix.map((values,i)=>{
    const results=inputs.map(({id},j)=>({partyId:id,votes:Math.round(values[j]*1000000)}));
    return {id:"estimate-"+(i+1),totalVotes:total(results,"votes"),results};
  });
  const results=inputs.map(({id},j)=>({partyId:id,votes:districts.reduce((n,d)=>n+d.results[j].votes,0)}));
  return {districts,results,totalVotes:total(results,"votes")};
}

// A final counts only voters in districts without an outright first-round
// majority. Keep the national popular vote on its first-round denominator.
// A specified share of an eliminated party's support can move to a remaining
// finalist. Unassigned support abstains. Never break ties by party order.
export function countDistrictRounds(rows,districts,size,transfers=[],final=false,alliances=[]) {
  const ids=rows.map(r=>r.partyId);
  if(runoffSizeError(size,ids.length) || !unique(rows,"partyId") ||
    electionDistrictsError(districts,ids,size))return null;
  const support=new Map(ids.map(id=>[id,0]));
  const awards=new Map(support);
  const preferences=new Map();
  if(!Array.isArray(transfers) || transfers.length>ids.length)return null;
  for(const entry of transfers){
    if(!entry || !support.has(entry.from) || !support.has(entry.to) || entry.from===entry.to ||
      preferences.has(entry.from) || !positive(entry.percent) || entry.percent>100)return null;
    preferences.set(entry.from,entry);
  }
  const groups=new Map();
  if(!Array.isArray(alliances) || alliances.length>ids.length)return null;
  for(const entry of alliances){
    if(!Array.isArray(entry) || entry.length!==3)return null;
    const [id,bloc,family]=entry;
    if(!support.has(id) || groups.has(id) || typeof bloc!=="boolean" || typeof family!=="string")return null;
    groups.set(id,{bloc,family});
  }
  const aligned=(id,other)=>{
    const x=groups.get(id), y=groups.get(other);
    return !!(x && y && ((x.bloc && y.bloc) || (x.family && x.family===y.family)));
  };
  let runoffs=0, reversals=0;
  for(const {totalVotes,results} of districts){
    for(const x of results)support.set(x.partyId,support.get(x.partyId)+x.votes);
    const [a,b,c]=sortedVotes(results);
    let winner=a;
    if(a.votes<=Math.floor(totalVotes/2)){
      if(!b || b.votes===c?.votes)return null;
      runoffs++;
      if(!final)continue;
      // Compare in hundredths of a vote without rounding individual flows.
      let left=100n*BigInt(a.votes),right=100n*BigInt(b.votes);
      for(const row of results){
        if(row===a || row===b)continue;
        const to=preferences.get(row.partyId);
        if(to){
          if(to.to===a.partyId)left+=BigInt(row.votes)*BigInt(to.percent);
          if(to.to===b.partyId)right+=BigInt(row.votes)*BigInt(to.percent);
        } else {
          // A single public alignment is weak evidence. Model half the
          // eliminated supporters moving. Ambiguous ties confer no bonus.
          const l=aligned(row.partyId,a.partyId),r=aligned(row.partyId,b.partyId);
          if(l && !r)left+=50n*BigInt(row.votes);
          if(r && !l)right+=50n*BigInt(row.votes);
        }
      }
      if(left===right)return null;
      if(right>left)winner=b;
      if(winner===b && b.votes<a.votes)reversals++;
    }
    awards.set(winner.partyId,awards.get(winner.partyId)+1);
  }
  if(rows.some(x=>x.votes!==support.get(x.partyId)))return null;
  return {awards,runoffs,reversals};
}

// Keep returns in the original party order, with no projected second-round
// totals. Missing candidates have zero votes and cannot become finalists.
export function districtVoteTable(rows,districts) {
  return districts.map(d=>{
    const counts=new Map(d.results.map(x=>[x.partyId,x.votes]));
    return [d.id,...rows.map(x=>counts.get(x.partyId) ?? 0)];
  });
}

export function readDistrictVoteTable(prior) {
  const rows=list(prior?.results), table=list(prior?.districtVotes);
  if(runoffSizeError(table.length,rows.length) || !unique(rows,"partyId") ||
      table.some(d=>!Array.isArray(d) || d.length!==rows.length+1 || !d.slice(1).every(count)))return null;
  return table.map(([id,...votes])=>({id,totalVotes:votes.reduce((a,b)=>a+b,0),
    results:rows.map((r,j)=>({partyId:r.partyId,votes:votes[j]}))}));
}
