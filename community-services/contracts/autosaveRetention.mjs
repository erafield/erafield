// erafield E001 — offline advisory retention planner, not deletion authority.
// Inputs must be complete, authoritative account snapshots, not request bodies.
// Never execute a plan directly; confirmation/policy and transactional recheck required.
export const CLOUD_QUOTA=50_000_000;
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const size=v=>Number.isSafeInteger(v)&&v>0&&v<=CLOUD_QUOTA;
function check(ok,code){if(!ok){const e=new Error(code);e.code=code;throw e;}}
const states=new Set(['pending','committed','queued','reclaimed']);
export function planAutosaveRetention({ownerId,campaignId,expectedHead,incomingBytes,chargedBytes,campaigns,revisions,recoveryCopies,retentionOptIn}){
  check(uuid(ownerId)&&uuid(campaignId)&&(expectedHead===null||uuid(expectedHead))&&size(incomingBytes)&&Number.isSafeInteger(chargedBytes)&&chargedBytes>=0&&chargedBytes<=CLOUD_QUOTA&&typeof retentionOptIn==='boolean','INVALID_RETENTION_INPUT');
  check(Array.isArray(campaigns)&&Array.isArray(revisions)&&Array.isArray(recoveryCopies)&&campaigns.length<=10000&&revisions.length<=10000&&recoveryCopies.length<=10000,'INVALID_RETENTION_SNAPSHOT');
  const cm=new Map(),rm=new Map(),copies=new Map();
  for(const c of campaigns){
    check(c&&c.ownerId===ownerId&&uuid(c.campaignId)&&!cm.has(c.campaignId)&&(c.headRevisionId===null||uuid(c.headRevisionId))&&typeof c.deleted==='boolean','INVALID_RETENTION_CAMPAIGN');
    cm.set(c.campaignId,c);
  }
  let charged=0;
  for(const r of revisions){
    check(r&&r.ownerId===ownerId&&cm.has(r.campaignId)&&uuid(r.revisionId)&&!rm.has(r.revisionId)&&
      (r.baseRevisionId===null||uuid(r.baseRevisionId))&&size(r.bytes)&&hash(r.sha256)&&states.has(r.state)&&typeof r.wasCommitted==='boolean'&&
      (r.state!=='committed'||r.wasCommitted)&&(r.state!=='pending'||!r.wasCommitted),'INVALID_RETENTION_REVISION');
    rm.set(r.revisionId,r);
    if(r.state!=='reclaimed')charged+=r.bytes;
  }
  check(charged===chargedBytes,'RETENTION_QUOTA_MISMATCH');
  for(const r of rm.values()){
    if(r.baseRevisionId!==null){
      const base=rm.get(r.baseRevisionId);
      check(base&&base.campaignId===r.campaignId&&base.wasCommitted,'INVALID_RETENTION_ANCESTRY');
    }
  }
  // Validate the entire graph, including abandoned branches and historical rows.
  const done=new Set();
  for(const r of rm.values()){
    const seen=new Set();let id=r.revisionId;
    while(id!==null&&!done.has(id)){
      check(!seen.has(id),'RETENTION_ANCESTRY_CYCLE');seen.add(id);id=rm.get(id).baseRevisionId;
    }
    for(const v of seen)done.add(v);
  }
  for(const c of cm.values()){
    if(c.headRevisionId!==null){
      const h=rm.get(c.headRevisionId);
      check(h&&h.campaignId===c.campaignId&&h.wasCommitted&&(c.deleted||h.state==='committed'),'INVALID_RETENTION_HEAD');
    }
  }
  // Recovery evidence is supplied by a future trusted local verifier. The
  // booleans alone are not proof, and a matching digest is not a native restore test.
  for(const copy of recoveryCopies){
    const r=copy&&rm.get(copy.revisionId);
    check(r&&copy.ownerId===ownerId&&copy.campaignId===r.campaignId&&!copies.has(copy.revisionId)&&
      size(copy.bytes)&&hash(copy.sha256)&&typeof copy.durableVerified==='boolean'&&typeof copy.restoreVerified==='boolean','INVALID_RECOVERY_EVIDENCE');
    copies.set(copy.revisionId,copy);
  }
  const c=cm.get(campaignId);
  check(c&&!c.deleted,'RETENTION_CAMPAIGN_UNAVAILABLE');
  const deficit=Math.max(0,charged+incomingBytes-CLOUD_QUOTA);
  const result=(status,ids=[],potential=0)=>Object.freeze({status,advisoryOnly:true,ownerId,campaignId,expectedHead,
    chargedBytes:charged,incomingBytes,deficitBytes:deficit,candidateRevisionIds:Object.freeze(ids),potentialReclaimBytes:potential,
    releasedBytes:0,requiresFreshCheck:true});
  if(c.headRevisionId!==expectedHead)return result('stale_head');
  if(deficit===0)return result('fits');
  if(!retentionOptIn)return result('retention_not_enabled');
  const chain=[];let id=c.headRevisionId;
  while(id!==null){const r=rm.get(id);chain.push(r);id=r.baseRevisionId;}
  const ancestry=new Set(chain.map(r=>r.revisionId));
  const members=revisions.filter(r=>r.campaignId===campaignId);
  // Conservative: ANY still-live off-head branch or pending/queued revision
  // blocks this campaign's advisory pruning. Resolution does not imply consent
  // to discard the other branch. Never touch another campaign to make space.
  if(members.some(r=>r.state==='pending'||r.state==='queued'||(r.state==='committed'&&!ancestry.has(r.revisionId))))return result('branch_or_transfer_protected');
  const live=chain.filter(r=>r.state==='committed');
  // Keep the head and its newest retained predecessor. Oldest safe ancestors
  // first; only exact, durable, independently restore-verified local copies.
  const chosen=[];let possible=0;
  for(const r of live.slice(2).reverse()){
    const copy=copies.get(r.revisionId);
    if(!copy||!copy.durableVerified||!copy.restoreVerified||copy.bytes!==r.bytes||copy.sha256!==r.sha256)continue;
    chosen.push(r.revisionId);possible+=r.bytes;
    if(possible>=deficit)return result('reclamation_candidate',chosen,possible);
  }
  // Do not partially reclaim if the planned upload still cannot fit.
  return result('quota_blocked');
}
