import test from 'node:test';
import assert from 'node:assert/strict';
import { authorize } from '../contracts/authorization.mjs';
const a='10000000-0000-4000-8000-000000000001',b='10000000-0000-4000-8000-000000000002',s='20000000-0000-4000-8000-000000000001';
const principal=(overrides={})=>({accountId:a,role:'player',emailVerified:true,sessionCurrent:true,profileComplete:true,mfaSatisfied:false,discordMembershipCurrent:false,publishingRestricted:false,status:'active',...overrides});
const target={kind:'scenario',ownerId:a,scenarioId:s,visibility:'published'};
const other={...target,ownerId:b};
const cloud={kind:'cloud',ownerId:a},otherCloud={kind:'cloud',ownerId:b};
const account={kind:'account',ownerId:a,accountId:a},otherAccount={kind:'account',ownerId:b,accountId:b};
const yes=(p,action,r)=>assert.deepEqual(authorize(p,action,r),{allowed:true,code:'ALLOW'});
const no=(p,action,r,code)=>assert.deepEqual(authorize(p,action,r),{allowed:false,code});
const mod=()=>principal({role:'moderator',mfaSatisfied:true,discordMembershipCurrent:true});
const admin=()=>principal({role:'administrator',mfaSatisfied:true,discordMembershipCurrent:true});
test('guests can browse and download only published scenarios',()=>{
  yes(null,'workshop.browse');yes(null,'workshop.download',other);
  for(const visibility of ['draft','pending','unlisted','rejected','withdrawn','taken_down'])no(null,'workshop.download',{...other,visibility},'NOT_PUBLIC');
  no(null,'workshop.download',null,'NOT_PUBLIC');
});
test('guest cannot invoke any account or mutation operation',()=>{
  for(const action of ['scenario.create','scenario.update','scenario.withdraw','workshop.rate','workshop.report','workshop.bookmark','workshop.follow','workshop.nominate','cloud.list','cloud.read','cloud.upload','cloud.delete','cloud.resolveConflict','account.profile.rename','moderation.featured.manage','admin.staff.assign'])
    no(null,action,target,'AUTH_REQUIRED');
});
test('verified ordinary user publishes without staff gate',()=>{
  yes(principal(),'scenario.create');yes(principal(),'scenario.update',target);
  yes(principal(),'scenario.withdraw',target);
});
test('unverified email, incomplete profile, stale session, and disabled account fail closed',()=>{
  for(const [changes,code] of [[{emailVerified:false},'EMAIL_VERIFICATION_REQUIRED'],[{profileComplete:false},'PROFILE_REQUIRED'],[{sessionCurrent:false},'SESSION_INVALID'],[{status:'disabled'},'ACCOUNT_INACTIVE'],[{status:'banned'},'ACCOUNT_INACTIVE']]){
    no(principal(changes),'scenario.create',null,code);
    no(principal(changes),'cloud.read',target,code);
  }
});
test('all cloud operations require same immutable owner including staff',()=>{
  for(const p of [principal(),mod(),admin()]){
    for(const action of ['cloud.list','cloud.read','cloud.upload','cloud.delete','cloud.resolveConflict']){
      yes(p,action,cloud);no(p,action,otherCloud,'NOT_OWNER');no(p,action,null,'NOT_OWNER');
    }
  }
});
test('account profile and session controls are owner only',()=>{
  for(const p of [principal(),mod(),admin()]){
    for(const action of ['account.profile.read','account.profile.rename','account.sessions.list','account.sessions.revoke']){
      yes(p,action,account);no(p,action,otherAccount,'NOT_OWNER');
    }
  }
});
test('no role can edit or withdraw another creators scenario',()=>{
  for(const p of [principal(),mod(),admin()]){
    no(p,'scenario.update',other,'NOT_OWNER');no(p,'scenario.withdraw',other,'NOT_OWNER');
  }
});
test('publishing restriction prevents create/update but preserves own cloud access and withdrawal',()=>{
  const p=principal({publishingRestricted:true});
  no(p,'scenario.create',null,'PUBLISHING_RESTRICTED');no(p,'scenario.update',target,'PUBLISHING_RESTRICTED');
  yes(p,'scenario.withdraw',target);yes(p,'cloud.read',cloud);yes(p,'cloud.upload',cloud);yes(p,'workshop.rate',other);
});
test('staff MFA required even when email and session are verified',()=>{
  for(const role of ['moderator','administrator']){
    const p=principal({role});
    no(p,'moderation.featured.manage',null,'STAFF_MFA_REQUIRED');
    no(p,'cloud.read',target,'STAFF_MFA_REQUIRED');
  }
});
test('moderation actions granted only to MFA-verified staff',()=>{
  for(const action of ['moderation.reports.read','moderation.scenario.unlist','moderation.publishing.restrict','moderation.featured.manage']){
    no(principal(),action,target,'STAFF_REQUIRED');yes(mod(),action,target);yes(admin(),action,target);
  }
});
test('permanent bans, staff assignment and Discord configuration admin only; infrastructure separate',()=>{
  for(const action of ['admin.account.ban','admin.staff.assign','admin.discord.configure']){
    no(principal(),action,target,'ADMIN_REQUIRED');no(mod(),action,target,'ADMIN_REQUIRED');yes(admin(),action,target);
  }
  for(const p of [principal(),mod(),admin()])no(p,'admin.infrastructure.manage',null,'OPERATOR_AUTHORIZATION_REQUIRED');
});
test('rating and discovery writes require published resource',()=>{
  for(const action of ['workshop.rate','workshop.report','workshop.bookmark','workshop.nominate']){
    yes(principal(),action,other);no(principal(),action,{...other,visibility:'draft'},'NOT_PUBLIC');
  }
});
test('follow target uses immutable ID, no self follow or malformed targets',()=>{
  yes(principal(),'workshop.follow',otherAccount);
  for(const resource of [null,{accountId:a},{accountId:'name'},{}])no(principal(),'workshop.follow',resource,'INVALID_TARGET');
});
test('unknown actions and malformed principal deny rather than treating as staff',()=>{
  for(const action of ['admin','cloud.*','__proto__','scenario.approve',null])no(admin(),action,target,'UNKNOWN_ACTION');
  for(const p of [undefined,{},principal({role:'owner'}),principal({emailVerified:'true'}),principal({accountId:'username'}),principal({sessionCurrent:undefined}),principal({mfaSatisfied:undefined})])
    no(p,'scenario.create',null,'INVALID_PRINCIPAL');
});
test('ownership cannot be substituted with username or provider ID',()=>{
  no(principal(),'cloud.read',{ownerId:'public-name',username:a},'NOT_OWNER');
  no(principal(),'scenario.update',{ownerId:b,username:a},'NOT_OWNER');
});
test('public availability remains independent of account restrictions',()=>{
  yes(principal({status:'banned'}),'workshop.browse');
  yes(principal({sessionCurrent:false}),'workshop.download',target);
});

