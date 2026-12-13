// Owner-local host lifecycle for an already composed trusted read handler.
// No configuration discovery, credential prompts, provider SDK construction,
// account testing launcher, public bind, or renderer access.
import {X509Certificate} from 'node:crypto';
import {startBoundAlphaReadHost} from './alphaNodeBoundHost.mjs';
import {createAlphaNodeReadServer} from './alphaNodeReadIngress.mjs';

const loopback='127.0.0.1';
const invalid=()=>Error('INVALID_ALPHA_OWNER_LOOPBACK_HOST');
function configuration(options){
 if(!options||typeof options!=='object'||Array.isArray(options)||
 Object.keys(options).some(k=>!['origin','handle','tls','deadlineMs'].includes(k)))throw invalid();
 const {origin,handle,tls,deadlineMs}=options;
 if(typeof origin!=='string'||!/^https:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(origin)||typeof handle!=='function')throw invalid();
 let u;
 try{u=new URL(origin);}catch{throw invalid();}
 if(u.origin!==origin||u.hostname!==loopback||Number(u.port)<1024||Number(u.port)>65535)throw invalid();
 if(!tls||typeof tls!=='object'||!tls.key||!tls.cert||Object.keys(tls).some(k=>!['key','cert'].includes(k)))throw invalid();
 try{
  const certificate=new X509Certificate(tls.cert);
  const now=Date.now();
  if(certificate.checkIP(loopback)!==loopback||!Number.isFinite(Date.parse(certificate.validFrom))||
     !Number.isFinite(Date.parse(certificate.validTo))||now<Date.parse(certificate.validFrom)||now>=Date.parse(certificate.validTo))throw invalid();
 }catch{throw invalid();}
 return {origin,port:Number(u.port),handle,tls,deadlineMs};
}

export async function startAlphaOwnerLoopbackHost(options){
 const {origin,port,handle,tls,deadlineMs}=configuration(options);
 try{return await startBoundAlphaReadHost({origin,port,handle,tls,deadlineMs,admissionBudget:20,createServer:createAlphaNodeReadServer});}
 catch(e){if(e.message==="INVALID_ALPHA_BOUND_HOST_CONFIGURATION")throw invalid();throw e;}
}
