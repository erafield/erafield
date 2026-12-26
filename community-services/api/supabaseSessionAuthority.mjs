// Server-only Supabase session authority candidate. The supplied auth client
// must be the official SDK configured for this exact issuer. No token minting,
// unverified decoding, client metadata authority or provider/database setup.
import {createHash} from 'node:crypto';
const uuid=v=>typeof v==='string'&&v.length===36&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const rev=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(v)&&!/[^0-9]/.test(v)&&BigInt(v)<=9223372036854775807n;
const tokenShape=v=>typeof v==='string'&&v.length<=8192&&!/[^A-Za-z0-9_.-]/.test(v)&&/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v);
const digest=v=>createHash('sha256').update(v).digest('hex');
const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const unavailable=()=>Error('SESSION_AUTHORITY_UNAVAILABLE');
const validIssuer=v=>typeof v==='string'&&v===v.trim()&&/^https:\/\/[a-z0-9]{20}\.supabase\.co\/auth\/v1$/.test(v);
const sameAudience=v=>v==='authenticated'||Array.isArray(v)&&v.length===1&&v[0]==='authenticated';
const time=v=>Number.isSafeInteger(v)&&v>=0&&v<=Math.floor(Number.MAX_SAFE_INTEGER/1000);
const errorIsInvalid=e=>e?.status===401||e?.status===403||e?.name==='AuthInvalidJwtError'||['bad_jwt','session_not_found','user_not_found','user_banned','invalid_jwt'].includes(e?.code);
export function createSupabaseSessionAuthority({auth,issuer,allowedSubjects,admission="closed",readCurrentBinding,clock=Date.now}={}){
 if(typeof auth?.getClaims!=='function'||!validIssuer(issuer)||!["closed","public-verified"].includes(admission)||(admission==="closed"?(!Array.isArray(allowedSubjects)||allowedSubjects.length>3||!allowedSubjects.every(uuid)||new Set(allowedSubjects).size!==allowedSubjects.length):allowedSubjects!==undefined)||typeof readCurrentBinding!=='function'||typeof clock!=='function')throw Error('INVALID_SUPABASE_SESSION_AUTHORITY');
 // Closed alpha only. Empty list denies all. Never infer authorization by email.
 const open=admission==="public-verified",allowed=new Set(allowedSubjects),issued=new WeakMap();
 const nowSeconds=()=>{const v=clock();if(!Number.isSafeInteger(v)||v<0)throw unavailable();return Math.floor(v/1000);};
 const liveTime=c=>{const now=nowSeconds();return time(c.exp)&&time(c.iat)&&c.exp>now&&c.exp>c.iat&&c.iat<=now+30&&(c.nbf===undefined||time(c.nbf)&&c.nbf<=now);};
 async function read(c){
  let row;
  try{row=await readCurrentBinding(Object.freeze({issuer,subject:c.sub,sessionId:c.session_id}));}catch{throw unavailable();}
  if(row===null)return null;
  if(!record(row)||row.issuer!==issuer||row.subject!==c.sub||row.sessionId!==c.session_id||!uuid(row.accountId)||!rev(row.governanceRevision)||![row.sessionCurrent,row.emailVerified,row.profileComplete,row.mfaCurrent].every(v=>typeof v==='boolean'))throw unavailable();
  // A pre-upgrade AAL1 JWT cannot authorize an MFA-established session;
  // likewise stale AAL2 cannot authorize after current MFA evidence is lost.
  if(!row.sessionCurrent||(c.aal==='aal2')!==row.mfaCurrent)return null;
  return {accountId:row.accountId,governanceRevision:row.governanceRevision,emailVerified:row.emailVerified,profileComplete:row.profileComplete,mfaSatisfied:c.aal==='aal2'&&row.mfaCurrent,expiresAt:c.exp*1000};
 }
 async function resolve(token){
  if(!tokenShape(token)||!open&&!allowed.size)return null;
  let result;
  try{result=await auth.getClaims(token);}catch(e){if(errorIsInvalid(e))return null;throw unavailable();}
  if(result?.error){if(errorIsInvalid(result.error))return null;throw unavailable();}
  const c=result?.data?.claims;
  if(!record(c)||c.iss!==issuer||!sameAudience(c.aud)||c.role!=='authenticated'||c.is_anonymous!==false||!uuid(c.sub)||!uuid(c.session_id)||!open&&!allowed.has(c.sub)||!['aal1','aal2'].includes(c.aal)||!liveTime(c))return null;
  // Copy only verified identity/expiry/assurance claims; never retain metadata.
  const claims=Object.freeze({sub:c.sub,session_id:c.session_id,aal:c.aal,iat:c.iat,exp:c.exp,nbf:c.nbf});
  const state=await read(claims);
  if(!state||!liveTime(claims)||open&&(!state.emailVerified||!state.profileComplete))return null;
  const snapshot=Object.freeze(state);
  issued.set(snapshot,{digest:digest(token),claims});
  return snapshot;
 }
 async function isCurrent(token,snapshot){
  if(!tokenShape(token)||!record(snapshot))return false;
  const ticket=issued.get(snapshot);
  if(!ticket||ticket.digest!==digest(token)||!liveTime(ticket.claims))return false;
  // Re-read authoritative provider session + canonical application binding.
  // Never rely on cached JWT expiry or a copied snapshot alone.
  const state=await read(ticket.claims);
  return !!state&&liveTime(ticket.claims)&&Object.keys(snapshot).every(k=>state[k]===snapshot[k]);
 }
 // A server-only write context is derived from the same verified ticket.
 // The SQL write bridge independently rechecks it under the account lock.
 async function currentWriteContext(token,snapshot){
  if(!await isCurrent(token,snapshot)||!snapshot.emailVerified||!snapshot.profileComplete)return null;
  const {claims}=issued.get(snapshot);
  return Object.freeze({issuer,subject:claims.sub,sessionId:claims.session_id,accountId:snapshot.accountId,governanceRevision:snapshot.governanceRevision,aal2:claims.aal==='aal2',expiresEpoch:claims.exp});
 }
 return Object.freeze({resolve,isCurrent,currentWriteContext});
}
