import {createHash,verify} from "node:crypto";
import assert from "node:assert/strict";

export async function signMetadata(bytes,key,env=process.env,request=fetch){
 const signer=new URL(env.ERAFIELD_SIGNER_URL);
 assert(signer.protocol==="https:"&&signer.pathname==="/sign"&&!signer.search&&!signer.hash&&!signer.username&&!signer.password);
 const endpoint=new URL(env.ACTIONS_ID_TOKEN_REQUEST_URL);
 assert(endpoint.protocol==="https:"&&endpoint.hostname.endsWith(".actions.githubusercontent.com")&&env.ACTIONS_ID_TOKEN_REQUEST_TOKEN);
 const digest=createHash("sha256").update(bytes).digest("hex");
 const {GITHUB_RUN_ID:id,GITHUB_RUN_ATTEMPT:attempt,GITHUB_ACTOR_ID:actor}=env;
 let audience="erafield-beta:"+digest;
 if(attempt!=="1"){
  assert([id,attempt,actor].every(n=>typeof n==="string"&&/^[1-9]\d*$/.test(n)&&Number.isSafeInteger(Number(n))));
  assert(Number(attempt)>1&&env.ERAFIELD_BETA_VISIBILITY==="public");
  audience=["erafield-beta","retry",id,attempt,actor,digest].join(":");
 }
 endpoint.searchParams.set("audience",audience);
 const post=async(url,params)=>{
  const reply=await request(url,{redirect:"error",signal:AbortSignal.timeout(20000),...params});
  assert(reply.ok,"Signature request refused ("+reply.status+")");
  return reply;
 };
 const token=await post(endpoint,{headers:{Authorization:"Bearer "+env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}});
 const {value}=await token.json();
 assert(typeof value==="string"&&value.length>32);
 const reply=await post(signer,{method:"POST",headers:{Authorization:"Bearer "+value,"Content-Type":"application/json"},body:bytes});
 const signature=Buffer.from(await reply.arrayBuffer());
 assert(signature.length===64&&verify(null,bytes,key,signature),"Update signing identity changed");
 return signature;
}
