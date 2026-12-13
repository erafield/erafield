// Trusted lifecycle-only request permits. No generic path grants, no persistent credentials.
import {validNewAccountPassword} from './newAccountPasswordPolicy.mjs';
const exact=(v,k)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const email=v=>typeof v==='string'&&Buffer.byteLength(v,'utf8')<=320&&v.includes('@')&&v===v.trim()&&!/[\x00-\x20\x7f]/.test(v);
const captcha=v=>typeof v==='string'&&v.length>0&&Buffer.byteLength(v,'utf8')<=8192&&!/[\x00-\x20\x7f]/.test(v);
const otp=v=>typeof v==='string'&&v.length===8&&/^[0-9]{8}$/.test(v);
const bearer=v=>typeof v==='string'&&v.length<=8199&&!/[^A-Za-z0-9_. -]/.test(v)&&/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v);
const code=v=>typeof v==='string'&&v.length>=1&&v.length<=512&&!/[^A-Za-z0-9_-]/.test(v);
const verifier=v=>typeof v==='string'&&v.length>=43&&v.length<=128&&!/[^A-Za-z0-9._~-]/.test(v);
export const lifecyclePaths=Object.freeze({
 recovery:Object.freeze({'/auth/v1/recover':'POST','/auth/v1/verify':'POST','/auth/v1/user':'PUT','/auth/v1/logout?scope=local':'POST'}),
 oauth:Object.freeze({'/auth/v1/token?grant_type=pkce':'POST','/auth/v1/token?grant_type=refresh_token':'POST','/auth/v1/logout?scope=local':'POST'})
});
const fail=()=>Error('LIFECYCLE_AUTH_UNAVAILABLE');
export function createLifecycleAdmission({mode,publishableKey}={}){
 if(!Object.hasOwn(lifecyclePaths,mode)||typeof publishableKey!=='string'||publishableKey.length>256||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey))throw fail();
 let permit=null,closed=false;
 function arm(op,v){
  if(closed||permit)throw fail();
  const valid=mode==='recovery'&&(
    op==='recover'&&exact(v,['email','captcha'])&&email(v.email)&&captcha(v.captcha)||
    op==='verify'&&exact(v,['email','otp','captcha'])&&email(v.email)&&otp(v.otp)&&captcha(v.captcha)||
    op==='update'&&exact(v,['password','bearer'])&&validNewAccountPassword(v.password)&&bearer(v.bearer)
   )||mode==='oauth'&&op==='exchange'&&exact(v,['code','challenge'])&&code(v.code)&&typeof v.challenge==='string'&&v.challenge.length===43&&!/[^A-Za-z0-9_-]/.test(v.challenge)||
   mode==='oauth'&&op==='refresh'&&exact(v,['refreshToken'])&&typeof v.refreshToken==='string'&&v.refreshToken.length>=1&&v.refreshToken.length<=8192&&!/[^\x21-\x7e]/.test(v.refreshToken)||
   op==='logout'&&exact(v,['bearer'])&&bearer(v.bearer);
  if(!valid)throw fail();permit={op,v:{...v}};
 }
 function consume({path,method,authorization,body}){
  const p=permit;permit=null;
  if(closed||!p||lifecyclePaths[mode][path]!==method)return false;
  const {op,v}=p;
  if(op==='logout')return path==='/auth/v1/logout?scope=local'&&authorization===v.bearer&&body===null;
  if(op==='update')return path==='/auth/v1/user'&&authorization===v.bearer&&exact(body,['password','code_challenge','code_challenge_method'])&&body.password===v.password&&body.code_challenge===null&&body.code_challenge_method===null;
  if(authorization!=='Bearer '+publishableKey)return false;
  const meta=x=>exact(x,['captcha_token'])&&x.captcha_token===v.captcha;
  if(op==='recover')return path==='/auth/v1/recover'&&exact(body,['email','code_challenge','code_challenge_method','gotrue_meta_security'])&&body.email===v.email&&body.code_challenge===null&&body.code_challenge_method===null&&meta(body.gotrue_meta_security);
  if(op==='verify')return path==='/auth/v1/verify'&&exact(body,['email','token','type','options','gotrue_meta_security'])&&body.email===v.email&&body.token===v.otp&&body.type==='recovery'&&exact(body.options,['captchaToken'])&&body.options.captchaToken===v.captcha&&meta(body.gotrue_meta_security);
  if(op==='refresh')return path==='/auth/v1/token?grant_type=refresh_token'&&exact(body,['refresh_token'])&&body.refresh_token===v.refreshToken;
  if(op==='exchange')return path==='/auth/v1/token?grant_type=pkce'&&exact(body,['auth_code','code_verifier'])&&body.auth_code===v.code&&verifier(body.code_verifier)&&challenge(body.code_verifier)===v.challenge;
  return false;
 }
 return Object.freeze({arm,consume,clear(){permit=null;},close(){closed=true;permit=null;}});
}
import {createHash} from 'node:crypto';
const challenge=v=>createHash('sha256').update(v,'ascii').digest('base64url');
