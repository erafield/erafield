// erafield E001: provisional identity policy, not a credential verifier or account store.
export const USERNAME_COOLDOWN_MS=30*24*60*60*1000;
const reserved=new Set(['admin','administrator','moderator','staff','support','system','erafield','official','root','null','undefined']);
function fail(code){const e=new Error(code);e.code=code;throw e;}
// Deliberately narrow portable username policy pending product review.
// Preserve display case; uniqueness is ASCII lowercase. No silent trimming.
export function normalizeUsername(value){
  if(typeof value!=='string'||value.length<3||value.length>24||!/^[A-Za-z0-9][A-Za-z0-9_]*[A-Za-z0-9]$/.test(value))fail('INVALID_USERNAME');
  const key=value.toLowerCase();
  if(reserved.has(key))fail('RESERVED_USERNAME');
  return Object.freeze({display:value,key});
}
const validMs=v=>Number.isSafeInteger(v)&&v>=0&&v<=8_640_000_000_000_000;
// Trusted server/database timestamps only. The DB must lock the account and
// reserve the normalized username atomically; this function alone cannot do so.
export function planUsernameChange(current,requested,nowMs){
  if(!current||typeof current!=='object'||!validMs(nowMs))fail('INVALID_IDENTITY_STATE');
  const previous=normalizeUsername(current.username);
  const next=normalizeUsername(requested);
  if(current.usernameChangedAt!==null&&(!validMs(current.usernameChangedAt)||current.usernameChangedAt>nowMs))fail('INVALID_IDENTITY_STATE');
  if(previous.display===next.display)return Object.freeze({changed:false,username:previous.display,usernameKey:previous.key,usernameChangedAt:current.usernameChangedAt});
  if(current.usernameChangedAt!==null&&nowMs-current.usernameChangedAt<USERNAME_COOLDOWN_MS)fail('USERNAME_COOLDOWN');
  return Object.freeze({changed:true,username:next.display,usernameKey:next.key,usernameChangedAt:nowMs});
}
// Public projection is explicit allowlist; never spread private account data.
// Caller must first verify account visibility and load from authoritative store.
export function publicCreatorProfile(account){
  if(!account||typeof account!=='object'||typeof account.accountId!=='string'||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(account.accountId)||
    account.accountId==='00000000-0000-0000-0000-000000000000')fail('INVALID_IDENTITY_STATE');
  return Object.freeze({accountId:account.accountId,username:normalizeUsername(account.username).display});
}
