// Trusted native main/worker boundary. No renderer-facing port or authority.
import {MessageChannel,isMainThread} from "node:worker_threads";
import {performance} from "node:perf_hooks";
import {randomBytes} from "node:crypto";
import path from "node:path";
const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const LIVE=0,REQUEST=1,ACK=2,ALLOW=3,MAX=0x7ffffffe,DEADLINE=2500;
const validId=n=>Number.isSafeInteger(n)&&n>0&&n<=MAX;
const plain=v=>typeof v==="string"&&Buffer.byteLength(v,"utf8")>0&&Buffer.byteLength(v,"utf8")<=32768;
const encrypted=v=>v instanceof Uint8Array&&v.byteLength>0&&v.byteLength<=65536;
const uuid=v=>typeof v==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v);
const envelope=(v,profileId)=>{try{if(!plain(v))return false;const x=JSON.parse(v);return exact(x,["schema","profileId","record"])&&x.schema==="erafield-native-session-vault/1"&&x.profileId===profileId&&typeof x.record==="string"&&Buffer.byteLength(x.record)>0&&Buffer.byteLength(x.record)<=16384;}catch{return false;}};
const kind=v=>["take","replace","clear"].includes(v);
const error=()=>Error("AUTH_LANE_UNAVAILABLE");
// The caller must pass the one native app, exact selected profile root and
// independently claimed profile identity. This is not an ACL proof; worker
// still runs the original ACL and file identity checks at guarded boundaries.
export function createAuthLaneCustody({app,root,profileId,safeStorage,onStorageTimeout}={}){
 if(!isMainThread||typeof root!=="string"||!path.isAbsolute(root)||path.normalize(root)!==root||!uuid(profileId)||typeof app?.hasSingleInstanceLock!=="function"||typeof app?.getPath!=="function"||!["isAsyncEncryptionAvailable","encryptStringAsync","decryptStringAsync"].every(k=>typeof safeStorage?.[k]==="function"))throw error();
 const epoch=randomBytes(16).toString("hex"),state=new Int32Array(new SharedArrayBuffer(16)),proof=new MessageChannel(),crypto=new MessageChannel();
 let issued=false,closed=false,lastProof=0,lastCrypto=0,cryptoBusy=false,vaultOp=null;
 const owns=()=>{try{return !closed&&app.hasSingleInstanceLock()===true&&app.getPath("userData")===root;}catch{return false;}};
 if(!owns()){proof.port1.close();proof.port2.close();crypto.port1.close();crypto.port2.close();throw error();}
 Atomics.store(state,LIVE,1);
 function revoke(){if(closed)return;closed=true;vaultOp=null;Atomics.store(state,LIVE,0);Atomics.notify(state,ACK);proof.port1.close();crypto.port1.close();if(!issued){proof.port2.close();crypto.port2.close();}}
 const live=()=>Atomics.load(state,LIVE)===1&&owns();
 proof.port1.on("message",m=>{
  if(!live()||!exact(m,["epoch","id"])||m.epoch!==epoch||!validId(m.id)||m.id!==lastProof+1||Atomics.load(state,REQUEST)!==m.id||Atomics.load(state,ACK)!==lastProof){revoke();return;}
  lastProof=m.id;
  Atomics.store(state,ALLOW,1);Atomics.store(state,ACK,m.id);Atomics.notify(state,ACK,1);
 });
 function admitted(m){
  if(!live()||cryptoBusy||!validId(m?.id)||m.epoch!==epoch||m.id!==lastCrypto+1)return false;
  if(m.op==="begin")return !vaultOp&&exact(m,["epoch","id","op","kind"])&&kind(m.kind);
  if(!vaultOp||m.operationId!==vaultOp.id)return false;
  if(m.op==="end")return exact(m,["epoch","id","op","operationId"]);
  if(m.op==="available")return vaultOp.kind!=="clear"&&vaultOp.step==="begin"&&exact(m,["epoch","id","op","operationId"]);
  if(m.op==="encrypt")return vaultOp.kind==="replace"&&vaultOp.step==="available"&&exact(m,["epoch","id","op","operationId","value"])&&envelope(m.value,profileId);
  if(m.op==="decrypt")return vaultOp.kind==="take"&&vaultOp.step==="available"&&exact(m,["epoch","id","op","operationId","value"])&&encrypted(m.value);
  return false;
 }
 // Return a failed storage operation before the worker's 5s transport watchdog.
 // A slow OS prompt may outlive that operation. Never overlap it, accept its
 // late result, or let a late key-rotation hint start another decryption.
 let storagePending=false;
 async function useStorage(run){
  if(storagePending||!live())throw error();
  storagePending=true;
  let timer,expired=false;
  try{
   const task=(async()=>{
    try{return await run(()=>!expired&&live());}
    finally{storagePending=false;}
   })();
   const timeout=new Promise((_,reject)=>{
    timer=setTimeout(()=>{
     expired=true;
     reject(error());
     try{onStorageTimeout?.();}catch{}
    },4000);
   });
   return await Promise.race([task,timeout]);
  }finally{clearTimeout(timer);}
 }
 async function serve(m){
  if(!admitted(m)){revoke();return;}
  lastCrypto=m.id;cryptoBusy=true;let result,ok=false,input=null;
  try{
   if(m.op==="begin"){vaultOp={id:m.id,kind:m.kind,step:"begin"};result=true;ok=true;}
   else if(m.op==="end"){vaultOp=null;result=true;ok=true;}
   else if(m.op==="available"){vaultOp.step="failed";result=await useStorage(()=>safeStorage.isAsyncEncryptionAvailable());ok=result===true;if(ok&&live())vaultOp.step="available";}
   else if(m.op==="encrypt"){
    vaultOp.step="used";const b=await useStorage(()=>safeStorage.encryptStringAsync(m.value));
    if(!Buffer.isBuffer(b)||!encrypted(b))throw error();
    result=Uint8Array.from(b);ok=true;
   }else{
    vaultOp.step="used";input=Buffer.from(m.value);
    const d=await useStorage(async current=>{
     const first=await safeStorage.decryptStringAsync(input);
     if(first?.shouldReEncrypt===true&&current())return safeStorage.decryptStringAsync(input);
     return first;
    });
    if(d?.shouldReEncrypt!==false||!envelope(d.result,profileId))throw error();
    result=d.result;ok=true;
   }
  }catch{ok=false;}finally{input?.fill(0);cryptoBusy=false;}
  if(!live()){revoke();return;}
  try{crypto.port1.postMessage(ok?{epoch,id:m.id,ok:true,value:result}:{epoch,id:m.id,ok:false});}catch{revoke();}
 }
 crypto.port1.on("message",m=>{void serve(m);});
 for(const port of [proof.port1,crypto.port1]){port.on("messageerror",revoke);port.on("close",revoke);}
 function transfer(){
  if(issued||!live())throw error();issued=true;
  return {workerData:{epoch,state:state.buffer,proofPort:proof.port2,cryptoPort:crypto.port2},transferList:[proof.port2,crypto.port2]};
 }
 return Object.freeze({transfer,revoke,isLive:live});
}
// Only worker-side code may wait. No Atomics.wait in the native main loop.
// Every invocation gets a fresh monotone acknowledgement; no positive cache.
export function bindAuthLaneCustody({epoch,state:buffer,proofPort,cryptoPort}={}){
 if(isMainThread||typeof epoch!=="string"||!/^[a-f0-9]{32}$/.test(epoch)||!(buffer instanceof SharedArrayBuffer)||buffer.byteLength!==16||typeof proofPort?.postMessage!=="function"||typeof cryptoPort?.postMessage!=="function")throw error();
 const state=new Int32Array(buffer);let seq=0,cryptoSeq=0,pending=null,closed=false,operation=null;
 function revoke(){if(closed)return;closed=true;operation=null;Atomics.store(state,LIVE,0);Atomics.notify(state,ACK);if(pending){const p=pending;pending=null;clearTimeout(p.timer);p.reject(error());}proofPort.close();cryptoPort.close();}
 const live=()=>!closed&&Atomics.load(state,LIVE)===1;
 function assertOwner(){
  if(!live()||seq>=MAX){revoke();return false;}
  const id=++seq,end=performance.now()+DEADLINE;
  try{
   Atomics.store(state,ALLOW,0);Atomics.store(state,REQUEST,id);proofPort.postMessage({epoch,id});
   while(live()&&Atomics.load(state,ACK)!==id){
    const remain=end-performance.now();if(remain<=0){revoke();return false;}
    const observed=Atomics.load(state,ACK);if(observed!==id)Atomics.wait(state,ACK,observed,remain);
   }
   if(!live()||performance.now()>end||Atomics.load(state,ACK)!==id||Atomics.load(state,ALLOW)!==1){revoke();return false;}
   return true;
  }catch{revoke();return false;}
 }
 cryptoPort.on("message",m=>{
  if(!pending||!live()||m?.epoch!==epoch||m.id!==pending.id||typeof m.ok!=="boolean"||!exact(m,m.ok?["epoch","id","ok","value"]:["epoch","id","ok"])){revoke();return;}
  const p=pending;pending=null;clearTimeout(p.timer);
  if(!m.ok){p.reject(error());return;}
  const v=m.value,valid=p.op==="encrypt"?encrypted(v):p.op==="decrypt"?plain(v):v===true;
  if(!valid){p.reject(error());revoke();return;}
  p.resolve(p.op==="encrypt"?Buffer.from(v):p.op==="decrypt"?{result:v,shouldReEncrypt:false}:true);
 });
 for(const port of [proofPort,cryptoPort]){port.on("messageerror",revoke);port.on("close",revoke);}
 function call(op,extra){
  if(pending||cryptoSeq>=MAX||!assertOwner())return Promise.reject(error());
  const id=++cryptoSeq;
  return new Promise((resolve,reject)=>{
   pending={id,op,resolve,reject,timer:setTimeout(revoke,5000)};
   try{cryptoPort.postMessage({epoch,id,op,...extra});}catch{revoke();}
  });
 }
 async function beginVaultOperation(k){
  if(operation||pending||!kind(k))throw error();
  const id=cryptoSeq+1;operation={id,kind:k,step:"starting"};
  try{await call("begin",{kind:k});if(!live()||operation?.id!==id)throw error();operation.step="begin";return true;}catch{operation=null;throw error();}
 }
 async function finishVaultOperation(){
  if(!operation||pending)throw error();
  const id=operation.id;try{return await call("end",{operationId:id});}finally{operation=null;}
 }
 async function available(){
  if(!operation||operation.kind==="clear"||operation.step!=="begin")throw error();
  operation.step="failed";const id=operation.id;
  const ok=await call("available",{operationId:id});if(!live()||operation?.id!==id)throw error();operation.step="available";return ok;
 }
 function cryptoCall(op,v){
  if(!operation||operation.step!=="available"||op==="encrypt"&&(operation.kind!=="replace"||!plain(v))||op==="decrypt"&&(operation.kind!=="take"||!encrypted(v)))return Promise.reject(error());
  operation.step="used";return call(op,{operationId:operation.id,value:op==="decrypt"?Uint8Array.from(v):v});
 }
 const safeStorage=Object.freeze({beginVaultOperation,finishVaultOperation,isAsyncEncryptionAvailable:available,encryptStringAsync:v=>cryptoCall("encrypt",v),decryptStringAsync:v=>cryptoCall("decrypt",v)});
 return Object.freeze({assertOwner,safeStorage,dispose:revoke});
}
