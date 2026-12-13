// Pure desired-state planning only. No provider, network, credentials or grants.
// One action per plan; removal before addition. Do not grant execution until
// durable lease, fresh reads, rate-limit and ambiguous-effect handling exist.
const uuid=v=>typeof v==='string'&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const snow=v=>typeof v==='string'&&/^[1-9][0-9]{16,19}$/.test(v)&&!/[\r\n]/.test(v)&&BigInt(v)<=18446744073709551615n;
const counter=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(v)&&!/[\r\n]/.test(v)&&BigInt(v)<=9223372036854775807n;
const exact=(v,k)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const keys=['account_id','discord_subject','governance_revision','observation_sequence','desired_role'];
function validateTarget(t){
 if(!exact(t,keys)||!uuid(t.account_id)||!snow(t.discord_subject)||!counter(t.governance_revision)||!counter(t.observation_sequence)||!['none','moderator','administrator'].includes(t.desired_role))throw Error('INVALID_ROLE_TARGET');
}
function validateConfig(c){
 if(!exact(c,['guildId','moderatorRoleId','administratorRoleId'])||!Object.values(c).every(snow)||new Set(Object.values(c)).size!==3)throw Error('INVALID_MANAGED_ROLE_CONFIG');
}
function validateMember(m,c,t){
 if(!exact(m,['guildId','subject','present','roleIds'])||m.guildId!==c.guildId||m.subject!==t.discord_subject||typeof m.present!=='boolean'||!Array.isArray(m.roleIds)||m.roleIds.length>250||!m.roleIds.every(snow)||new Set(m.roleIds).size!==m.roleIds.length||(!m.present&&m.roleIds.length))throw Error('INVALID_MEMBER_OBSERVATION');
}
export function sameRoleTarget(a,b){
 validateTarget(a);validateTarget(b);
 return keys.every(k=>a[k]===b[k]);
}
export function planDiscordRoleReconciliation(target,member,config){
 validateTarget(target);validateConfig(config);validateMember(member,config,target);
 const wanted=target.desired_role==='moderator'?config.moderatorRoleId:target.desired_role==='administrator'?config.administratorRoleId:null;
 // Provider membership is evidence for *planning*, never erafield authority.
 if(!member.present)return {state:wanted?'membership-mismatch':'converged',operation:null};
 // Only the two explicitly managed IDs are ever touched. Unrelated roles
 // (including powerful guild roles) are outside this module's authority.
 for(const roleId of [config.administratorRoleId,config.moderatorRoleId]){
  if(roleId!==wanted&&member.roleIds.includes(roleId))return {state:'change-required',operation:{kind:'remove',guildId:config.guildId,subject:target.discord_subject,roleId}};
 }
 if(wanted&&!member.roleIds.includes(wanted))return {state:'change-required',operation:{kind:'add',guildId:config.guildId,subject:target.discord_subject,roleId:wanted}};
 return {state:'converged',operation:null};
}
// Caller must obtain fresh observations immediately before/after any future
// external request. Even this fence is not atomic across the provider boundary.
export function recheckDiscordRolePlan(original,fresh,member,config){
 if(!sameRoleTarget(original,fresh))return {state:'stale-target',operation:null};
 return planDiscordRoleReconciliation(fresh,member,config);
}
