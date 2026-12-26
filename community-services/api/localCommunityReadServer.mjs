// Disposable loopback HTTP adapters only. No public bind, TLS, real auth,
// provider connection or persistent background process.
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {finished} from 'node:stream/promises';
import {FLAG_INTAKE_BODY_LIMIT} from './flagIntakeService.mjs';
const MAX_BODY=16384;
async function startLocalServer(handle,port,authenticated,binary=false,flagIntake=false){
 if(typeof handle!=='function'||!Number.isInteger(port)||port<0||port>65535)throw Error('INVALID_LOCAL_SERVER');
 let active=0,authority;
 const server=createServer({maxHeaderSize:8192,requestTimeout:10000,headersTimeout:5000,keepAliveTimeout:1000},async(req,res)=>{
  const reply=(status,code)=>{
   res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Connection':'close'});
   res.end(JSON.stringify({error:{code}}));
  };
  const names=req.rawHeaders.filter((_,i)=>i%2===0).map(k=>k.toLowerCase());
  if(names.filter(k=>k==='host').length!==1||req.headers.host!==authority||
     names.filter(k=>k==='origin').length>1||names.filter(k=>k==='sec-fetch-site').length>1||
     (req.headers.origin!==undefined&&req.headers.origin!=='http://'+authority)||
     (req.headers['sec-fetch-site']!==undefined&&!['none','same-origin'].includes(req.headers['sec-fetch-site'])))
   return reply(403,'LOCAL_ORIGIN_REQUIRED');
  if(typeof req.url!=='string'||!req.url.startsWith('/')||req.url.startsWith('//')||req.url.includes('\\')||req.url.includes('#'))return reply(400,'INVALID_REQUEST_TARGET');
  if(req.url.length>4096)return reply(414,'REQUEST_TOO_LONG');
  if(req.headers['transfer-encoding']!==undefined)return reply(400,'REQUEST_BODY_NOT_ALLOWED');
  const length=req.headers['content-length']??'0';
  if(!/^(0|[1-9][0-9]*)$/.test(length))return reply(400,'INVALID_BODY');
  const n=Number(length);
  if(n>0&&(!authenticated||!['PUT','POST'].includes(req.method)))return reply(400,'REQUEST_BODY_NOT_ALLOWED');
  const bodyLimit=flagIntake&&req.method==='POST'&&req.url==='/v1/flags/publish'?FLAG_INTAKE_BODY_LIMIT:MAX_BODY;
  if(n>bodyLimit)return reply(413,'BODY_LIMIT');
  if(authenticated&&(req.headers.cookie!==undefined||names.filter(k=>k==='authorization').length>1||names.filter(k=>k==='content-type').length>1))return reply(400,'INVALID_AUTH_HEADERS');
  if(['TRACE','TRACK'].includes(req.method))return reply(405,'METHOD_NOT_ALLOWED');
  if(binary&&req.headers.range!==undefined)return reply(400,'RANGE_NOT_SUPPORTED');
  if(active>=(binary?1:8))return reply(503,'COMMUNITY_UNAVAILABLE');
  active++;
  try{
   const headers={};let body;
   if(authenticated){
    if(req.headers.authorization!==undefined)headers.Authorization=req.headers.authorization;
    if(req.headers['content-type']!==undefined)headers['Content-Type']=req.headers['content-type'];
    if(n>0){
     req.setTimeout(5000,()=>req.destroy());
     const chunks=[];let total=0;
     for await(const chunk of req){total+=chunk.length;if(total>bodyLimit||total>n){req.destroy();return;}chunks.push(chunk);}
     if(total!==n)return reply(400,'INVALID_BODY');
     body=Buffer.concat(chunks,total);headers['Content-Length']=String(n);
    }
   }
   // The read-only adapter still strips every caller identity header. The
   // authenticated adapter forwards only explicit Bearer and body headers.
   const request=new Request('http://'+authority+req.url,{method:req.method,headers,...(body?{body}:{})});
   const response=await handle(request);
   const type=response.headers.get('content-type'),isBinary=binary&&['application/zip','image/png'].includes(type);
   let deliveryHeaders={};
   if(isBinary){
    const length=response.headers.get('content-length'),digest=response.headers.get('x-content-sha256');
    if(response.status!==200||!length||!/^[1-9][0-9]*$/.test(length)||Number(length)>(type==='application/zip'?50_000_000:2_000_000)||!digest||digest.length!==64||!/^[a-f0-9]+$/.test(digest))throw Error('INVALID_DELIVERY_HEADERS');
    deliveryHeaders={'Content-Type':type,'Content-Length':length,'X-Content-SHA256':digest,'Content-Disposition':type==='application/zip'?'attachment; filename="scenario.zip"':'inline; filename="flag.png"'};
   }else if(type!=='application/json'&&type!=='application/json; charset=utf-8')throw Error('UNSUPPORTED_RESPONSE_TYPE');
   const cap=isBinary?Number(deliveryHeaders['Content-Length']):2_000_000;
   const chunks=[];let total=0;
   if(response.body){
    const reader=response.body.getReader();
    try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>cap){await reader.cancel();throw Error('RESPONSE_TOO_LARGE');}chunks.push(value);}}
    finally{reader.releaseLock();}
   }
   const payload=Buffer.concat(chunks,total);
   if(isBinary&&(total!==cap||createHash('sha256').update(payload).digest('hex')!==deliveryHeaders['X-Content-SHA256']))throw Error('DELIVERY_INTEGRITY_FAILURE');
   res.writeHead(response.status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...(response.headers.has('allow')?{Allow:response.headers.get('allow')} :{}),...(authenticated&&response.headers.has('www-authenticate')?{'WWW-Authenticate':response.headers.get('www-authenticate')}: {}),...deliveryHeaders});
   if(binary){res.setTimeout(10000,()=>res.destroy());const done=finished(res,{cleanup:true});res.end(payload);await done;}else res.end(payload);
  }catch{if(!res.headersSent&&!res.destroyed)reply(503,'COMMUNITY_UNAVAILABLE');else res.destroy();}
  finally{active--;}
 });
 server.maxConnections=16;
 server.on('upgrade',(_req,socket)=>socket.destroy());
 server.on('connect',(_req,socket)=>socket.destroy());
 server.on('checkContinue',(_req,res)=>{res.writeHead(417,{'Connection':'close'});res.end();});
 await new Promise((resolve,reject)=>{
  server.once('error',reject);server.listen(port,'127.0.0.1',()=>{server.removeListener('error',reject);authority='127.0.0.1:'+server.address().port;resolve();});
 });
 return {baseUrl:'http://'+authority,close:()=>new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve()))};
}
export function startLocalCommunityReadServer(handle,port=0){return startLocalServer(handle,port,false);}
export function startLocalAuthenticatedCommunityServer(handle,port=0){return startLocalServer(handle,port,true);}

// Explicit read-only QA delivery listener. No credentials, uploads or range.
export function startLocalContentDeliveryServer(handle,port=0){return startLocalServer(handle,port,false,true);}

// Explicit combined disposable QA listener; no external provider or public bind.
export function startLocalFlagIntakeServer(handle,port=0){return startLocalServer(handle,port,true,true,true);}
