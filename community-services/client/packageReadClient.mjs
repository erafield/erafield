// Trusted HTTPS package receiver. Caller supplies a trusted transport; no
// ambient fetch, token store, arbitrary URL, native mutation or activation.
import {createHash} from 'node:crypto';
import {isWorkshopDistributionPolicy,workshopNonce,workshopNonceHeader,workshopProofHeader} from '../api/workshopDistributionAdmission.mjs';
const uuid=v=>typeof v==='string'&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const digest=v=>typeof v==='string'&&v.length===64&&/^[a-f0-9]{64}$/.test(v);
const size=v=>Number.isSafeInteger(v)&&v>0&&v<=50_000_000;
const invalid=()=>Error('INVALID_PACKAGE_RESPONSE');
export function createPackageReadClient({origin,publicRequest,privateRequest,distributionPolicy=null,ordinaryWorkshop=false}={}){
 let u;try{u=new URL(origin);}catch{throw Error('INVALID_PACKAGE_CLIENT_CONFIG');}
 if(typeof ordinaryWorkshop!=='boolean'||ordinaryWorkshop&&distributionPolicy!==null||distributionPolicy!==null&&!isWorkshopDistributionPolicy(distributionPolicy)||u.protocol!=='https:'||u.origin!==origin||typeof publicRequest!=='function'||typeof privateRequest!=='function')throw Error('INVALID_PACKAGE_CLIENT_CONFIG');
 let generation=0,controller=null,busy=false,closed=false;
 function invalidate(){generation++;controller?.abort();}
 async function receive(path,bytes,sha256,transport,selection=null){
  if(closed)return {phase:'unavailable'};
  if(busy)return {phase:'busy'};
  busy=true;const mine=generation,abort=new AbortController();controller=abort;
  const signal=AbortSignal.any([abort.signal,AbortSignal.timeout(30000)]);const current=()=>mine===generation&&!signal.aborted&&!closed;
  let reader=null,completed=false,response=null;
  const nonce=selection&&distributionPolicy!==null?workshopNonce():null,media=ordinaryWorkshop&&selection?selection.mediaType:'application/zip';
  try{
   const url=origin+path;
   response=await transport(new Request(url,{method:'GET',headers:{Accept:media,...(nonce===null?{}:{[workshopNonceHeader]:nonce})},cache:'no-store',credentials:'omit',redirect:'error',signal}));
   if(!current()){void response?.body?.cancel().catch(()=>{});return {phase:'selection_changed'};}
   if(!(response instanceof Response)||response.redirected||response.url&&response.url!==url||response.headers.get('cache-control')!=='no-store')throw invalid();
   if(response.status!==200){void response.body?.cancel().catch(()=>{});return {phase:response.status===404?'not_available':response.status===401?'session_invalid':'unavailable'};}
   const declared=response.headers.get('x-content-sha256');
   if(response.headers.get('content-type')!==media||response.headers.has('content-encoding')||response.headers.get('content-length')!==String(bytes)||!digest(declared)||sha256!==null&&sha256!==declared||!response.body){void response.body?.cancel().catch(()=>{});throw invalid();}
   const proof=response.headers.get(workshopProofHeader);
   const target=nonce===null?null:{...selection,packageSha256:declared,nonce};
   if(target)distributionPolicy.verifyProof(proof,target);else if(proof!==null)throw invalid();
   const b=Buffer.alloc(bytes),h=createHash('sha256');let at=0;
   reader=response.body.getReader();
   while(true){
    const {done,value}=await reader.read();if(!current())return {phase:'selection_changed'};if(done)break;
    if(!(value instanceof Uint8Array)||value.length>bytes-at)throw invalid();
    b.set(value,at);h.update(value);at+=value.length;
   }
   if(at!==bytes||h.digest('hex')!==declared)throw invalid();
   const admission=target?Object.freeze({proof,nonce,...distributionPolicy.verifyProof(proof,target)}):null;
   completed=true;return {phase:'verified_bytes',bytes:b,sha256:declared,...(admission===null?{}:{admission})};
  }catch{return {phase:current()?'unavailable':'selection_changed'};}
  finally{if(reader){if(!completed)void reader.cancel().catch(()=>{});reader.releaseLock();}else if(!completed)void response?.body?.cancel().catch(()=>{});busy=false;controller=null;}
 }
 return Object.freeze({invalidate,dispose(){closed=true;invalidate();},
  workshop({scenarioId,versionId,packageBytes,sha256,mediaType}={}){if(!uuid(scenarioId)||!uuid(versionId)||!size(packageBytes)||ordinaryWorkshop&&(!digest(sha256)||!['application/json','application/zip'].includes(mediaType)))return Promise.resolve({phase:'invalid_input'});return receive('/v1/workshop/'+scenarioId+'/versions/'+versionId+'/package',packageBytes,ordinaryWorkshop?sha256:null,publicRequest,{scenarioId,versionId,packageBytes,...(ordinaryWorkshop?{mediaType}: {})});},
  cloud({revisionId,bytes,sha256}={}){if(ordinaryWorkshop||!uuid(revisionId)||!size(bytes)||!digest(sha256))return Promise.resolve({phase:'invalid_input'});return receive('/v1/me/cloud/revisions/'+revisionId+'/package',bytes,sha256,privateRequest);}
 });
}
