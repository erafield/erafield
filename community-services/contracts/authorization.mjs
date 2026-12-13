// erafield E001 — provider-independent policy evaluation ONLY.
// Principal MUST originate from a future verified server-side identity adapter.
// Never deserialize a request body, user metadata, or unverified JWT as principal.
// Not authentication, session verification, an HTTP handler or a DB enforcement layer.
const roles=new Set(['player','moderator','administrator']);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const id=v=>typeof v==='string'&&uuid.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const publicActions=new Set(['workshop.browse','workshop.download']);
const personalActions=new Set(['account.profile.read','account.profile.rename','account.sessions.list','account.sessions.revoke',
  'cloud.list','cloud.read','cloud.upload','cloud.delete','cloud.resolveConflict','workshop.bookmarks.list','workshop.bookmark.remove','content.report.replay','workshop.review.own','workshop.review.withdraw','workshop.review.report']);
const verifiedActions=new Set(['scenario.create','scenario.update','scenario.withdraw','workshop.rate','workshop.report','workshop.review.write',
  'workshop.bookmark','workshop.follow','workshop.nominate','flag.report','flag.publish','flag-pack.publish','flag-pack.withdraw','flag-pack.report']);
const moderationActions=new Set(['moderation.reports.read','moderation.scenario.unlist','moderation.publishing.restrict','moderation.featured.manage','moderation.review.read','moderation.review.decide']);
const adminActions=new Set(['admin.account.ban','admin.staff.assign','admin.discord.configure','admin.infrastructure.manage']);
const restrictedActions=new Set(['scenario.create','scenario.update','flag.publish','flag-pack.publish']);
const ownedScenarioActions=new Set(['scenario.update','scenario.withdraw']);
const publicScenarioActions=new Set(['workshop.download','workshop.rate','workshop.report','workshop.review.write','workshop.bookmark','workshop.nominate','workshop.review.write']);
const answer=(allowed,code)=>Object.freeze({allowed,code});
const allow=()=>answer(true,'ALLOW');
const deny=code=>answer(false,code);
function validPrincipal(p){
  return record(p)&&id(p.accountId)&&roles.has(p.role)&&
    typeof p.emailVerified==='boolean'&&typeof p.sessionCurrent==='boolean'&&
    typeof p.profileComplete==='boolean'&&typeof p.mfaSatisfied==='boolean'&&typeof p.discordMembershipCurrent==='boolean'&&
    typeof p.publishingRestricted==='boolean'&&['active','banned','disabled'].includes(p.status);
}
function owns(principal,resource,kind){return record(resource)&&resource.kind===kind&&id(resource.ownerId)&&principal.accountId===resource.ownerId;}
function scenario(resource){return record(resource)&&resource.kind==='scenario'&&id(resource.scenarioId)&&id(resource.ownerId);}
function published(resource){return scenario(resource)&&resource.visibility==='published';}
/** Evaluate a single action with server-loaded resource state; null principal = guest.
 * Deny-by-default. This decision is not a transferable capability. Mutations
 * need ownership/state rechecks in the same DB transaction as the write.
 * Sensitive actions also require separate reauth/confirmation/audit workflows.
 */
export function authorize(principal,action,resource=null){
  if(typeof action!=='string')return deny('UNKNOWN_ACTION');
  if(publicActions.has(action)){
    // A public read grants access only to public content; it must never use
    // an owner-supplied path, object key or client-provided visibility.
    if(action==='workshop.download'&&!published(resource))return deny('NOT_PUBLIC');
    return allow();
  }
  if(!personalActions.has(action)&&!verifiedActions.has(action)&&!moderationActions.has(action)&&!adminActions.has(action))
    return deny('UNKNOWN_ACTION');
  if(principal===null)return deny('AUTH_REQUIRED');
  if(!validPrincipal(principal))return deny('INVALID_PRINCIPAL');
  if(!principal.sessionCurrent)return deny('SESSION_INVALID');
  if(principal.status!=='active')return deny('ACCOUNT_INACTIVE');
  if(!principal.emailVerified)return deny('EMAIL_VERIFICATION_REQUIRED');
  // Completing username setup is an application prerequisite, not proof of auth.
  if(!principal.profileComplete)return deny('PROFILE_REQUIRED');
  if(principal.role!=='player'&&!principal.mfaSatisfied)return deny('STAFF_MFA_REQUIRED');
  if(principal.role!=='player'&&(moderationActions.has(action)||adminActions.has(action))&&!principal.discordMembershipCurrent)return deny('STAFF_DISCORD_REQUIRED');
  // Product administrator is not an infrastructure operator. No provider grants.
  if(action==='admin.infrastructure.manage')return deny('OPERATOR_AUTHORIZATION_REQUIRED');
  if(personalActions.has(action)){
    const kind=action.startsWith('cloud.')?'cloud':'account';
    return owns(principal,resource,kind)?allow():deny('NOT_OWNER');
  }
  if(verifiedActions.has(action)){
    if(restrictedActions.has(action)&&principal.publishingRestricted)return deny('PUBLISHING_RESTRICTED');
    if(ownedScenarioActions.has(action)&&(!scenario(resource)||!owns(principal,resource,'scenario')))return deny('NOT_OWNER');
    if(publicScenarioActions.has(action)&&!published(resource))return deny('NOT_PUBLIC');
    if(action==='flag.report'&&(!record(resource)||resource.kind!=='flag'||!id(resource.flagId)||!id(resource.ownerId)||resource.visibility!=='published'))return deny('NOT_PUBLIC');
    if(action==='workshop.follow'&&(!record(resource)||resource.kind!=='account'||!id(resource.accountId)||resource.accountId===principal.accountId))
      return deny('INVALID_TARGET');
    return allow();
  }
  if(moderationActions.has(action)){
    if(principal.role==='player')return deny('STAFF_REQUIRED');
    return allow();
  }
  return principal.role==='administrator'?allow():deny('ADMIN_REQUIRED');
}

/** Restricted account sanction recovery surface. Separate from normal auth.
 * principal and freshReauthentication MUST be derived from verified server
 * provider state, never request JSON. This grants no general account access.
 */
export function authorizeSanctionRecovery(principal,action,resource=null,freshReauthentication=false){
  if(!['recovery.sanctions.list','recovery.sanctions.appeal'].includes(action))return deny('UNKNOWN_ACTION');
  if(principal===null)return deny('AUTH_REQUIRED');
  if(!validPrincipal(principal))return deny('INVALID_PRINCIPAL');
  if(!principal.sessionCurrent)return deny('SESSION_INVALID');
  if(!principal.emailVerified)return deny('EMAIL_VERIFICATION_REQUIRED');
  if(freshReauthentication!==true)return deny('RECOVERY_REAUTH_REQUIRED');
  if(principal.role!=='player'||!['active','banned'].includes(principal.status))return deny('RECOVERY_NOT_ELIGIBLE');
  if(!owns(principal,resource,'account')||resource.accountId!==principal.accountId)return deny('NOT_OWNER');
  return allow(); // DB rechecks exact current sanction for appeal submission.
}
