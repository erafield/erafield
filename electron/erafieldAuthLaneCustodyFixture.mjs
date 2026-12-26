// Fixed disposable test entry; no real profile or actual credential data.
import {parentPort,workerData} from "node:worker_threads";
import {bindAuthLaneCustody} from "./erafieldAuthLaneCustody.mjs";
const lane=bindAuthLaneCustody(workerData),s=lane.safeStorage;
const envelope=JSON.stringify({schema:'erafield-native-session-vault/1',profileId:'12345678-1234-4234-8234-123456789abc',record:'synthetic QA'});
parentPort.on("message",async m=>{
 try{
  if(m==="owner")parentPort.postMessage({owner:lane.assertOwner()});
  else if(m==="roundtrip"){
   await s.beginVaultOperation("replace");await s.isAsyncEncryptionAvailable();const c=await s.encryptStringAsync(envelope);await s.finishVaultOperation();await s.beginVaultOperation("take");await s.isAsyncEncryptionAvailable();const x=await s.decryptStringAsync(c);await s.finishVaultOperation();parentPort.postMessage({ok:x.result===envelope});
  }else if(m==="available"){await s.beginVaultOperation("take");const ok=await s.isAsyncEncryptionAvailable();await s.finishVaultOperation();parentPort.postMessage({ok});}
  else if(m==="unscoped"){try{await s.encryptStringAsync(envelope);parentPort.postMessage({ok:true});}catch{parentPort.postMessage({ok:false});}}
  else if(m==="wrongProfile"){await s.beginVaultOperation("replace");await s.isAsyncEncryptionAvailable();await s.encryptStringAsync(envelope.replace("12345678-1234-4234-8234-123456789abc","12345678-1234-4234-8234-123456789abd"));parentPort.postMessage({ok:true});}
  else if(m==="close"){lane.dispose();parentPort.postMessage({closed:true});}
  else throw Error();
 }catch{parentPort.postMessage({ok:false});}
});
