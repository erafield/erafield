// Disposable, server-only QA sessions. No real login, identity provider, or
// network mint/revoke endpoints. Never use as production authentication.
import {randomBytes,createHash} from 'node:crypto';
const id=v=>typeof v==='string'&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const rev=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(v)&&!(/[^0-9]/.test(v))&&BigInt(v)<=9223372036854775807n;
const digest=t=>createHash('sha256').update(t).digest('hex');
const valid=t=>typeof t==='string'&&t.length===64&&/^[a-f0-9]+$/.test(t);
export function createSyntheticSessions({clock=Date.now,maxSessions=128,ttlMs=3600000}={}){
 if(typeof clock!=='function'||!Number.isInteger(maxSessions)||maxSessions<1||maxSessions>1024||!Number.isInteger(ttlMs)||ttlMs<1||ttlMs>3600000)throw Error('INVALID_QA_SESSION_CONFIG');
 const sessions=new Map();
 function resolve(token){
  if(!valid(token))return null;
  const key=digest(token),entry=sessions.get(key);
  if(!entry)return null;
  if(entry.expiresAt<=clock()){sessions.delete(key);return null;}
  return entry;
 }
 return Object.freeze({
  // Only test harness supplies a trusted DB snapshot and synthetic claims.
  issue({accountId,governanceRevision,emailVerified=true,profileComplete=true,mfaSatisfied=false}){
   if(!id(accountId)||!rev(governanceRevision)||![emailVerified,profileComplete,mfaSatisfied].every(v=>typeof v==='boolean'))throw Error('INVALID_QA_SESSION');
   const now=clock();if(!Number.isSafeInteger(now))throw Error('INVALID_QA_CLOCK');
   for(const [key,value] of sessions)if(value.expiresAt<=now)sessions.delete(key);
   if(sessions.size>=maxSessions)throw Error('QA_SESSION_LIMIT');
   const token=randomBytes(32).toString('hex');
   sessions.set(digest(token),Object.freeze({accountId,governanceRevision,emailVerified,profileComplete,mfaSatisfied,expiresAt:now+ttlMs}));
   return token;
  },
  resolve,
  revoke(token){return valid(token)&&sessions.delete(digest(token));},
  revokeAccount(accountId){let n=0;for(const [key,value] of sessions)if(value.accountId===accountId){sessions.delete(key);n++;}return n;},
  clear(){sessions.clear();}
 });
}
