// Narrow, compact one-request local issuer wire. The independent issuer
// must re-resolve the exact admitted current version and decide its own lane.
// Neither the request nor this wire is a signing authorization.
import {connect,createServer} from 'node:net';
import {strictJson} from '../validation/scenarioManifest.mjs';
import {check,exact,digest} from './contentWriterContracts.mjs';
import {workshopDistributionSubject} from './workshopDistributionAdmission.mjs';
const fail='WORKSHOP_DISTRIBUTION_ISSUER_UNAVAILABLE',maxRequest=4096,maxReply=2048;
const roles=['workshop-technical','workshop-policy'];
const require=v=>check(v,fail);
function requestShape(v,role){
 require(exact(v,['schema','role','subject','nonce','policySha256'])&&v.schema==='erafield-workshop-distribution-request/1'&&roles.includes(role)&&v.role===role&&digest(v.nonce)&&digest(v.policySha256));
 return Object.freeze({schema:v.schema,role,subject:workshopDistributionSubject(v.subject),nonce:v.nonce,policySha256:v.policySha256});
}
function replyShape(v){
 require(exact(v,['statement','signature'])&&typeof v.statement==='string'&&v.statement.length>0&&v.statement.length<=1366&&/^[A-Za-z0-9_-]+$/.test(v.statement)&&typeof v.signature==='string'&&v.signature.length===86&&/^[A-Za-z0-9_-]+$/.test(v.signature));
 return Object.freeze({statement:v.statement,signature:v.signature});
}
function frame(v,max){
 const b=Buffer.from(JSON.stringify(v));require(b.length>0&&b.length<=max);
 const prefix=Buffer.alloc(4);prefix.writeUInt32BE(b.length);return Buffer.concat([prefix,b]);
}
function decoder(max){
 let b=Buffer.alloc(0),expected=null;
 return Object.freeze({push(chunk){require(chunk instanceof Uint8Array&&b.length+chunk.length<=max+4);b=Buffer.concat([b,chunk]);if(expected===null&&b.length>=4){expected=b.readUInt32BE();require(expected>0&&expected<=max);}require(expected===null||b.length<=expected+4);return expected!==null&&b.length===expected+4;},value(){require(expected!==null&&b.length===expected+4);return strictJson(b.subarray(4),max,fail);}});
}
const boundedTime=v=>Number.isSafeInteger(v)&&v>=1&&v<=6000;
export function requestWorkshopDistributionReceipt(endpoint,input,signal,{timeoutMs=5000}={}){
 require(typeof endpoint==='string'&&endpoint.length>0&&endpoint.length<=256&&!endpoint.includes('\0')&&signal instanceof AbortSignal&&!signal.aborted&&boundedTime(timeoutMs));
 const body=frame(requestShape(input,input?.role),maxRequest),scope=AbortSignal.any([signal,AbortSignal.timeout(timeoutMs)]);
 return new Promise((resolve,reject)=>{
  const socket=connect({path:endpoint,allowHalfOpen:true}),read=decoder(maxReply);
  let settled=false,complete=false;
  const finish=(ok,v)=>{if(settled)return;settled=true;scope.removeEventListener('abort',abort);socket.destroy();ok?resolve(v):reject(Error(fail));};
  const abort=()=>finish(false);scope.addEventListener('abort',abort,{once:true});if(scope.aborted){abort();return;}
  socket.once('connect',()=>{if(!settled)socket.write(body);});
  socket.on('data',b=>{try{require(!complete&&!scope.aborted);complete=read.push(b);}catch{finish(false);}});
  socket.once('end',()=>{try{require(complete&&!scope.aborted);finish(true,replyShape(read.value()));}catch{finish(false);}});
  socket.once('error',()=>finish(false));socket.once('close',()=>finish(false));
 });
}
// One active bounded operation; disconnect/timeout never opens another
// flight until the old independent assessment actually settles.
export function createWorkshopDistributionIssuerServer({role,issueReceipt,timeoutMs=5000}={}){
 require(roles.includes(role)&&typeof issueReceipt==='function'&&boundedTime(timeoutMs));
 let busy=false;
 return createServer({allowHalfOpen:true},socket=>{
  socket.on('error',()=>socket.destroy());
  if(busy){socket.destroy();return;}busy=true;
  const ctl=new AbortController(),read=decoder(maxRequest);
  let complete=false,evaluating=false,closed=false,released=false;
  const release=()=>{if(!released){released=true;clearTimeout(timer);busy=false;}};
  const timer=setTimeout(()=>{ctl.abort();socket.destroy();},timeoutMs);
  socket.once('close',()=>{closed=true;ctl.abort();if(!evaluating)release();});
  socket.on('data',chunk=>{
   try{
    require(!complete&&!closed&&!ctl.signal.aborted);complete=read.push(chunk);
    if(complete){
     const input=requestShape(read.value(),role);evaluating=true;
     void (async()=>{
      try{const receipt=await issueReceipt(input,ctl.signal);if(!closed&&!socket.destroyed&&!ctl.signal.aborted)socket.end(frame(replyShape(receipt),maxReply));}
      catch{socket.destroy();}
      finally{evaluating=false;if(closed)release();}
     })();
    }
   }catch{ctl.abort();socket.destroy();}
  });
  socket.once('end',()=>{if(!complete)socket.destroy();});
 });
}
