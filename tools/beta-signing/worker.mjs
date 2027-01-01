// Separate deployment. The game workflow has no Cloudflare administration credential.
// GitHub authenticates the dispatch. Bind each short-lived token to one exact beta document.
const issuer="https://token.actions.githubusercontent.com";
const repo="erafield/erafield",ref="refs/heads/beta";
// Only static labels reach logs. Never include request data, claims or exception messages.
class Denied extends Error {
 constructor(check){super("Denied");this.check=check;}
}
const permitted=(v,check)=>{if(!v)throw new Denied(check);};
const decode=s=>Uint8Array.from(atob(s.replaceAll("-","+").replaceAll("_","/")),c=>c.charCodeAt(0));
const json=bytes=>JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
export async function authorize(jwt,bytes,loadKeys,now=Math.floor(Date.now()/1000),mark=()=>{}){
 mark("jwt-format");
 const parts=jwt.split(".");
 permitted(parts.length===3&&parts.every(v=>/^[A-Za-z0-9_-]+$/.test(v)),"jwt-format");
 const [h,b,s]=parts;
 mark("jwt-header");
 const header=json(decode(h));
 mark("jwt-claims");
 const claims=json(decode(b));
 permitted(header.alg==="RS256"&&typeof header.kid==="string"&&header.kid.length<256,"algorithm");
 permitted(claims.iss===issuer,"issuer");
 permitted(claims.repository===repo||claims.repository==="erafield/erafield-internal","repository");
 permitted(claims.repository_id==="1481630439","repository-id");
 permitted(claims.repository_visibility==="private"||
  (claims.repository===repo&&claims.repository_visibility==="public"),"visibility");
 permitted(claims.ref===ref,"branch");
 permitted(claims.event_name==="workflow_dispatch","event");
 permitted(claims.runner_environment==="github-hosted","runner");
 const retry=claims.run_attempt!=="1";
 const id=n=>typeof n==="string"&&/^[1-9]\d*$/.test(n)&&Number.isSafeInteger(Number(n));
 if(retry){
  permitted(claims.repository_visibility==="public"&&id(claims.run_attempt)&&Number(claims.run_attempt)>1,"attempt");
  permitted(id(claims.actor_id),"actor-id");
 }
 permitted(claims.workflow_ref===claims.repository+"/.github/workflows/erafield-beta-release.yml@"+ref,"workflow-ref");
 permitted(claims.workflow_sha===claims.sha,"workflow-sha");
 permitted(/^[a-f0-9]{40}$/.test(claims.sha),"sha");
 permitted(id(claims.run_id),"run-id");
 permitted([claims.nbf,claims.iat,claims.exp].every(Number.isSafeInteger),"time-format");
 permitted(claims.nbf<=now,"not-before");
 permitted(claims.iat<=now+10&&claims.iat>=now-600,"issued-at");
 permitted(claims.exp>now,"expiration");
 mark("github-keys");
 const keys=await loadKeys();
 const jwk=keys.find(k=>k.kid===header.kid&&k.kty==="RSA"&&k.use==="sig"&&(!k.alg||k.alg==="RS256"));
 permitted(jwk,"github-key-id");
 mark("github-key-import");
 const key=await crypto.subtle.importKey("jwk",jwk,{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["verify"]);
 mark("jwt-signature");
 permitted(await crypto.subtle.verify("RSASSA-PKCS1-v1_5",key,decode(s),new TextEncoder().encode(h+"."+b)),"jwt-signature");
 mark("audience");
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
 // Legacy workflows only request the first-attempt audience. Even with the
 // same document, a retry needs its own GitHub-signed run, attempt and actor.
 const audience=retry?["erafield-beta","retry",claims.run_id,claims.run_attempt,claims.actor_id,digest].join(":"):
  "erafield-beta:"+digest;
 permitted(claims.aud===audience,"audience");
 mark("document");
 const doc=json(bytes);
 let identity;
 if(doc.schema==="erafield-windows-build/2"){
  identity=doc.identity;
  permitted(doc.admissionSha256==="fd63618b0b138a595da1d663cc8acd26d33df723a1fe244bbf7ed6f6d8433ec7","admission");
 }else if(doc.schema==="erafield-release-delivery/2"){
  identity=doc.desktop.identity;
  permitted(doc.channel==="beta"&&doc.web===null&&doc.sourceCommit===claims.sha&&doc.gameVersion===identity.gameVersion,"manifest");
 }else{
  permitted(doc.schema==="erafield-desktop/1"&&doc.channel==="beta"&&doc.repository===repo&&doc.commit===claims.sha&&
    Object.keys(doc.installers).sort().join()==="darwin-arm64,linux-x64,win32-x64"&&/^\d+\.\d+\.\d+$/.test(doc.version),"index");
  return;
 }
 permitted(identity.channel==="beta"&&identity.platform==="desktop"&&identity.sourceState==="clean"&&
  identity.sourceCommit===claims.sha,"source");
 permitted(identity.build===claims.run_id,"build");
 permitted(/^\d+\.\d+\.\d+$/.test(identity.gameVersion),"version");
}
async function githubKeys(){
 // This Worker's compatibility date rejects redirect: "error" before sending.
 // Never follow a redirect or accept a key set from another URL.
 const res=await fetch(issuer+"/.well-known/jwks",{redirect:"manual",cf:{cacheTtl:300,cacheEverything:true}});
 permitted(res.status===200&&!res.redirected,"github-response");
 return (await res.json()).keys;
}
export default {
 async fetch(request,env){
  let stage="request";
  try{
   permitted(request.method==="POST"&&new URL(request.url).pathname==="/sign","route");
   const token=request.headers.get("Authorization")?.match(/^Bearer ([\w.-]{32,16384})$/)?.[1];
   const length=Number(request.headers.get("Content-Length"));
   permitted(token,"authorization");
   permitted(length>0&&length<=4*1024*1024,"length");
   const bytes=new Uint8Array(await request.arrayBuffer());
   permitted(bytes.length===length,"body");
   await authorize(token,bytes,githubKeys,undefined,label=>{stage=label;});
   stage="key-import";
   const key=await crypto.subtle.importKey("pkcs8",decode(env.BETA_SIGNING_KEY),"Ed25519",false,["sign"]);
   stage="sign";
   const signature=await crypto.subtle.sign("Ed25519",key,bytes);
   return new Response(signature,{headers:{"Cache-Control":"no-store","Content-Type":"application/octet-stream"}});
  }catch(error){
   console.warn("beta signer denied",error instanceof Denied?error.check:stage);
   return new Response("Denied",{status:403,headers:{"Cache-Control":"no-store"}});
  }
 }
};
