// Trusted client-runtime boundary for the ordinary account session API.
// No login UI, provider configuration, credential persistence or ambient fetch.
// SDK session retrieval and the HTTPS transport are injected by trusted composition.
const uuid=v=>typeof v==='string'&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const tokenShape=v=>typeof v==='string'&&v.length<=8192&&!/[^A-Za-z0-9_.-]/.test(v)&&/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v);
const keys=['schemaVersion','accountId','emailVerified','profileComplete','mfaSatisfied'];
const frozen=(phase,account=null)=>Object.freeze({phase,account});
const unavailable=()=>frozen('unavailable');
async function readIdentity(response){
 if(!(response instanceof Response)||response.redirected||response.status!==200||
 response.headers.get('content-type')?.split(';')[0]!=='application/json'||
 response.headers.get('cache-control')!=='no-store'||!response.body)throw Error('INVALID_ACCOUNT_RESPONSE');
 const reader=response.body.getReader(),chunks=[];let total=0;
 try{
  while(true){const {done,value}=await reader.read();if(done)break;
   if(!(value instanceof Uint8Array)||total+value.byteLength>4096){await reader.cancel();throw Error('ACCOUNT_RESPONSE_LIMIT');}
   chunks.push(value);total+=value.byteLength;
  }
 }finally{reader.releaseLock();}
 const bytes=new Uint8Array(total);let at=0;
 for(const chunk of chunks){bytes.set(chunk,at);at+=chunk.byteLength;}
 const v=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
 if(!exact(v,keys)||v.schemaVersion!==1||!uuid(v.accountId)||![v.emailVerified,v.profileComplete,v.mfaSatisfied].every(x=>typeof x==='boolean'))throw Error('INVALID_ACCOUNT_RESPONSE');
 return Object.freeze({accountId:v.accountId,emailVerified:v.emailVerified,profileComplete:v.profileComplete,mfaSatisfied:v.mfaSatisfied});
}
export function createAccountSessionClient({origin,getSession,request}={}){
 let endpoint;
 try{endpoint=new URL(origin);}catch{throw Error('INVALID_ACCOUNT_CLIENT_CONFIGURATION');}
 if(typeof origin!=='string'||endpoint.protocol!=='https:'||endpoint.origin!==origin||typeof getSession!=='function'||typeof request!=='function')throw Error('INVALID_ACCOUNT_CLIENT_CONFIGURATION');
 const url=origin+'/v1/me/session';
 let state=frozen('signed_out'),generation=0,controller=null;
 function invalidate(){
  generation++;controller?.abort();controller=null;state=frozen('signed_out');
  return state;
 }
 async function verify(strict=false){
  const mine=++generation;controller?.abort();const abort=new AbortController();controller=abort;state=frozen('checking');
  const current=()=>mine===generation;
  const currentState=()=>strict&&!current()?unavailable():state;
  const finish=next=>{if(current())state=next;return currentState();};
  try{
   // Supabase's local SDK session is input to verification, not identity proof.
   const result=await getSession();
   if(!current())return currentState();
   if(result?.error)throw Error('PROVIDER_UNAVAILABLE');
   if(result?.data?.session===null)return finish(frozen('signed_out'));
   const token=result?.data?.session?.access_token;
   if(!tokenShape(token))throw Error('INVALID_PROVIDER_SESSION');
   const response=await request(new Request(url,{method:'GET',headers:{Authorization:'Bearer '+token,Accept:'application/json'},cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.any([abort.signal,AbortSignal.timeout(10000)])}));
   if(!current())return currentState();
   if(!(response instanceof Response)||response.redirected||(response.url&&response.url!==url))throw Error('INVALID_ACCOUNT_RESPONSE');
   if(response.status===401){await response.body?.cancel();return finish(frozen('session_invalid'));}
   if(response.status!==200){await response.body?.cancel();return finish(unavailable());}
   const identity=await readIdentity(response);
   // No stale result can restore a revoked/replaced session in the client.
   if(!current())return currentState();
   return finish(frozen('verified',identity));
  }catch{return finish(unavailable());}
  finally{if(current())controller=null;}
 }
 return Object.freeze({getState:()=>state,verify:()=>verify(false),verifyFresh:()=>verify(true),invalidate});
}
