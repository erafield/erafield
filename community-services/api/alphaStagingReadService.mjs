// Normal staging READ service. No administrative API, credential discovery,
// owner password prompt, live acceptance utility, public bind or writer.
import {X509Certificate} from "node:crypto";
import {createAlphaDirectReadRuntime} from "./alphaDirectReadRuntime.mjs";
import {createAlphaNodeReadServer} from "./alphaNodeReadIngress.mjs";
import {startBoundAlphaReadHost} from "./alphaNodeBoundHost.mjs";

export const STAGING_READ_ORIGIN="https://api.erafield.net";
const hostname="api.erafield.net";
const invalid=()=>Error("INVALID_ALPHA_STAGING_CONFIGURATION");
export async function startAlphaStagingReadService({config,tls,port,Pool,createClient,fetchImpl}={}){
 if(!config||config.origin!==STAGING_READ_ORIGIN||!Array.isArray(config.allowedSubjects)||config.allowedSubjects.length<1||
 !Number.isInteger(port)||port<1024||port>65535||
 !tls||typeof tls!=="object"||Object.keys(tls).length!==2||!tls.key||!tls.cert||!Object.hasOwn(tls,"key")||!Object.hasOwn(tls,"cert")||
 typeof fetchImpl!=="function")throw invalid();
 try{
  const c=new X509Certificate(tls.cert),now=Date.now();
  if(c.checkHost(hostname,{subject:"never",wildcards:false})!==hostname||
     !Number.isFinite(Date.parse(c.validFrom))||!Number.isFinite(Date.parse(c.validTo))||now<Date.parse(c.validFrom)||now>=Date.parse(c.validTo))throw invalid();
 }catch{throw invalid();}
 const handle=createAlphaDirectReadRuntime({config,Pool,createClient,fetchImpl});
 return startBoundAlphaReadHost({origin:STAGING_READ_ORIGIN,port,tls,handle,admissionBudget:120,createServer:createAlphaNodeReadServer});
}
