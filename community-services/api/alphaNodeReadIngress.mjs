// Direct Node HTTPS ingress; closed-alpha reads by default, explicit writer opt-in.
// Creates an unbound server; deployment, certificate custody and hosting are
// explicit operator concerns. No provider or writer composition by default.
import {createServer} from 'node:https';
import {createHash} from 'node:crypto';
import {isIP} from 'node:net';
import {contentReadRoute} from './contentReadRoutes.mjs';
import {workshopNonceHeader,workshopProofHeader,workshopProofLimit} from './workshopDistributionAdmission.mjs';
import {contentWriteRoute} from './contentWriteRoutes.mjs';
import {accountChallengePath,accountChallengeOrigin,accountChallengeHeaders,accountChallengeBody} from './nativeAccountChallengeDocument.mjs';
const errors={400:'INVALID_REQUEST',403:'ORIGIN_NOT_ALLOWED',404:'NOT_FOUND',405:'METHOD_NOT_ALLOWED',414:'REQUEST_TOO_LONG',503:'COMMUNITY_UNAVAILABLE'};
const statuses=new Set([200,400,401,403,404,405,414,503]);
const writerStatuses=new Set([...statuses,409,411,413,415,429]);
const productionMethods=Object.freeze({"/v1/me/privacy":Object.freeze({POST:4096}),"/v1/me/sessions":Object.freeze({POST:4096}),"/v1/staff/moderation":Object.freeze({POST:8192}),"/v1/workshop/actions":Object.freeze({POST:16384}),"/v1/me/account":Object.freeze({GET:0,POST:4096}),"/v1/me/profile":Object.freeze({GET:0,POST:4096}),"/v1/workshop/rating":Object.freeze({PUT:16384}),"/v1/workshop/bookmark":Object.freeze({PUT:16384}),"/v1/me/bookmarks":Object.freeze({GET:0}),"/v1/reports":Object.freeze({POST:16384})});
const bearer=v=>typeof v==='string'&&v.length<=8199&&/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v)&&!/[^!-~ ]/.test(v);
const rejectHeaders=new Set(['cookie','transfer-encoding','content-encoding','expect','upgrade','forwarded','x-original-url','x-rewrite-url']);
const unavailable=()=>Error('INVALID_ALPHA_INGRESS_RESPONSE');
function respond(res,status,body,extra={}){
 if(res.destroyed||res.writableEnded||res.headersSent)return;
 res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Content-Length':body.byteLength,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Connection':'close',...extra});
 res.end(body);
}
function reject(res,status){
 respond(res,status,Buffer.from(JSON.stringify({error:{code:errors[status]}})),status===405?{Allow:'GET'}:{});
}
async function payload(response,limit,allowed=statuses){
 if(!(response instanceof Response)||response.redirected||!allowed.has(response.status)||response.headers.get('cache-control')!=='no-store'||
 response.headers.get('content-type')?.split(';')[0]!=='application/json'||!response.body)throw unavailable();
 const chunks=[];let total=0;
 const reader=response.body.getReader();
 try{
  while(true){
   const {done,value}=await reader.read();if(done)break;
   if(!(value instanceof Uint8Array)||total+value.byteLength>limit){
    void reader.cancel().catch(()=>{});throw unavailable();
   }
   chunks.push(value);total+=value.byteLength;
  }
 }finally{reader.releaseLock();}
 if(total===0)throw unavailable();
 return Buffer.concat(chunks,total);
}
async function binaryPayload(response,route,nonce){
 if(!(response instanceof Response)||response.redirected||response.status!==200||
 response.headers.get('cache-control')!=='no-store'||(response.headers.get('content-type')!==route.media&&!(route.workshop&&response.headers.get('content-type')==='application/json'))||
 response.headers.has('content-encoding')||!response.body)throw unavailable();
 const declared=response.headers.get('content-length'),sha256=response.headers.get('x-content-sha256'),proof=response.headers.get(workshopProofHeader);
 if(proof!==null&&(!route.workshop||!nonce||proof.length>workshopProofLimit||!/^[A-Za-z0-9_-]+$/.test(proof))||nonce&&proof===null)throw unavailable();
 if(!declared||!/^[1-9][0-9]{0,7}$/.test(declared)||Number(declared)>route.limit||
 typeof sha256!=='string'||sha256.length!==64||!/^[a-f0-9]{64}$/.test(sha256))throw unavailable();
 const bytes=Buffer.alloc(Number(declared)),reader=response.body.getReader(),hash=createHash('sha256');let at=0,complete=false;
 try{
  while(true){const {done,value}=await reader.read();if(done)break;
   if(!(value instanceof Uint8Array)||value.byteLength>bytes.length-at)throw unavailable();
   bytes.set(value,at);hash.update(value);at+=value.byteLength;
  }
  if(at!==bytes.length||hash.digest('hex')!==sha256)throw unavailable();
  complete=true;return {bytes,sha256,proof,media:response.headers.get('content-type')};
 }finally{if(!complete)void reader.cancel().catch(()=>{});reader.releaseLock();}
}
function rejectWrite(res,status,code,extra={}){
 respond(res,status,Buffer.from(JSON.stringify({error:{code}})),extra);
}
// Pull only after the downstream owner/reservation preflight asks for bytes.
// Node retains its bounded socket buffer; no eager 50 MB body allocation here.
function uploadStream(req,length,signal){
 let iterator=null,total=0,ended=false,controller;
 const cleanup=()=>signal.removeEventListener('abort',abort);
 const stop=()=>{if(iterator)void iterator.return().catch(()=>{});};
 function abort(){
  if(ended)return;ended=true;cleanup();
  try{controller.error(Error('CONTENT_UPLOAD_ABORTED'));}catch{}
  stop();
 }
 const stream=new ReadableStream({
  start(c){controller=c;signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();},
  async pull(c){
   if(ended)return;
   try{
    iterator??=req.iterator({destroyOnReturn:false});
    const {done,value}=await iterator.next();
    if(ended)return;
    if(done){if(total!==length||req.complete!==true)throw Error('INVALID_UPLOAD_LENGTH');ended=true;cleanup();c.close();return;}
    if(!(value instanceof Uint8Array)||total+value.byteLength>length)throw Error('INVALID_UPLOAD_LENGTH');
    total+=value.byteLength;c.enqueue(value);
   }catch{if(!ended){ended=true;cleanup();c.error(Error('INVALID_UPLOAD_BODY'));stop();}}
  },
  cancel(){if(!ended){ended=true;cleanup();stop();}}
 },{highWaterMark:0});
 return {stream,release(){if(!ended){ended=true;cleanup();stop();}}};
}
export function createAlphaNodeReadIngress({origin,handle,completedTransfer=null,deadlineMs=8000,contentRead=false,contentWriter=null,writeDeadlineMs=45000,production=false,accountManagement=false,staffModeration=false,sessionControl=false,accountPrivacy=false,ordinaryWorkshop=false}={}){
 let u;try{u=new URL(origin);}catch{throw Error('INVALID_ALPHA_INGRESS');}
 if(u.protocol!=='https:'||u.origin!==origin||typeof handle!=='function'||typeof production!=='boolean'||typeof ordinaryWorkshop!=='boolean'||ordinaryWorkshop&&(!production||!contentRead)||typeof accountPrivacy!=='boolean'||accountPrivacy&&(!production||!sessionControl||!accountManagement)||typeof sessionControl!=='boolean'||sessionControl&&(!production||!accountManagement)||typeof accountManagement!=='boolean'||accountManagement&&!production||typeof staffModeration!=='boolean'||staffModeration&&(!production||!contentRead||!accountManagement)||typeof contentRead!=='boolean'||contentWriter!==null&&typeof contentWriter!=='function'||!Number.isInteger(writeDeadlineMs)||writeDeadlineMs<1||writeDeadlineMs>55000||!Number.isInteger(deadlineMs)||deadlineMs<1||deadlineMs>8000)throw Error('INVALID_ALPHA_INGRESS');
 if(completedTransfer!==null&&(!ordinaryWorkshop||typeof completedTransfer!=='function'))throw Error('INVALID_TRANSFER_COUNTER');
 // Keep both SQL and large-transfer budgets. Short bursts can wait for a
 // slot instead of making every client immediately retry a 503. At most
 // one publication may wait with its body unread. Never queue cloud data.
 let active=0,exclusive=false;
 const waiting=new Set(),publicFlights=new Map();
 const free=large=>active<2&&(!large||!exclusive);
 function take(large){active++;if(large)exclusive=true;}
 function release(large){
  active--;if(large)exclusive=false;
  for(const entry of waiting){
   if(active>=2)break;
   if(free(entry.large))entry.start();
  }
 }
 function waitForSlot(req,res,large,limit,publication){
  return new Promise(resolve=>{
   const cancel=()=>settle(false);
   const entry={large,publication,start:()=>settle(!req.aborted&&!res.destroyed)};
   const timer=setTimeout(cancel,limit);
   function settle(ok){
    if(!waiting.delete(entry))return;
    clearTimeout(timer);
    req.removeListener('aborted',cancel);res.removeListener('close',cancel);
    if(ok)take(large);
    resolve(ok);
   }
   waiting.add(entry);
   req.once('aborted',cancel);res.once('close',cancel);
  });
 }
 // Only exact anonymous public landing reads and flag previews can share
 // work. Retain nothing after the response. Apply all ingress checks first.
 const landings=new Set(['/v1/workshop?q=&sort=new&limit=24&editorial=1',
  '/v1/workshop/featured?editorial=1','/v1/flags?limit=12&v=2&page=0']);
 const budgets=new Map();let total=0,minute=-1;
 function admit(address){
  if(typeof address!=="string"||isIP(address)!==4)return false;
  const window=Math.floor(Date.now()/60000);if(window!==minute){minute=window;total=0;budgets.clear();}
  const count=budgets.get(address)??0;
  if(total>=240||count>=40||!budgets.has(address)&&budgets.size>=4096)return false;
  total++;budgets.set(address,count+1);return true;
 }
 return async function ingress(req,res){
  // This is a direct TLS endpoint, not a reverse-proxy trust configuration.
  if(req.socket?.encrypted!==true||req.httpVersion!=='1.1')return reject(res,403);
  if(production&&!admit(req.socket.remoteAddress))return rejectWrite(res,429,"RATE_LIMITED",{"Retry-After":"60"});
  const headers=new Map();
  if(!Array.isArray(req.rawHeaders)||req.rawHeaders.length%2!==0)return reject(res,400);
  let size=0;
  for(let i=0;i<req.rawHeaders.length;i+=2){
   const name=req.rawHeaders[i].toLowerCase(),value=req.rawHeaders[i+1];
   size+=Buffer.byteLength(name)+Buffer.byteLength(value)+4;
   if(size>16384||headers.has(name)||rejectHeaders.has(name)||name.startsWith('x-forwarded-'))return reject(res,400);
   headers.set(name,value);
  }
  if(headers.get('host')!==u.host||(headers.has('origin')&&headers.get('origin')!==origin)||
   (headers.has('sec-fetch-site')&&!['same-origin','none'].includes(headers.get('sec-fetch-site'))))return reject(res,403);
  // Preserve the original read-only rejection order when writes are absent.
  if(contentWriter===null&&!production){
   if(headers.has('content-length')&&headers.get('content-length')!=='0')return reject(res,400);
   if(req.method!=='GET')return reject(res,405);
  }
  const raw=req.url;
  if(typeof raw!=='string'||!raw.startsWith('/')||raw.startsWith('//')||/[^\x21-\x7e]|[\\#]/.test(raw))return reject(res,400);
  if(origin.length+raw.length>4096)return reject(res,414);
  let target;try{target=new URL(origin+raw);}catch{return reject(res,400);}
  // Reject normalization aliases before the Fetch router can see them.
  if(target.origin!==origin||target.pathname!==raw.split('?')[0]||target.pathname.includes('%'))return reject(res,400);
  // Exact static challenge document only. All TLS, direct-IP budget, host,
  // header and normalization checks above remain mandatory. No backend session.
  if(target.pathname===accountChallengePath){
   if(!production||origin!==accountChallengeOrigin)return reject(res,404);
   if(req.method!=='GET')return reject(res,405);
   if(raw!==accountChallengePath||headers.has('authorization')||headers.has('proxy-authorization')||headers.has('range')||headers.has('content-length')&&headers.get('content-length')!=='0')return reject(res,400);
   return respond(res,200,accountChallengeBody(),accountChallengeHeaders);
  }
  const readRoute=contentReadRoute(target.pathname,ordinaryWorkshop),candidate=contentWriter===null?null:contentWriteRoute(target.pathname,ordinaryWorkshop);
  if(target.pathname==='/v1/staff/moderation'&&!staffModeration)return reject(res,404);
  if(target.pathname==='/v1/me/privacy'&&!accountPrivacy)return reject(res,404);
  if(target.pathname==='/v1/me/sessions'&&!sessionControl)return reject(res,404);
  if(target.pathname==='/v1/me/account'&&(!production||!accountManagement))return reject(res,404);
  if(['/v1/workshop/actions','/v1/workshop/reviews'].includes(target.pathname)&&(!production||!contentRead))return reject(res,404);
  const extra=production&&Object.hasOwn(productionMethods,target.pathname)?productionMethods[target.pathname]:null;
  if(extra&&!Object.hasOwn(extra,req.method))return rejectWrite(res,405,"METHOD_NOT_ALLOWED",{Allow:Object.keys(extra).join(", ")});
  const extraRoute=extra?{method:req.method,limit:ordinaryWorkshop&&target.pathname==="/v1/workshop/actions"?128000:extra[req.method],media:"application/json"}:null;
  const contentWrite=candidate?.method===req.method?candidate:null;
  const write=contentWrite??extraRoute;
  // A cloud package GET is recovery, PUT is upload. No method fallback.
  if(candidate&&!write&&!(readRoute&&req.method==='GET')){
   return rejectWrite(res,405,'METHOD_NOT_ALLOWED',{Allow:readRoute&&contentRead?'GET, '+candidate.method:candidate.method});
  }
  if(!write&&req.method!=='GET')return reject(res,405);
  const route=write?null:readRoute;
  const nonce=headers.get(workshopNonceHeader);if(nonce!==undefined&&(!route?.workshop||! /^[a-f0-9]{64}$/.test(nonce)))return reject(res,400);
  if(route&&!contentRead)return reject(res,404);
  const account=target.pathname==='/v1/me/session',privateRead=account||route?.private===true;
  if((account||route||write&&target.pathname!=='/v1/me/bookmarks')&&raw.includes('?')||(route||write)&&headers.has('range'))return reject(res,400);
  let length=0;
  if(write){
   if(!bearer(headers.get('authorization')))return rejectWrite(res,401,'SESSION_INVALID',{'WWW-Authenticate':'Bearer'});
   if(write.limit){
    const value=headers.get('content-length');
    if(value===undefined)return rejectWrite(res,411,'LENGTH_REQUIRED');
    if(!/^[1-9][0-9]{0,7}$/.test(value))return reject(res,400);
    length=Number(value);if(length>write.limit)return rejectWrite(res,413,'BODY_LIMIT');
    if(headers.get('content-type')!==write.media&&!(write.kind==='workshop'&&write.op==='upload'&&headers.get('content-type')==='application/json'))return rejectWrite(res,415,'UNSUPPORTED_MEDIA_TYPE');
   }else if(headers.has('content-length')&&headers.get('content-length')!=='0')return reject(res,400);
  }else if(headers.has('content-length')&&headers.get('content-length')!=='0')return reject(res,400);
  const anonymous=production&&!write&&!headers.has('authorization');
  const landing=anonymous&&!route&&landings.has(raw);
  const flag=anonymous&&route?.binary&&route.private===false&&route.media==='image/png';
  if((landing||flag)&&publicFlights.has(raw)){
   const flight=publicFlights.get(raw);
   if(flight.followers>=12)return reject(res,503);
   flight.followers++;
   if(flag){
    // Share only the verified public PNG. Flush one socket at a time,
    // under the original slot and deadline, even when a peer is slow.
    const send=async()=>{
     const image=await flight.promise;
     if(req.aborted||res.destroyed)return;
     if(!image||image.signal.aborted)return reject(res,503);
     const {bytes,headers,signal}=image;
     await new Promise(resolve=>{
      const done=()=>{
       signal.removeEventListener('abort',cancel);
       res.removeListener('finish',done);res.removeListener('close',done);
       resolve();
      };
      const cancel=()=>{res.destroy();done();};
      signal.addEventListener('abort',cancel,{once:true});
      res.once('finish',done);res.once('close',done);
      try{respond(res,200,bytes,headers);}catch{cancel();}
     });
    };
    flight.tail=flight.tail.then(send,send);
    return flight.tail;
   }
   try{
    const body=await flight.promise;
    if(!res.destroyed&&!req.aborted)return body?respond(res,200,body):reject(res,503);
   }finally{flight.followers--;}
   return;
  }
  const large=!!(route?.binary||write);
  const publication=contentWrite?.kind==='workshop'||contentWrite?.kind==='flag';
  const queueable=production&&(account||landing||route?.media==='image/png'||extraRoute&&!contentWrite||
   publication&&![...waiting].some(entry=>entry.publication)||
   !route&&!write&&['/v1/workshop','/v1/workshop/covers','/v1/workshop/reviews','/v1/workshop/creator','/v1/workshop/featured','/v1/flags'].includes(target.pathname));
  const deadline=write?writeDeadlineMs:deadlineMs;
  const start=performance.now();
  let resolveFlight;
  if(landing||flag){
   const promise=new Promise(resolve=>{resolveFlight=resolve;});
   publicFlights.set(raw,{promise,followers:0,tail:Promise.resolve()});
  }
  function finishFlight(body){
   if(!resolveFlight)return;
   const {tail}=publicFlights.get(raw);
   publicFlights.delete(raw);
   resolveFlight(body);resolveFlight=null;
   return tail;
  }
  if(free(large))take(large);
  else if(!queueable||waiting.size>=16||!await waitForSlot(req,res,large,Math.min(write?8000:6000,Math.floor(deadline*0.75)),publication)){
   finishFlight(null);
   if(!req.aborted&&!res.destroyed)reject(res,503);
   return;
  }
  if(req.aborted||res.destroyed||performance.now()-start>=deadline){
   release(large);finishFlight(null);
   if(!req.aborted&&!res.destroyed)reject(res,503);
   return;
  }
  const controller=new AbortController();
  const disconnect=()=>{if(!res.writableEnded){controller.abort();finishFlight(null);}};
  const timer=setTimeout(()=>{controller.abort();finishFlight(null);if(route?.binary&&res.headersSent&&!res.writableFinished)res.destroy();else reject(res,503);},Math.max(1,deadline-(performance.now()-start)));
  req.once('aborted',disconnect);res.once('close',disconnect);
  let upload=null,delivered=null;
  try{
   const inputHeaders={};
   if(nonce!==undefined)inputHeaders[workshopNonceHeader]=nonce;
   if((privateRead||write)&&headers.has('authorization'))inputHeaders.Authorization=headers.get('authorization');
   if(write&&length){
    inputHeaders['Content-Type']=headers.get('content-type');inputHeaders['Content-Length']=String(length);
    upload=uploadStream(req,length,controller.signal);
   }
   const request=new Request(target,{method:req.method,headers:inputHeaders,signal:controller.signal,cache:'no-store',credentials:'omit',redirect:'error',...(upload?{body:upload.stream,duplex:'half'}:{})});
   const response=await (contentWrite?contentWriter:handle)(request);
   if(controller.signal.aborted){void response?.body?.cancel().catch(()=>{});return;}
   if(route?.binary&&response?.status===200){
    const {bytes,sha256,proof,media}=await binaryPayload(response,route,nonce);
    if(!controller.signal.aborted){
     // Hold the single binary budget until the socket has flushed or closed,
     // not just until res.end queues a potentially large buffer.
     let cleanup;
     const flushed=new Promise(resolve=>{
      const finish=()=>resolve(true),close=()=>resolve(false);
      cleanup=()=>{res.removeListener('finish',finish);res.removeListener('close',close);};
      res.once('finish',finish);res.once('close',close);
     });
     try{
      const mediaHeaders={'Content-Type':media,'Content-Disposition':route.workshop&&media==='application/json'?'attachment; filename="scenario.json"':route.disposition,'X-Content-SHA256':sha256,...(proof===null?{}:{[workshopProofHeader]:proof})};
      respond(res,200,bytes,mediaHeaders);
      const finished=await flushed;
      if(flag)await finishFlight({bytes,headers:mediaHeaders,signal:controller.signal});
      // 'close' releases the slot too, but only 'finish' confirms that all
      // bytes were handed to the socket. Never count catalogue or flag reads.
      if(finished&&res.writableFinished&&!controller.signal.aborted&&route.workshop&&completedTransfer){
       const parts=target.pathname.split('/');
       delivered={scenarioId:parts[3],versionId:parts[5]};
      }
     }finally{cleanup();}
    }
   }else{
    const body=await payload(response,write?target.pathname==="/v1/me/bookmarks"?2_000_000:target.pathname==='/v1/me/privacy'?524288:target.pathname==='/v1/me/sessions'?16384:target.pathname==='/v1/staff/moderation'?512_000:target.pathname==='/v1/workshop/actions'?256_000:4096:route?(response?.status===200?route.limit:4096):account?4096:2_000_000,write?writerStatuses:statuses);
    if(landing&&!controller.signal.aborted&&response.status===200)finishFlight(body);
    if(!controller.signal.aborted)respond(res,response.status,body,response.status===401?{'WWW-Authenticate':'Bearer'}:response.status===405?{Allow:write?.method??'GET'}:{});
   }
  }catch{if(!controller.signal.aborted)reject(res,503);}
  finally{
   // A deadline/disconnect stops delivery, not ownership of a still-running
   // SQL scope. Never release its capacity until the handler has settled.
   upload?.release();clearTimeout(timer);req.removeListener('aborted',disconnect);res.removeListener('close',disconnect);finishFlight(null);release(large);
  }
  // Release transfer capacity first. A metrics outage cannot retract a file
  // or trigger a second send, and an ambiguous commit must not be retried.
  if(delivered){
   try{await completedTransfer(delivered);}
   catch{console.warn('Workshop transfer count could not be recorded.');}
  }
 };
}
export function createAlphaNodeReadServer({origin,handle,completedTransfer=null,deadlineMs,tls,contentRead=false,contentWriter=null,writeDeadlineMs=45000,production=false,accountManagement=false,staffModeration=false,sessionControl=false,accountPrivacy=false,ordinaryWorkshop=false}={}){
 const ingress=createAlphaNodeReadIngress({origin,handle,completedTransfer,deadlineMs,contentRead,contentWriter,writeDeadlineMs,production,accountManagement,staffModeration,sessionControl,accountPrivacy,ordinaryWorkshop});
 if(!tls||typeof tls!=='object'||!tls.key||!tls.cert||Object.keys(tls).some(k=>!['key','cert'].includes(k)))throw Error('INVALID_ALPHA_TLS_CONFIGURATION');
 const server=createServer({key:tls.key,cert:tls.cert,minVersion:'TLSv1.2',maxHeaderSize:16384,headersTimeout:5000,requestTimeout:contentWriter===null?10000:60000,keepAliveTimeout:1000,connectionsCheckingInterval:1000},(req,res)=>{void ingress(req,res).catch(()=>res.destroy());});
 server.maxConnections=16;
 server.maxRequestsPerSocket=1;
 server.setTimeout(contentWriter===null?10000:60000,socket=>socket.destroy());
 server.on('upgrade',(_req,socket)=>socket.destroy());
 server.on('connect',(_req,socket)=>socket.destroy());
 server.on('clientError',(_error,socket)=>socket.destroy());
 server.on('checkContinue',(_req,res)=>reject(res,400));
 server.on('checkExpectation',(_req,res)=>reject(res,400));
 return server;
}
