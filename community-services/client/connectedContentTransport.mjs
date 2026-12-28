// Trusted Node transport for the exact Community API authority. Separate from
// AI, provider Auth, browser fetch and the public catalogue registration.
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import {contentWriteRoute} from '../api/contentWriteRoutes.mjs';
import {contentReadRoute} from '../api/contentReadRoutes.mjs';
import {workshopNonceHeader,workshopProofHeader,workshopProofLimit} from '../api/workshopDistributionAdmission.mjs';
import {communityLifecycleRoute} from '../api/nativeLifecycleRoutePolicy.mjs';
const origin='https://api.erafield.net',host='api.erafield.net';
const fail=()=>Error('CONNECTED_CONTENT_TRANSPORT_UNAVAILABLE');
const check=v=>{if(!v)throw fail();};
const bearer=v=>typeof v==='string'&&v.length<=8199&&/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v)&&!/[^\x21-\x7e ]/.test(v);
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export function publicIPv4(address){
 if(net.isIP(address)!==4)return false;
 const [a,b,c]=address.split('.').map(Number);
 return a>0&&a<224&&a!==10&&a!==127&&!(a===100&&b>=64&&b<=127)&&!(a===169&&b===254)&&!(a===172&&b>=16&&b<=31)&&
 !(a===192&&(b===168||b===0&&(c===0||c===2)||b===88&&c===99))&&!(a===198&&(b===18||b===19||b===51&&c===100))&&!(a===203&&b===0&&c===113);
}
function route(input,productionAccounts,accountManagement,workshopLifecycle,staffModeration,sessionControl,accountPrivacy,fullContent,workshopOnly,ordinaryWorkshop,portableSaves){
 check(input instanceof Request&&input.credentials==='omit'&&input.redirect==='error'&&input.cache==='no-store'&&!input.signal.aborted);
 const u=new URL(input.url);
 check(!workshopOnly||portableSaves&&contentReadRoute(u.pathname,true)?.portable||!(u.pathname==='/v1/me/cloud'||u.pathname.startsWith('/v1/me/cloud/')));
 const lifecycle=communityLifecycleRoute(u,input.method,{workshopLifecycle,staffModeration,ordinaryWorkshop});
 check(u.origin===origin&&!u.username&&!u.password&&!u.hash&&(lifecycle||!input.url.includes('?'))&&!u.pathname.includes('%'));
 const w=workshopLifecycle&&!fullContent?null:contentWriteRoute(u.pathname,ordinaryWorkshop),r=workshopLifecycle&&!fullContent?null:contentReadRoute(u.pathname,portableSaves);
 const profile=productionAccounts&&(u.pathname==='/v1/me/profile'||accountManagement&&u.pathname==='/v1/me/account')&&['GET','POST'].includes(input.method);
 const sessions=sessionControl&&u.pathname==='/v1/me/sessions'&&input.method==='POST';
 const privacy=accountPrivacy&&u.pathname==='/v1/me/privacy'&&input.method==='POST';
 check(w?.kind!=='flag'||ordinaryWorkshop&&portableSaves&&input.method==='POST');
 const write=sessions||privacy?{limit:4096,media:'application/json'}:lifecycle?.requestLimit?{limit:lifecycle.requestLimit,media:'application/json'}:w?.method===input.method?w:profile&&input.method==='POST'?{limit:4096,media:'application/json'}:null;
 const read=lifecycle&&!lifecycle.requestLimit?{private:false,binary:false,limit:lifecycle.responseLimit}:!write&&input.method==='GET'?r:null;
 const account=input.method==='GET'&&u.pathname==='/v1/me/session'||profile;
 check(write||read||account);
 // Flags have a separate image client. Only ZIP and cloud list here.
 check(!read||!read.binary||read.media==='application/zip');
 const privateRoute=!!write||!!account||read?.private===true;
 const nonce=input.headers.get(workshopNonceHeader);check(nonce===null||!ordinaryWorkshop&&read?.workshop&&digest(nonce));
 const keys=['accept',...(nonce===null?[]:[workshopNonceHeader]),...(privateRoute?['authorization']:[]),...(write?.limit?['content-type','content-length']:[])];
 check([...input.headers.keys()].every(k=>keys.includes(k))&&(!privateRoute||bearer(input.headers.get('authorization')))&&
 (ordinaryWorkshop&&read?.workshop?['application/zip','application/json'].includes(input.headers.get('accept')):input.headers.get('accept')===(read?.binary?'application/zip':'application/json')));
 let length=0;
 if(write?.limit){
  const n=input.headers.get('content-length');
  check(input.body&&n&&/^[1-9][0-9]{0,7}$/.test(n)&&Number(n)<=write.limit&&(ordinaryWorkshop&&write.kind==='workshop'&&write.op==='upload'?['application/json','application/zip'].includes(input.headers.get('content-type')):input.headers.get('content-type')===write.media));
  length=Number(n);
 }else check(!input.body&&!input.headers.has('content-length')&&!input.headers.has('content-type'));
 return {u,write,read,account,length,privateRoute,lifecycle,sessions,privacy,nonce,media:ordinaryWorkshop&&read?.workshop?input.headers.get('accept'):'application/zip'};
}
function vettedLookup(lookup,signal){
 return (hostname,options,callback)=>{
  if(hostname!==host||signal.aborted){callback(fail());return;}
  lookup(hostname,{family:4,all:true,verbatim:true},(error,rows)=>{
   if(error||signal.aborted||!Array.isArray(rows)||!rows.length||rows.length>32||!rows.every(r=>r?.family===4&&publicIPv4(r.address))){callback(fail());return;}
   if(options?.all)callback(null,rows.map(r=>({address:r.address,family:4})));
   else callback(null,rows[0].address,4);
  });
 };
}
function project(res,route){
 const out=new Headers(),seen=new Set();
 check(Array.isArray(res.rawHeaders)&&res.rawHeaders.length%2===0);
 for(let i=0;i<res.rawHeaders.length;i+=2){
  const k=res.rawHeaders[i].toLowerCase(),v=res.rawHeaders[i+1];
  if(['content-type','cache-control','content-length','content-encoding','transfer-encoding','location','set-cookie','x-content-sha256',workshopProofHeader].includes(k)){
   check(!seen.has(k));seen.add(k);out.set(k,v);
  }
 }
 const status=res.statusCode,success=status===200,binary=success&&route.read?.binary===true;
 check(success||Number.isInteger(status)&&status>=400&&status<=599);
 check(out.get('cache-control')==='no-store'&&!out.has('location')&&!out.has('set-cookie')&&!out.has('content-encoding')&&
 (!out.has('transfer-encoding')||out.get('transfer-encoding')==='chunked')&&!(out.has('content-length')&&out.has('transfer-encoding')));
 const max=success?(route.privacy?524288:route.sessions?16384:route.lifecycle?.responseLimit??route.read?.limit??4096):4096,declared=out.get('content-length');
 check(declared===null||/^[1-9][0-9]{0,7}$/.test(declared)&&Number(declared)<=max);
 const proof=out.get(workshopProofHeader);
 check(proof===null||binary&&route.read?.workshop&&route.nonce!==null&&proof.length<=workshopProofLimit&&/^[A-Za-z0-9_-]+$/.test(proof));
 if(binary&&route.nonce!==null)check(proof!==null);
 if(binary)check(declared!==null&&out.get('content-type')===route.media&&digest(out.get('x-content-sha256')));
 else check(out.get('content-type')?.split(';')[0]==='application/json'&&!out.has('x-content-sha256'));
 const headers={'Cache-Control':'no-store','Content-Type':out.get('content-type'),...(declared===null?{}:{'Content-Length':declared}),...(binary?{'X-Content-SHA256':out.get('x-content-sha256')}:{}) ,...(proof===null?{}:{[workshopProofHeader]:proof})};
 return {status,max,declared,headers};
}
async function requestBytes(input,length,signal){
 if(!length)return null;
 const reader=input.body.getReader(),out=Buffer.alloc(length);let at=0,done=false;
 const abort=()=>{void reader.cancel().catch(()=>{});};
 signal.addEventListener('abort',abort,{once:true});
 try{
  for(;;){check(!signal.aborted);const next=await reader.read();check(!signal.aborted);if(next.done)break;
   check(next.value instanceof Uint8Array&&at+next.value.length<=length);out.set(next.value,at);at+=next.value.length;}
  check(at===length);done=true;return out;
 }finally{signal.removeEventListener('abort',abort);if(!done)void reader.cancel().catch(()=>{});reader.releaseLock();}
}
export function createConnectedContentTransport({productionAccounts=false,accountManagement=false,workshopLifecycle=false,staffModeration=false,sessionControl=false,accountPrivacy=false,fullContent=false,workshopOnly=false,ordinaryWorkshop=false,portableSaves=false,attemptDiagnostic=null,request=(...args)=>https.request(...args),lookup=(...args)=>dns.lookup(...args)}={}){
 check(typeof portableSaves==="boolean"&&(!portableSaves||ordinaryWorkshop));
 check((attemptDiagnostic===null||ordinaryWorkshop&&typeof attemptDiagnostic==='function')&&typeof ordinaryWorkshop==='boolean'&&(!ordinaryWorkshop||workshopOnly)&&typeof workshopOnly==='boolean'&&(!workshopOnly||fullContent)&&typeof fullContent==='boolean'&&(!fullContent||productionAccounts&&accountManagement&&workshopLifecycle)&&typeof accountPrivacy==='boolean'&&(!accountPrivacy||sessionControl&&productionAccounts&&accountManagement)&&typeof sessionControl==='boolean'&&(!sessionControl||productionAccounts&&accountManagement)&&typeof productionAccounts==='boolean'&&typeof accountManagement==='boolean'&&(!accountManagement||productionAccounts)&&typeof workshopLifecycle==='boolean'&&typeof staffModeration==='boolean'&&(!workshopLifecycle||productionAccounts&&accountManagement)&&(!staffModeration||workshopLifecycle)&&typeof request==='function'&&typeof lookup==='function');
 let active=0,large=false,disposed=false;const lifetime=new AbortController();
 async function send(input){
  // Opt-in bounded diagnostics for the exact read-only ordinary publication attempt route.
  const u=input instanceof Request?new URL(input.url):null,w=u?.origin===origin?contentWriteRoute(u.pathname,ordinaryWorkshop):null;
  const observed=ordinaryWorkshop&&attemptDiagnostic!==null&&input instanceof Request&&input.method==='GET'&&w?.kind==='workshop'&&w.op==='attempt';
  const report=(stage,status=null,code=null)=>{if(observed)try{attemptDiagnostic(Object.freeze({stage,status,code}));}catch{}};
  const knownCodes=new Set(["NOT_FOUND","SESSION_INVALID","COMMUNITY_UNAVAILABLE","CONTENT_WRITER_BUSY","WRITE_RECONCILIATION_REQUIRED","INVALID_CONTENT_TARGET","NOT_OWNER","ACCOUNT_INACTIVE","PUBLISHING_RESTRICTED","INVALID_BODY","INVALID_REQUEST","METHOD_NOT_ALLOWED","ORIGIN_NOT_ALLOWED","UNRECOGNIZED"]);
  let httpStatus=null,r;
  report('transport_entered');
  try{check(!disposed&&process.env.NODE_TLS_REJECT_UNAUTHORIZED!=='0');r=route(input,productionAccounts,accountManagement,workshopLifecycle,staffModeration,sessionControl,accountPrivacy,fullContent,workshopOnly,ordinaryWorkshop,portableSaves);}catch(e){report('route_rejected');throw e;}
  const heavy=!!r.write||r.read?.binary===true;
  if(!(active<2&&(!heavy||!large))){report('capacity_busy');throw fail();}active++;if(heavy)large=true;
  const signal=AbortSignal.any([input.signal,lifetime.signal,AbortSignal.timeout(r.lifecycle?29500:r.write?58000:r.read?.binary?29000:9500)]);
  try{
   const body=await requestBytes(input,r.length,signal);check(!signal.aborted);
   return await new Promise((resolve,reject)=>{
    let req,res,finished=false;
    const finish=(error,value)=>{
     if(finished)return;finished=true;signal.removeEventListener('abort',abort);
     if(error){res?.destroy();req?.destroy();reject(fail());}else resolve(value);
    };
    const abort=()=>finish(fail());signal.addEventListener('abort',abort,{once:true});
    if(signal.aborted){abort();return;}
    try{
     const headers=Object.fromEntries(input.headers);headers['Accept-Encoding']='identity';headers['Cache-Control']='no-store';
     report('request_invoked');
     req=request(r.u,{method:input.method,agent:false,family:4,autoSelectFamily:false,servername:host,rejectUnauthorized:true,minVersion:'TLSv1.2',maxHeaderSize:16384,lookup:vettedLookup(lookup,signal),signal,headers},incoming=>{
      res=incoming;httpStatus=Number.isInteger(res.statusCode)&&res.statusCode>=100&&res.statusCode<=599?res.statusCode:null;report('response_received',httpStatus);res.on('error',()=>finish(fail()));res.on('aborted',()=>finish(fail()));res.on('close',()=>{if(!finished)finish(fail());});
      if(finished){res.destroy();return;}
      try{
       const p=project(res,r),chunks=[];let total=0;
       res.on('data',chunk=>{if(finished)return;if(!Buffer.isBuffer(chunk)||total+chunk.length>p.max){finish(fail());return;}chunks.push(chunk);total+=chunk.length;});
       res.on('end',()=>{try{check(!signal.aborted&&res.complete===true&&total>0&&(p.declared===null||total===Number(p.declared)));
        const bytes=Buffer.concat(chunks,total);
        let code=null;
        if(observed&&p.status!==200){code='UNRECOGNIZED';try{const v=JSON.parse(bytes.toString('utf8'));if(v&&Object.keys(v).length===1&&v.error&&Object.keys(v.error).length===1&&knownCodes.has(v.error.code))code=v.error.code;}catch{}}
        const response=new Response(bytes,{status:p.status,headers:p.headers});report('response_accepted',p.status,code);finish(null,response);}catch{finish(fail());}});
      }catch{finish(fail());}
     });
     if(httpStatus===null)report('request_created');
     req.on('error',()=>finish(fail()));
     if(finished||signal.aborted){req.destroy();abort();return;}req.end(body??undefined);
    }catch{finish(fail());}
   });
  }catch(e){report('transport_failed',httpStatus);throw e;}finally{active--;if(heavy)large=false;}
 }
 return Object.freeze({request:send,dispose(){disposed=true;lifetime.abort();}});
}