test('resource kind cannot be substituted even with the correct owner',()=>{
  no(principal(),'cloud.read',target,'NOT_OWNER');
  no(principal(),'account.profile.read',cloud,'NOT_OWNER');
  no(principal(),'scenario.update',cloud,'NOT_OWNER');
  no(null,'workshop.download',{...target,kind:'cloud'},'NOT_PUBLIC');
  no(principal(),'workshop.follow',{kind:'cloud',accountId:b},'INVALID_TARGET');
});

test('current linked Discord membership is mandatory for staff; linkage alone never grants privileges',()=>{
 for(const role of ['moderator','administrator']){
  no(principal({role,mfaSatisfied:true}),'moderation.featured.manage',null,'STAFF_DISCORD_REQUIRED');
  no(principal({role,discordMembershipCurrent:true}),'moderation.featured.manage',null,'STAFF_MFA_REQUIRED');
  yes(principal({role,mfaSatisfied:true}),'cloud.read',cloud);
  no(principal({role,mfaSatisfied:true}),'cloud.read',otherCloud,'NOT_OWNER');
 }
 no(principal({discordMembershipCurrent:true,mfaSatisfied:true}),'moderation.featured.manage',null,'STAFF_REQUIRED');
 no(principal({discordMembershipCurrent:undefined}),'scenario.create',null,'INVALID_PRINCIPAL');
});
