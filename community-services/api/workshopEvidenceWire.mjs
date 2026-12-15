// Narrow private IPC: exact current Workshop pair OR exact archive. No
// arbitrary path, digest lookup, mutation, credential, or public HTTP route.
import {connect,createServer} from 'node:net';
import {strictJson} from '../validation/scenarioManifest.mjs';
import {check,exact,digest,uuid} from './contentWriterContracts.mjs';
import {workshopEvidenceTarget} from './workshopCurrentEvidence.mjs';
const fail='WORKSHOP_EVIDENCE_WIRE_UNAVAILABLE',require=v=>check(v,fail);
const maxReq=1024,maxPair=3_500_000,maxArchive=50_000_000,maxChunks=16384;
const timeoutOk=v=>Number.isSafeInteger(v)&&v>=1&&v<=6000;
function requestShape(v){
 require(exact(v,['schema','scenarioId','versionId','nonce','operation'])&&v.schema==='erafield-workshop-evidence-read/1'&&[v.scenarioId,v.versionId].every(uuid)&&digest(v.nonce)&&['archive','evidence'].includes(v.operation));return v;
}
function encodeReply(r,operation){
 const archive=operation==='archive',keys=['record','nonce','operation',archive?'archive':'pair'];
 require(exact(r,keys)&&r.operation===operation&&digest(r.nonce));const record=workshopEvidenceTarget(r.record);
 const h=Buffer.from(JSON.stringify({record,nonce:r.nonce,operation,...(archive?{}:{pair:r.pair})}));
 require(h.length>0&&h.length<=(archive?maxReq:maxPair)&&(!archive||r.archive instanceof Uint8Array&&r.archive.length===record.bytes));
 const pre=Buffer.alloc(4);pre.writeUInt32BE(h.length);return archive?[pre,h,r.archive]:[pre,h];
}
function decodeReply(b,input){
 require(b.length>=5);const n=b.readUInt32BE(),archive=input.operation==='archive';
 require(n>0&&n<=(archive?maxReq:maxPair)&&n+4<=b.length);
 const h=strictJson(b.subarray(4,n+4),archive?maxReq:maxPair,fail);
 require(exact(h,['record','nonce','operation',...(archive?[]:['pair'])])&&h.nonce===input.nonce&&h.operation===input.operation);
 const record=workshopEvidenceTarget(h.record);
 require(record.scenarioId===input.scenarioId&&record.versionId===input.versionId&&(archive?b.length-n-4===record.bytes:b.length===n+4));
 return archive?{...h,archive:b.subarray(n+4)}:h;
}
export function requestWorkshopEvidence(endpoint,input,signal,{timeoutMs=3000}={}){
 require(typeof endpoint==='string'&&endpoint.length>0&&endpoint.length<=256&&!endpoint.includes('\0')&&signal instanceof AbortSignal&&!signal.aborted&&timeoutOk(timeoutMs));
 const body=Buffer.from(JSON.stringify(requestShape(input)));require(body.length<=maxReq);
 const prefix=Buffer.alloc(4);prefix.writeUInt32BE(body.length);const scope=AbortSignal.any([signal,AbortSignal.timeout(timeoutMs)]);
 return new Promise((resolve,reject)=>{
  const socket=connect({path:endpoint,allowHalfOpen:true}),chunks=[];let total=0,settled=false;
  const max=input.operation==='archive'?maxArchive+maxReq+4:maxPair+4;
  const finish=(ok,value)=>{if(settled)return;settled=true;scope.removeEventListener('abort',abort);socket.destroy();ok?resolve(value):reject(Error(fail));};
  const abort=()=>finish(false);scope.addEventListener('abort',abort,{once:true});if(scope.aborted){abort();return;}
  socket.once('connect',()=>{if(!settled)socket.write(Buffer.concat([prefix,body]));});
  socket.on('data',chunk=>{if(settled)return;total+=chunk.length;if(total>max||chunks.length>=maxChunks){finish(false);return;}chunks.push(chunk);});
  socket.once('end',()=>{try{require(!scope.aborted);finish(true,decodeReply(Buffer.concat(chunks,total),input));}catch{finish(false);}});
  socket.once('error',()=>finish(false));socket.once('close',()=>finish(false));
 });
}
export function createWorkshopEvidenceWireServer({read,timeoutMs=3000}={}){
 require(typeof read==='function'&&timeoutOk(timeoutMs));let active=0;
 return createServer({allowHalfOpen:true},socket=>{
  socket.on('error',()=>socket.destroy());if(active>=2){socket.destroy();return;}active++;
  const ctl=new AbortController();let b=Buffer.alloc(0),started=false,running=false,closed=false,released=false;
  const release=()=>{if(!released){released=true;clearTimeout(timer);active--;}};
  const timer=setTimeout(()=>{ctl.abort();socket.destroy();},timeoutMs);
  socket.once('close',()=>{closed=true;ctl.abort();if(!running)release();});
  socket.once('end',()=>{if(!started)socket.destroy();});
  socket.on('data',chunk=>{
   try{
    require(!started&&!closed&&!ctl.signal.aborted&&b.length+chunk.length<=maxReq+4);b=Buffer.concat([b,chunk]);
    if(b.length<4)return;const n=b.readUInt32BE();require(n>0&&n<=maxReq&&b.length<=n+4);if(b.length<n+4)return;
    const input=requestShape(strictJson(b.subarray(4),maxReq,fail));started=true;running=true;
    void(async()=>{try{
     const r=await read(input,ctl.signal);require(!ctl.signal.aborted&&!closed&&r.nonce===input.nonce);
     const parts=encodeReply(r,input.operation);for(const p of parts.slice(0,-1)){if(!socket.write(p))await new Promise((resolve,reject)=>{const done=()=>{socket.removeListener('close',stop);resolve();};const stop=()=>{socket.removeListener('drain',done);reject(Error(fail));};socket.once('drain',done);socket.once('close',stop);if(socket.destroyed)stop();});require(!ctl.signal.aborted);}socket.end(parts.at(-1));
    }catch{socket.destroy();}finally{running=false;if(closed)release();}})();
   }catch{ctl.abort();socket.destroy();}
  });
 });
}
