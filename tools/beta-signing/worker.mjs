// Separate deployment. The game workflow has no Cloudflare administration credential.
// GitHub authenticates the dispatch. Bind each short-lived token to one exact beta document.
const issuer="https://token.actions.githubusercontent.com";
const repo="erafield/erafield",ref="refs/heads/beta";
const permitted=(v)=>{if(!v)throw Error("Denied");};
const decode=s=>Uint8Array.from(atob(s.replaceAll("-","+").replaceAll("_","/")),c=>c.charCodeAt(0));
const json=bytes=>JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
export async function authorize(jwt,bytes,loadKeys,now=Math.floor(Date.now()/1000)){
 const parts=jwt.split(".");
 permitted(parts.length===3&&parts.every(v=>/^[A-Za-z0-9_-]+$/.test(v)));
 const [h,b,s]=parts,header=json(decode(h)),claims=json(decode(b));
 permitted(header.alg==="RS256"&&typeof header.kid==="string"&&header.kid.length<256);
 permitted(claims.iss===issuer&&claims.repository===repo&&claims.repository_id==="1481630439"&&
  claims.repository_visibility==="private"&&claims.ref===ref&&claims.event_name==="workflow_dispatch"&&
  claims.runner_environment==="github-hosted"&&claims.run_attempt==="1"&&
  claims.workflow_ref===repo+"/.github/workflows/erafield-beta-release.yml@"+ref&&
  claims.workflow_sha===claims.sha&&/^[a-f0-9]{40}$/.test(claims.sha)&&/^[1-9]\d+$/.test(claims.run_id));
 permitted([claims.nbf,claims.iat,claims.exp].every(Number.isSafeInteger)&&claims.nbf<=now&&claims.iat<=now+10&&claims.exp>now&&claims.iat>=now-600);
 const keys=await loadKeys();
 const jwk=keys.find(k=>k.kid===header.kid&&k.kty==="RSA"&&k.use==="sig"&&(!k.alg||k.alg==="RS256"));
 permitted(jwk);
 const key=await crypto.subtle.importKey("jwk",jwk,{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["verify"]);
 permitted(await crypto.subtle.verify("RSASSA-PKCS1-v1_5",key,decode(s),new TextEncoder().encode(h+"."+b)));
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
 permitted(claims.aud==="erafield-beta:"+digest);
 const doc=json(bytes);
 let identity;
 if(doc.schema==="erafield-windows-build/2"){
  identity=doc.identity;
  permitted(doc.admissionSha256==="922bd4ebd97f64ed3fb82c2523e1e515ecf5a3d2d9d345cffbc55193628e834c");
 }else if(doc.schema==="erafield-release-delivery/2"){
  identity=doc.desktop.identity;
  permitted(doc.channel==="beta"&&doc.web===null&&doc.sourceCommit===claims.sha&&doc.gameVersion===identity.gameVersion);
 }else{
  permitted(doc.schema==="erafield-desktop/1"&&doc.channel==="beta"&&doc.repository===repo&&doc.commit===claims.sha&&
    Object.keys(doc.installers).sort().join()==="darwin-arm64,linux-x64,win32-x64"&&/^\d+\.\d+\.\d+$/.test(doc.version));
  return;
 }
 permitted(identity.channel==="beta"&&identity.platform==="desktop"&&identity.sourceState==="clean"&&
  identity.sourceCommit===claims.sha&&identity.build===claims.run_id&&/^\d+\.\d+\.\d+$/.test(identity.gameVersion));
}
async function githubKeys(){
 const res=await fetch(issuer+"/.well-known/jwks",{redirect:"error",cf:{cacheTtl:300,cacheEverything:true}});
 permitted(res.ok);
 return (await res.json()).keys;
}
export default {
 async fetch(request,env){
  try{
   permitted(request.method==="POST"&&new URL(request.url).pathname==="/sign");
   const token=request.headers.get("Authorization")?.match(/^Bearer ([\w.-]{32,16384})$/)?.[1];
   const length=Number(request.headers.get("Content-Length"));
   permitted(token&&length>0&&length<=4*1024*1024);
   const bytes=new Uint8Array(await request.arrayBuffer());
   permitted(bytes.length===length);
   await authorize(token,bytes,githubKeys);
   const key=await crypto.subtle.importKey("pkcs8",decode(env.BETA_SIGNING_KEY),"Ed25519",false,["sign"]);
   const signature=await crypto.subtle.sign("Ed25519",key,bytes);
   return new Response(signature,{headers:{"Cache-Control":"no-store","Content-Type":"application/octet-stream"}});
  }catch{return new Response("Denied",{status:403});}
 }
};
