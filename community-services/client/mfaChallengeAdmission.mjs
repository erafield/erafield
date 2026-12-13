// Narrow existing-TOTP verification transport. No factor enrollment, removal,
// user update, recovery, generic provider API or arbitrary factor routes.
import {exact,uuid} from '../api/contentWriterContracts.mjs';
const bearer=v=>typeof v==='string'&&v.length<=8199&&/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v);
export const mfaCode=v=>typeof v==='string'&&/^[0-9]{6}$/.test(v);
export function mfaChallengeMethod(p){
 if(p==='/auth/v1/user')return 'GET';
 const m=typeof p==='string'&&p.match(/^\/auth\/v1\/factors\/([a-f0-9-]{36})\/(challenge|verify)$/);
 return m&&uuid(m[1])?'POST':null;
}
export function createMfaChallengeAdmission(){
 let permit=null,closed=false,accepted=false;
 return Object.freeze({
  arm(op,v){
   if(closed||permit||!bearer(v?.authorization))throw Error('MFA_CHALLENGE_UNAVAILABLE');
   if(!(op==='user'&&exact(v,['authorization'])||op==='challenge'&&exact(v,['authorization','factorId'])&&uuid(v.factorId)||op==='verify'&&exact(v,['authorization','factorId','challengeId','code'])&&uuid(v.factorId)&&uuid(v.challengeId)&&mfaCode(v.code)))throw Error('MFA_CHALLENGE_UNAVAILABLE');
   accepted=false;permit={op,v:{...v}};
  },
  matches(path,method){return !closed&&permit!==null&&mfaChallengeMethod(path)===method;},
  consume({path,method,authorization,body}){
   const p=permit;permit=null;
   if(closed||!p||mfaChallengeMethod(path)!==method||authorization!==p.v.authorization)return false;
   const {op,v}=p;
   accepted=op==='user'?path==='/auth/v1/user'&&method==='GET'&&body===null:
    op==='challenge'?path==='/auth/v1/factors/'+v.factorId+'/challenge'&&method==='POST'&&exact(body,['factorId'])&&body.factorId===v.factorId:
    op==='verify'&&path==='/auth/v1/factors/'+v.factorId+'/verify'&&method==='POST'&&exact(body,['challenge_id','code'])&&body.challenge_id===v.challengeId&&body.code===v.code;
   return accepted;
  },
  wasAccepted(){return accepted;},clear(){permit=null;accepted=false;},close(){closed=true;permit=null;accepted=false;}
 });
}
