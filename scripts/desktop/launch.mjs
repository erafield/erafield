import {setTimeout as sleep} from "node:timers/promises";

export async function waitForDesktop({version,exited=()=>null,diagnose=()=>"",request=fetch,delay=sleep}){
 const fail=reason=>{
  const stage=diagnose();
  throw Error("Packaged beta launch failed: "+reason+(stage?" ("+stage+")":""));
 };
 const checkProcess=()=>{
  const failure=exited();
  if(failure)fail(failure);
 };
 async function probe(){
  try{
   const response=await request("http://127.0.0.1:4180/",{redirect:"error",signal:AbortSignal.timeout(3000)});
   const html=await response.text();
   if(!response.ok)return "HTTP "+response.status;
   if(!html.includes('name="erafield-game-version" content="'+version+'"'))return "unexpected version";
   if(!html.includes('name="erafield-release-channel" content="beta"'))return "unexpected channel";
   return null;
  }catch{return "no response";}
 }
 // Require both the initial page and the stability check. Never expose a
 // response body, a private log line or an OS exception to the workflow.
 let reason;
 for(let n=0;n<100;n++){
  checkProcess();
  reason=await probe();
  if(!reason)break;
  if(n<99)await delay(1500);
 }
 if(reason)fail(reason);
 await delay(4000);
 checkProcess();
 reason=await probe();
 checkProcess();
 if(reason)fail(reason);
}
