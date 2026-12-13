// Private, explicit remembered-session record. Never store SDK user metadata,
// passwords, OTPs, access tokens or PKCE material. Server verification is mandatory.
import {strictJson} from '../validation/scenarioManifest.mjs';
import {exact,uuid} from '../api/contentWriterContracts.mjs';
const schema='erafield-remembered-session/1',issuer='https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1',maxAge=30*24*60*60*1000;
export const refreshTokenShape=v=>typeof v==='string'&&v.length>=1&&v.length<=8192&&!/[^\x21-\x7e]/.test(v);
export const validSessionVault=v=>v!==null&&typeof v==='object'&&['take','replace','clear'].every(k=>typeof v[k]==='function');
const validTime=v=>Number.isSafeInteger(v)&&v>=0;
export function encodeRememberedSession({accountId,refreshToken,savedAt=Date.now()}){
 if(!uuid(accountId)||!refreshTokenShape(refreshToken)||!validTime(savedAt))throw Error('INVALID_REMEMBERED_SESSION');
 return JSON.stringify({schema,issuer,accountId,refreshToken,savedAt});
}
export function decodeRememberedSession(text,now=Date.now()){
 if(typeof text!=='string'||Buffer.byteLength(text)>16384||!validTime(now))throw Error('INVALID_REMEMBERED_SESSION');
 const v=strictJson(Buffer.from(text),16384,'INVALID_REMEMBERED_SESSION');
 if(!exact(v,['schema','issuer','accountId','refreshToken','savedAt'])||v.schema!==schema||v.issuer!==issuer||!uuid(v.accountId)||!refreshTokenShape(v.refreshToken)||!validTime(v.savedAt)||v.savedAt>now||now-v.savedAt>maxAge)throw Error('INVALID_REMEMBERED_SESSION');
 return Object.freeze({accountId:v.accountId,refreshToken:v.refreshToken});
}
