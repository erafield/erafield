// Provider-independent, explicit one-event dispatcher. No network client,
// URL, credential lookup, background loop or provider activation.
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const uuid=v=>typeof v==='string'&&v.length===36&&UUID.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const snow=v=>typeof v==='string'&&/^[1-9][0-9]{16,19}$/.test(v)&&!/[^0-9]/.test(v)&&v.length<=20&&BigInt(v)<=18446744073709551615n;
const channels=['moderation-logs','staff-logs','publication-logs','editorial-logs'];
const exact=(o,keys)=>o!==null&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
function allowed(p){
 const content=['scenario','flag','flag-pack'].includes(p.target_kind);
 switch(p.event_kind){
 case 'content-decision':return content&&p.channel_key==='moderation-logs'&&['dismiss','unlist'].includes(p.action);
 case 'account-governance':return p.target_kind==='account'&&(
  (p.channel_key==='staff-logs'&&['appoint_moderator','revoke_moderator'].includes(p.action))||
  (p.channel_key==='moderation-logs'&&['restrict_publishing','lift_publishing','ban'].includes(p.action)));
 case 'appeal-review':return content&&p.channel_key==='moderation-logs'&&['uphold','recommend_reinstatement'].includes(p.action);
 case 'content-reinstatement':return content&&p.channel_key==='moderation-logs'&&p.action==='reinstated';
 case 'sanction-appeal-review':return p.target_kind==='account'&&p.channel_key==='moderation-logs'&&['ban:uphold','ban:reverse','restrict_publishing:uphold','restrict_publishing:reverse'].includes(p.action);
 case 'scenario-publication':return p.target_kind==='scenario'&&p.channel_key==='publication-logs'&&['new','update'].includes(p.action);
 case 'flag-publication':return p.target_kind==='flag'&&p.channel_key==='publication-logs'&&p.action==='new';
 case 'flag-pack-publication':return p.target_kind==='flag-pack'&&p.channel_key==='publication-logs'&&['new','update','withdrawn'].includes(p.action);
 case 'featured-editorial':return p.target_kind==='scenario'&&p.channel_key==='editorial-logs'&&['scheduled','cancelled'].includes(p.action);
 case 'flag-context-review':return p.target_kind==='scenario'&&p.channel_key==='editorial-logs'&&['approved','rejected','disabled'].includes(p.action);
 default:return false;
 }
}
export function buildAuditMessage(p){
 if(!exact(p,['event_id','channel_key','event_kind','target_kind','target_id','version_id','action','recorded_at'])||
 !uuid(p.event_id)||!uuid(p.target_id)||(['scenario','flag-pack'].includes(p.target_kind)?!uuid(p.version_id):p.version_id!==null)||!allowed(p))throw Error('INVALID_AUDIT_PROJECTION');
 const time=p.recorded_at instanceof Date?p.recorded_at:typeof p.recorded_at==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/.test(p.recorded_at)?new Date(p.recorded_at):null;
 if(!time||!Number.isFinite(time.getTime()))throw Error('INVALID_AUDIT_TIMESTAMP');
 return {content:['erafield community audit',p.event_kind+' / '+p.action,'Target: '+p.target_kind+' '+p.target_id,...(p.version_id?['Version: '+p.version_id]:[]),'Event: '+p.event_id,'Recorded: '+time.toISOString()].join('\n'),allowed_mentions:{parse:[]}};
}
const result=(outcome,messageId=null,retrySeconds=null)=>({outcome,messageId,retrySeconds});
/** Transport returns a bounded, normalized response: status, id/channelId
 * for confirmed message, retryAfterSeconds for 429. Never raw response bodies.
 * 429 is the only automatically retryable provider response in this candidate.
 */
export function classifyAuditResponse(response,expectedChannel){
 if(!response||!snow(expectedChannel)||!Number.isInteger(response.status))return result('uncertain');
 if(response.status===200&&snow(response.id)&&response.channelId===expectedChannel)return result('delivered',response.id);
 if(response.status===429){
  const n=response.retryAfterSeconds;
  if(typeof n==='number'&&Number.isFinite(n)&&n>0&&n<=86400)return result('retryable',null,Math.ceil(n));
  return result('uncertain');
 }
 if([400,401,403,404,405,413,415,422].includes(response.status))return result('permanent_failure');
 return result('uncertain'); // timeout, 5xx, redirect, missing/wrong confirmation
}
function validateRoutes(routes){
 if(!exact(routes,channels)||!channels.every(k=>snow(routes[k]))||new Set(Object.values(routes)).size!==channels.length)throw Error('INVALID_AUDIT_ROUTES');
 return Object.freeze({...routes});
}
/** All methods use trusted, server-side repository and injected transport.
 * Never grant old claim/finish functions to this worker. read must revalidate
 * gate/lease. Send must enforce approved provider endpoint/ACL, wait=true,
 * no redirects, bounded response, no raw secret/error logs and AbortSignal.
 * Actual network transport deliberately absent.
 */
export function createAuditDispatcher({repository,send,routes,timeoutMs=10000}){
 const config=validateRoutes(routes);
 if(!repository||!['claim','read','finish'].every(k=>typeof repository[k]==='function')||typeof send!=='function'||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>30000)throw Error('INVALID_DISPATCH_ADAPTER');
 let running=false,halted=false;
 return async function dispatchOne(){
  if(halted)throw Error('DISPATCH_REVIEW_REQUIRED');
  if(running)throw Error('DISPATCH_ALREADY_RUNNING');
  running=true;
  try{
   const lease=await repository.claim();
   if(!lease)return {state:'idle'};
   if(!uuid(lease.event_id)||!uuid(lease.lease_id))throw Error('INVALID_DISPATCH_LEASE');
   let outcome=result('uncertain');
   try{
    const p=await repository.read(lease.event_id,lease.lease_id);
    if(p.event_id!==lease.event_id)throw Error('AUDIT_EVENT_MISMATCH');
    const body=buildAuditMessage(p),channelId=config[p.channel_key];
    const expires=new Date(lease.lease_until).getTime();
    if(!Number.isFinite(expires)||expires<=Date.now()+timeoutMs+1000)throw Error('INSUFFICIENT_LEASE_TIME');
    const controller=new AbortController();
    let timer;
    try{
     const response=await Promise.race([
      Promise.resolve().then(()=>send({channelKey:p.channel_key,channelId,body,wait:true,signal:controller.signal})),
      new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('DISPATCH_TIMEOUT'));},timeoutMs);})
     ]);
     outcome=classifyAuditResponse(response,channelId);
    }finally{clearTimeout(timer);}
   }catch{outcome=result('uncertain');} // no raw user/provider errors or blind resend
   try{
    const ack=await repository.finish(lease.event_id,lease.lease_id,outcome.outcome,outcome.messageId,outcome.retrySeconds);
    if(ack!==outcome.outcome)throw Error('MISMATCH');
   }catch{halted=true;throw Error('DISPATCH_ACK_UNCONFIRMED');}
   return {state:outcome.outcome,eventId:lease.event_id,retrySeconds:outcome.retrySeconds};
  }finally{running=false;}
 };
}
