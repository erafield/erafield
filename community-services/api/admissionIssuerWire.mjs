// Bounded one-request, one-response binary framing over local stream sockets.
// No URL, executable, provider token, private signing key or upload path is sent.
import {createHash} from 'node:crypto';
import {connect,createServer} from 'node:net';
import {strictJson} from '../validation/scenarioManifest.mjs';
import {check,exact,digest,size} from './contentWriterContracts.mjs';
import {admissionRoles} from './admissionAuthorityPolicy.mjs';
const hash=v=>createHash('sha256').update(v).digest('hex');
const fail='ADMISSION_ISSUER_UNAVAILABLE',maxHeader=32768,maxResponse=1400000,maxRequest=4+maxHeader+50000000,maxChunks=16384;
const roleKind=role=>role.startsWith('workshop-')?'workshop':'cloud';
const maxTime=v=>Number.isSafeInteger(v)&&v>=1&&v<=30000;
function header(input){
 const {role,subject,subjectSha256,bytes}=input??{};
 check(admissionRoles.includes(role)&&exact(subject,['schema','kind','binding','source'])&&subject.schema==='erafield-admission-subject/1'&&subject.kind===roleKind(role)&&digest(subjectSha256)&&bytes instanceof Uint8Array&&size(bytes.length)&&hash(JSON.stringify(subject))===subjectSha256,fail);
 const archiveSha256=hash(bytes),workshop=subject.kind==='workshop';
 check(subject.binding?.[workshop?'packageSha256':'saveSha256']===archiveSha256&&subject.binding?.[workshop?'packageBytes':'saveBytes']===bytes.length,fail);
 const h={schema:'erafield-issuer-request/1',role,subjectSha256,subject,archiveBytes:bytes.length,archiveSha256};
 const b=Buffer.from(JSON.stringify(h));check(b.length<=maxHeader,fail);return b;
}
export function encodeIssuerRequest(input){
 const b=header(input),prefix=Buffer.alloc(4);prefix.writeUInt32BE(b.length);
 return Buffer.concat([prefix,b,input.bytes]);
}
export function decodeIssuerRequest(frame,role){
 check(frame instanceof Uint8Array&&frame.length>=5&&frame.length<=maxRequest&&admissionRoles.includes(role),fail);
 const b=Buffer.from(frame),n=b.readUInt32BE();check(n>0&&n<=maxHeader&&n+4<b.length,fail);
 const h=strictJson(b.subarray(4,n+4),maxHeader,fail);
 check(exact(h,['schema','role','subjectSha256','subject','archiveBytes','archiveSha256'])&&h.schema==='erafield-issuer-request/1'&&h.role===role&&size(h.archiveBytes)&&h.archiveBytes===b.length-n-4&&digest(h.archiveSha256),fail);
 const input={role:h.role,subject:h.subject,subjectSha256:h.subjectSha256,bytes:b.subarray(n+4)};
 check(header(input).equals(b.subarray(4,n+4)),fail);
 return Object.freeze(input);
}
function boundedBytes(b,max,min=1){check(b instanceof Uint8Array&&b.length>=min&&b.length<=max,fail);return Buffer.from(b);}
function decodeBase64(v,max,min=1){
 check(typeof v==='string'&&v.length>0&&v.length<=Math.ceil(max/3)*4,fail);
 const b=Buffer.from(v,'base64');check(b.length>=min&&b.length<=max&&b.toString('base64')===v,fail);return b;
}
export function encodeIssuerResponse(v){
 if(v===null)return Buffer.from('{"schema":"erafield-issuer-response/1","status":"denied"}');
 check(exact(v,['statement','signature','evidence']),fail);
 const s=boundedBytes(v.statement,16384),sig=boundedBytes(v.signature,64,64),e=boundedBytes(v.evidence,1000000);
 const b=Buffer.from(JSON.stringify({schema:'erafield-issuer-response/1',status:'receipt',statement:s.toString('base64'),signature:sig.toString('base64'),evidence:e.toString('base64')}));
 check(b.length<=maxResponse,fail);return b;
}
export function decodeIssuerResponse(b){
 const v=strictJson(b,maxResponse,fail);
 check(exact(v,['schema','status','statement','signature','evidence'])&&v.schema==='erafield-issuer-response/1'&&v.status==='receipt',fail);
 return Object.freeze({statement:decodeBase64(v.statement,16384),signature:decodeBase64(v.signature,64,64),evidence:decodeBase64(v.evidence,1000000)});
}
// Unbranded low-level wire primitive, also used by disposable process tests.
// EOF is required. A partial response, extra bytes, abort or timeout is denial.
export async function requestIssuerReceipt(endpoint,input,{timeoutMs=15000}={}){
 check(typeof endpoint==='string'&&endpoint.length>0&&endpoint.length<=256&&!endpoint.includes('\0')&&input?.signal instanceof AbortSignal&&maxTime(timeoutMs),fail);
 const signal=AbortSignal.any([input.signal,AbortSignal.timeout(timeoutMs)]);
 check(!signal.aborted,fail);const payload=encodeIssuerRequest(input);
 return new Promise((resolve,reject)=>{
  const chunks=[];let total=0,settled=false;
  const socket=connect({path:endpoint,allowHalfOpen:true});
  const finish=(ok,value)=>{if(settled)return;settled=true;signal.removeEventListener('abort',abort);socket.destroy();ok?resolve(value):reject(Error(fail));};
  const abort=()=>finish(false);
  signal.addEventListener('abort',abort,{once:true});
  if(signal.aborted){abort();return;}
  socket.once('connect',()=>{if(!settled)socket.write(payload);});
  socket.on('data',b=>{if(settled)return;total+=b.length;if(total>maxResponse||chunks.length>=maxChunks){finish(false);return;}chunks.push(b);});
  socket.once('end',()=>{try{check(!signal.aborted&&total>0,fail);finish(true,decodeIssuerResponse(Buffer.concat(chunks,total)));}catch{finish(false);}});
  socket.once('error',()=>finish(false));socket.once('close',()=>finish(false));
 });
}
// Independent-process server primitive. Only the externally reviewed issuer
// may supply its assessment callback. No default positive receipt or key.
export function createIssuerWireServer({role,issueReceipt,timeoutMs=20000}={}){
 check(admissionRoles.includes(role)&&typeof issueReceipt==='function'&&maxTime(timeoutMs),fail);
 let occupied=false;
 return createServer({allowHalfOpen:true,pauseOnConnect:false},socket=>{
  socket.on('error',()=>socket.destroy());
  if(occupied){socket.destroy();return;}occupied=true;
  const ctl=new AbortController(),timer=setTimeout(()=>{ctl.abort();socket.destroy();},timeoutMs);
  const chunks=[];let total=0,evaluating=false,closed=false,released=false,headerLength=null,expectedLength=null,complete=false;
  function release(){if(released)return;released=true;clearTimeout(timer);occupied=false;}
  socket.once('close',()=>{closed=true;ctl.abort();if(!evaluating)release();});
  // Parse the length-framed request without a client half-close. Windows
  // named pipes may tear down the bidirectional handle on shutdown.
  socket.on('data',b=>{
   if(complete||closed||ctl.signal.aborted){ctl.abort();socket.destroy();return;}
   total+=b.length;if(total>maxRequest||chunks.length>=maxChunks){ctl.abort();socket.destroy();return;}chunks.push(b);
   try{
    if(headerLength===null&&total>=4){headerLength=Buffer.concat(chunks,total).readUInt32BE();check(headerLength>0&&headerLength<=maxHeader,fail);}
    if(headerLength!==null&&expectedLength===null&&total>=headerLength+4){const h=strictJson(Buffer.concat(chunks,total).subarray(4,headerLength+4),maxHeader,fail);check(size(h.archiveBytes),fail);expectedLength=headerLength+4+h.archiveBytes;}
    if(expectedLength!==null){check(total<=expectedLength,fail);if(total===expectedLength){complete=true;void evaluate();}}
   }catch{ctl.abort();socket.destroy();}
  });
  socket.once('end',()=>{if(!complete)socket.destroy();});
  async function evaluate(){
   if(closed||ctl.signal.aborted)return; evaluating=true;
   try{
    const input=decodeIssuerRequest(Buffer.concat(chunks,total),role);chunks.length=0;
    const r=await issueReceipt(Object.freeze({...input,signal:ctl.signal}));
    if(!closed&&!socket.destroyed&&!ctl.signal.aborted)socket.end(encodeIssuerResponse(r));
   }catch{socket.destroy();}
   finally{evaluating=false;if(closed)release();}
  }
 });
}
