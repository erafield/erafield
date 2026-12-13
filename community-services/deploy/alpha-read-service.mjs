// Ordinary staging service entry; run only on a separately authorized host
// with owner-controlled injected configuration. No test accounts or login
// automation. No environment, secret, request or raw error logging.
import {open,readFile} from "node:fs/promises";
import pg from "pg";
import {createClient} from "@supabase/supabase-js";
import {startAlphaStagingReadService} from "../api/alphaStagingReadService.mjs";
import {parseAlphaReadDeploymentEnvironment} from "./alphaReadDeploymentConfig.mjs";
async function material(file){
 const h=await open(file,"r");
 try{
  const stat=await h.stat();if(!stat.isFile()||stat.size<1||stat.size>65536)throw Error();
  // Read only the bounded initial file size; detect replacement/truncation/growth.
  const b=Buffer.alloc(stat.size+1),{bytesRead}=await h.read(b,0,b.length,0);
  if(bytesRead!==stat.size)throw Error();
  return b.subarray(0,bytesRead);
 }finally{await h.close();}
}
let service;
try{
 const {port,keyFile,certFile,config}=parseAlphaReadDeploymentEnvironment(process.env);
 const [key,cert,ca]=await Promise.all([material(keyFile),material(certFile),readFile(new URL("../qa-fixtures/alpha-postgres-ca.pem",import.meta.url),"utf8")]);
 service=await startAlphaStagingReadService({config:{...config,ca},tls:{key,cert},port,Pool:pg.Pool,createClient,fetchImpl:globalThis.fetch});
 console.log("ERAFIELD_ALPHA_READ_LISTENING");
}catch{
 console.error("ERAFIELD_ALPHA_READ_START_FAILED");
 process.exitCode=1;
}
if(service){
 let stopping=false;
 const shutdown=async()=>{
  if(stopping)return;stopping=true;
  try{await service.stop();console.log("ERAFIELD_ALPHA_READ_CLOSED");}catch{console.error("ERAFIELD_ALPHA_READ_CLOSE_FAILED");process.exitCode=1;}
 };
 process.once("SIGINT",()=>void shutdown());process.once("SIGTERM",()=>void shutdown());
}
