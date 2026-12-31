// Auth worker only. Render the validated setup key locally. A QR matrix is a
// credential too: keep it on this one private reply, never a status snapshot.
import QRCode from "./qrEncoder.cjs";
import {validLaneReply,laneUnavailable} from "./erafieldAuthLaneProtocol.mjs";

function makeMatrix(label,key){
 if(typeof key!=="string"||!/^[A-Z2-7]{16,128}$/.test(key))throw Error("Invalid authenticator setup");
 // The bundled byte encoder takes ASCII. Encode the account label as UTF-8
 // percent escapes and use the issuer from the fixed TOTP enrollment body.
 const qr=new QRCode(-1,0); // automatic version, error correction M
 qr.addData("otpauth://totp/erafield:"+encodeURIComponent(label)+"?secret="+key+"&issuer=erafield&algorithm=SHA1&digits=6&period=30");
 qr.make();
 return qr.modules.map(row=>row.map(dark=>dark?"1":"0").join(""));
}

export async function beginPrivateSetup(runtime,args,current){
 let matrix=null;
 const [email,password,captcha]=args;
 try{
  const result=await runtime.beginAuthenticatorSetup(email,password,captcha,key=>{
   if(!current()||matrix)return false;
   matrix=makeMatrix(email,key);
   return true;
  });
  const reply=result?.phase==="challenge_ready"
   ?{phase:result.phase,expiresEpoch:result.expiresEpoch,qr:matrix}
   :result;
  if(current()&&validLaneReply("beginAuthenticatorSetup",reply))return reply;
 }catch{/* Never return provider errors or partial credentials. */}
 finally{matrix=null;}
 try{await runtime.cancelAuthenticatorSetup();}catch{}
 return laneUnavailable();
}
