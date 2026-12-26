// Shared direct TLS listener lifecycle. The two trusted callers separately
// validate certificate identity and their distinct exact HTTPS authorities.
// Binding is always IPv4 loopback; no reverse-proxy header trust or public bind.
import {performance} from "node:perf_hooks";
const loopback="127.0.0.1";
const unavailable=()=>Response.json({error:{code:"COMMUNITY_UNAVAILABLE"}},{status:503,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
export async function startBoundAlphaReadHost({origin,port,tls,handle,deadlineMs,admissionBudget,createServer}){
 let state="starting",stopPromise=null,startReject=null;
 const pending=new Set(),sockets=new Set(),admissions=[];
 let server;
 try{server=createServer({origin,tls,deadlineMs,async handle(request){
  if(state!=="listening")return unavailable();
  const now=performance.now();
  while(admissions.length&&now-admissions[0]>=60000)admissions.shift();
  if(admissions.length>=admissionBudget)return unavailable();
  admissions.push(now);
  const operation=Promise.resolve().then(()=>handle(request));
  pending.add(operation);
  try{return await operation;}finally{pending.delete(operation);}
 }});}catch{throw Error("INVALID_ALPHA_BOUND_HOST_CONFIGURATION");}
 server.on("connection",socket=>{
  sockets.add(socket);socket.once("close",()=>sockets.delete(socket));
  if(!["starting","listening"].includes(state))socket.destroy();
 });
 function stop(){
  if(stopPromise)return stopPromise;
  state="closing";
  stopPromise=(async()=>{
   let failed=false;
   try{
    const closed=new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
    for(const socket of sockets)socket.destroy();
    server.closeAllConnections();
    await closed;
   }catch{failed=true;}
   await Promise.allSettled([...pending]);
   state=failed?"unavailable":"closed";
   if(failed)throw Error("ALPHA_OWNER_LOOPBACK_CLOSE_FAILED");
  })();
  return stopPromise;
 }
 server.on("error",()=>{
  if(state==="starting")startReject?.(Error("ALPHA_OWNER_LOOPBACK_BIND_FAILED"));
  else if(state==="listening")void stop().catch(()=>{});
 });
 try{
  await new Promise((resolve,reject)=>{startReject=reject;server.listen({host:loopback,port,exclusive:true},resolve);});
  const address=server.address();
  if(!address||typeof address==="string"||address.address!==loopback||address.family!=="IPv4"||address.port!==port)throw Error();
  state="listening";
 }catch{
  if(server.listening)await stop().catch(()=>{});else state="closed";
  throw Error("ALPHA_OWNER_LOOPBACK_BIND_FAILED");
 }finally{startReject=null;}
 return Object.freeze({origin,getState:()=>state,stop});
}
