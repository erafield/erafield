// Separate first-factor setup capability. Existing challenge mode unchanged.
import {exact} from '../api/contentWriterContracts.mjs';
import {createMfaChallengeAdmission,mfaChallengeMethod} from './mfaChallengeAdmission.mjs';
export const mfaSetupMethod=p=>p==='/auth/v1/factors'?'POST':mfaChallengeMethod(p);
export function createMfaSetupAdmission(){
 const base=createMfaChallengeAdmission();let enrollment=null,armed=false,accepted=false,closed=false,used=false;
 return Object.freeze({
  arm(op,v){
   if(closed||armed)throw Error('MFA_SETUP_UNAVAILABLE');
   if(op==='enroll'){
    if(used||!exact(v,['authorization'])||typeof v.authorization!=='string'||v.authorization.length>8199||!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v.authorization))throw Error('MFA_SETUP_UNAVAILABLE');
    used=true;enrollment=v.authorization;
   }else base.arm(op,v);
   armed=true;accepted=false;
  },
  consume(r){
   if(closed||!armed)return false;armed=false;
   if(enrollment!==null){const auth=enrollment;enrollment=null;accepted=r.path==='/auth/v1/factors'&&r.method==='POST'&&r.authorization===auth&&exact(r.body,['factor_type','friendly_name','issuer'])&&r.body.factor_type==='totp'&&r.body.friendly_name==='erafield'&&r.body.issuer==='erafield';}
   else accepted=base.consume(r);
   return accepted;
  },
  wasAccepted(){return accepted;},clear(){armed=false;enrollment=null;accepted=false;base.clear();},close(){closed=true;armed=false;enrollment=null;accepted=false;base.close();}
 });
}
