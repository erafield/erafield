// Trusted native catalogue transport. Public GET only. No ambient fetch,
// credentials, generic proxy or renderer capability. Construct only after
// independent connected-entry admission; this module does not admit a launcher.
import https from "node:https";
import dns from "node:dns";
import net from "node:net";
import {CATALOGUE_SERVICE_ORIGIN,isFlagImagePath,parsePublicCatalogueTarget} from "./erafieldPublicCatalogueContract.js";
const host=new URL(CATALOGUE_SERVICE_ORIGIN).hostname;
const unavailable=()=>Error("COMMUNITY_TRANSPORT_UNAVAILABLE");
const check=v=>{if(!v)throw unavailable();};
// Conservative public IPv4 subset. Reject special-use, shared, documentation,
// benchmark, private, loopback and multicast/reserved networks. No IPv6 fallback.
export function isCommunityPublicIPv4(address){
 if(net.isIP(address)!==4)return false;
 const [a,b,c]=address.split(".").map(Number);
 return a>0&&a<224&&a!==10&&a!==127&&!(a===100&&b>=64&&b<=127)&&
 !(a===169&&b===254)&&!(a===172&&b>=16&&b<=31)&&
 !(a===192&&(b===168||b===0&&(c===0||c===2)||b===88&&c===99))&&
 !(a===198&&(b===18||b===19||b===51&&c===100))&&!(a===203&&b===0&&c===113);
}
function checkedLookup(base,signal){
 return (hostname,options,callback)=>{
  if(hostname!==host||signal.aborted){callback(unavailable());return;}
  base(hostname,{family:4,all:true,verbatim:true},(error,rows)=>{
   if(error||signal.aborted||!Array.isArray(rows)||!rows.length||rows.length>32||
     !rows.every(r=>r?.family===4&&isCommunityPublicIPv4(r.address))){callback(unavailable());return;}
   // Return only vetted addresses from this single lookup; no second resolution.
   if(options?.all)callback(null,rows.map(r=>({address:r.address,family:4})));
   else callback(null,rows[0].address,4);
  });
 };
}
function projectHeaders(res,type){
 const headers=new Headers(),seen=new Set();
 check(Array.isArray(res.rawHeaders)&&res.rawHeaders.length%2===0);
 for(let i=0;i<res.rawHeaders.length;i+=2){
  const k=res.rawHeaders[i].toLowerCase(),v=res.rawHeaders[i+1];
  if(["content-type","cache-control","content-length","content-encoding","transfer-encoding","location","set-cookie"].includes(k)){
   check(!seen.has(k));seen.add(k);headers.set(k,v);
  }
 }
 check(headers.get("cache-control")==="no-store"&&headers.get("content-type")?.split(";")[0]===type&&
 !headers.has("location")&&!headers.has("set-cookie")&&!headers.has("content-encoding")&&
 (!headers.has("transfer-encoding")||headers.get("transfer-encoding")==="chunked")&&
 !(headers.has("content-length")&&headers.has("transfer-encoding")));
 return headers;
}
export function createNativePublicCatalogueTransport({request=(...args)=>https.request(...args),lookup=(...args)=>dns.lookup(...args),deadlineMs=10000}={}){
 check(typeof request==="function"&&typeof lookup==="function"&&Number.isSafeInteger(deadlineMs)&&deadlineMs>=1&&deadlineMs<=10000);
 let active=0,disposed=false;
 const lifetime=new AbortController();
 async function send(input){
  check(!disposed&&input instanceof Request&&input.method==="GET"&&input.credentials==="omit"&&input.redirect==="error"&&input.cache==="no-store"&&!input.body&&!input.signal.aborted&&process.env.NODE_TLS_REJECT_UNAUTHORIZED!=="0");
  const u=new URL(input.url);
  check(u.origin===CATALOGUE_SERVICE_ORIGIN&&!u.username&&!u.password&&!u.hash);
  parsePublicCatalogueTarget(u.pathname+u.search);
  const accept=isFlagImagePath(u.pathname)?"image/png":"application/json";
  check(input.headers.get("accept")===accept&&[...input.headers.keys()].every(k=>k==="accept"));
  check(active<2);active++;
  const signal=AbortSignal.any([input.signal,lifetime.signal,AbortSignal.timeout(deadlineMs)]);
  try{
   return await new Promise((resolve,reject)=>{
    let req,res,finished=false;
    const finish=(error,value)=>{
     if(finished)return;finished=true;signal.removeEventListener("abort",abort);
     if(error){res?.destroy();req?.destroy();reject(unavailable());}else resolve(value);
    };
    const abort=()=>finish(unavailable());
    signal.addEventListener("abort",abort,{once:true});
    if(signal.aborted){abort();return;}
    try{
     req=request(u,{method:"GET",agent:false,family:4,autoSelectFamily:false,servername:host,rejectUnauthorized:true,minVersion:"TLSv1.2",maxHeaderSize:16384,lookup:checkedLookup(lookup,signal),signal,headers:{Accept:accept,"Accept-Encoding":"identity","Cache-Control":"no-store"}},incoming=>{
      res=incoming;
      // Attach error handling before any validation or destruction.
      res.on("error",()=>finish(unavailable()));
      res.on("aborted",()=>finish(unavailable()));
      res.on("close",()=>{if(!finished)finish(unavailable());});
      if(finished){res.destroy();return;}
      try{
       check(!finished&&!signal.aborted);
       const status=res.statusCode;
       check(status===200||Number.isInteger(status)&&status>=400&&status<=599);
       const headers=projectHeaders(res,status===200?accept:"application/json"),max=status===200?2_000_000:4096;
       const length=headers.get("content-length");
       check(length===null||/^(0|[1-9][0-9]{0,6})$/.test(length)&&Number(length)<=max);
       let total=0;const chunks=[];
       res.on("data",chunk=>{
        if(finished)return;
        if(!Buffer.isBuffer(chunk)||total+chunk.length>max){finish(unavailable());return;}
        total+=chunk.length;chunks.push(chunk);
       });
       res.on("end",()=>{
        try{
         check(!signal.aborted&&res.complete===true&&total>0&&(length===null||total===Number(length)));
         finish(null,new Response(Buffer.concat(chunks,total),{status,headers:{"Content-Type":headers.get("content-type"),"Cache-Control":"no-store"}}));
        }catch{finish(unavailable());}
       });
      }catch{finish(unavailable());}
     });
     req.on("error",()=>finish(unavailable()));
     if(finished||signal.aborted){req.destroy();abort();return;}
     req.end();
    }catch{finish(unavailable());}
   });
  }finally{active--;}
 }
 return Object.freeze({request:send,dispose(){disposed=true;lifetime.abort();}});
}
// Process-local startup registration. No renderer/HTTP/env activation path.
// Caller is the separately admitted connected entrypoint, not the offline
// launcher. Consumption seals startup, including the absent-capability case.
let registered=null,consumed=false;
export function registerNativePublicCatalogueTransport(transport){
 check(!consumed&&registered===null&&typeof transport?.request==="function"&&typeof transport?.dispose==="function");
 registered=transport;
}
export function takeNativePublicCatalogueRequest(){
 check(!consumed);consumed=true;
 const transport=registered;registered=null;
 return transport?transport.request:null;
}
