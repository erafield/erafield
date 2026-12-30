// CI checks the installed game, without putting the password in URLs,
// process arguments or static files. Public access requires explicit opt-in
// on both sides and public source. A visibility change alone opens nothing.
import fs from "node:fs";
import {providerWorkerPath,providerWorkerSource,providerWorkerPolicy} from "./erafield-play-gate.mjs";
import {fileURLToPath} from "node:url";
import path from "node:path";
const origin="https://erafield.net";
function accessPolicy({ERAFIELD_PLAY_ACCESS:access="protected",ERAFIELD_REPOSITORY_VISIBILITY:visibility}){
  if(access==="protected")return access;
  if(access!=="public")throw Error("Invalid play access mode");
  if(visibility!=="public")throw Error("Public play requires a public repository");
  return access;
}
function credentials(password,env){
  if(accessPolicy(env)==="public")return {};
  if(!/^[A-Za-z0-9_-]{32}$/.test(password??""))throw Error("Missing private play secret");
  return {Authorization:"Basic "+btoa("admin:"+password)};
}
export async function checkPagesPolicy(env,send=fetch){
  const {CLOUDFLARE_ACCOUNT_ID:id,CLOUDFLARE_API_TOKEN:token}=env;
  const access=accessPolicy(env);
  if(!/^[a-f0-9]{32}$/.test(id??"")||!token)throw Error("Missing Pages credentials");
  const response=await send("https://api.cloudflare.com/client/v4/accounts/"+id+"/pages/projects/erafield",{
    headers:{Authorization:"Bearer "+token},redirect:"error",signal:AbortSignal.timeout(20000)
  });
  if(!response.ok)throw Error("Cannot verify Pages project");
  const {success,result}=await response.json();
  if(!success||result?.name!=="erafield"||result.production_branch!=="main"||
     !Array.isArray(result.domains)||!result.domains.includes("erafield.net"))throw Error("Unexpected Pages destination");
  const config=result.deployment_configs?.production;
  if(config?.fail_open!==false)throw Error("Set production Pages Functions to fail closed before uploading game files.");
  const binding=config.env_vars?.ERAFIELD_PLAY_ACCESS;
  if(binding===undefined ? access!=="protected" : binding?.type!=="plain_text"||binding.value!==access)
    throw Error("Pages play access differs from deployment policy");
  if(access==="protected" && config.env_vars?.ERAFIELD_PLAY_PASSWORD?.type!=="secret_text")throw Error("Missing encrypted production play password");
  if(config.env_vars?.ERAFIELD_PLAY_PROVIDERS?.value!=="restricted")throw Error("Connected play requires restricted providers");
  if(config.env_vars?.ERAFIELD_BROWSER_BRIDGE_SECRET?.type!=="secret_text")throw Error("Missing encrypted browser bridge secret");
}
export async function probe(password,send=fetch,env=process.env){
  const auth=credentials(password,env);
  const read=(route,headers={})=>send(origin+route,{headers:{"Cache-Control":"no-cache",...headers},redirect:"error",signal:AbortSignal.timeout(30000)});
  const route="/play/assets/erafield-build.json";
  if(auth.Authorization){
    for(const name of ["/play/","/play/index.html",route]){
      const res=await read(name);
      await res.body?.cancel();
      if(res.status!==401)throw Error("Expected private game challenge");
    }
  }
  const res=await read(route,auth);
  if(res.status!==200||res.headers.has("www-authenticate"))throw Error("Cannot verify installed game");
  const reader=res.body.getReader(), chunks=[];
  let size=0;
  for(;;){
    const {value,done}=await reader.read();
    if(done)break;
    size+=value.length;
    if(size>65536){await reader.cancel();throw Error("Unexpected identity size");}
    chunks.push(value);
  }
  const bytes=Buffer.concat(chunks);
  const identity=JSON.parse(bytes);
  if(identity.channel!=="stable"||identity.platform!=="web"||identity.sourceState!=="clean")
    throw Error("Unexpected installed game");
  return bytes;
}

// The identity alone can still be reachable if the renderer or PMTiles
// delivery is broken. Use the already verified local release as the oracle.
export async function checkGameDelivery(site,password,send=fetch,env=process.env){
  const auth=credentials(password,env);
  const read=(route,headers={})=>send(origin+route,{headers:{"Cache-Control":"no-cache",...headers},redirect:"error",signal:AbortSignal.timeout(30000)});
  const map="/play/assets/regions.pmtiles";
  if(auth.Authorization){
    for(const name of ["/play",map,"/logo.png",providerWorkerPath,"/play/_ai/command-code/models","/play-services/callback","/v1/workshop"]){
      const res=await read(name);
      await res.body?.cancel();
      if(res.status!==401||!/^Basic /i.test(res.headers.get("www-authenticate")??""))throw Error("Expected private game challenge");
    }
  }
  async function compare(route,headers,expected,status,check){
    const res=await read(route,{...auth,...headers});
    if(res.status!==status||!/\bno-store\b/i.test(res.headers.get("cache-control")??"")||!check(res.headers)){
      await res.body?.cancel();
      throw Error("Unexpected game response: "+route);
    }
    let pos=0;
    for await(const chunk of res.body){
      if(!expected.subarray(pos,pos+chunk.length).equals(chunk))throw Error("Game bytes differ: "+route);
      pos+=chunk.length;
    }
    if(pos!==expected.length)throw Error("Incomplete game response: "+route);
  }
  const html=fs.readFileSync(path.join(site,"play/index.html"));
  await compare("/play/",{},html,200,h=>/^text\/html\b/i.test(h.get("content-type")??"")&&
    (h.get("content-security-policy")??"").includes("frame-ancestors 'none'")&&
    (h.get("content-security-policy")??"").includes("connect-src 'self' https://generativelanguage.googleapis.com/v1beta/models/ blob: data:;"));
  await compare(providerWorkerPath,{"Sec-Fetch-Dest":"worker","Sec-Fetch-Site":"same-origin"},
    Buffer.from(providerWorkerSource),200,h=>/^text\/javascript\b/i.test(h.get("content-type")??"")&&
      h.get("content-security-policy")===providerWorkerPolicy);
  const file=fs.openSync(path.join(site,map.slice(1)),"r");
  try{
    const size=fs.fstatSync(file).size;
    const block=Buffer.alloc(16384);
    if(fs.readSync(file,block,0,block.length,0)!==block.length)throw Error("Missing map prefix");
    await compare(map,{Range:"bytes=0-16383","Accept-Encoding":"identity"},block,206,
      h=>h.get("content-range")==="bytes 0-16383/"+size);
  }finally{fs.closeSync(file);}
  // An unrecognized route, a second Basic challenge and a missing service
  // must never look like a healthy signed-out account to deployment checks.
  const session=await send(origin+"/play-services/session",{method:"POST",
    headers:{...auth,Origin:origin,"X-Erafield-Web":"1","Content-Type":"application/json"},
    body:"{}",redirect:"error",signal:AbortSignal.timeout(15000)});
  if(session.status!==401 || session.headers.has("www-authenticate") || session.headers.has("set-cookie") ||
    !/\bno-store\b/i.test(session.headers.get("cache-control")??"") ||
    !/^application\/json\b/i.test(session.headers.get("content-type")??"") ||
    (await session.json()).phase!=="signed_out") throw Error("Unexpected browser session response");
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  if(process.argv[2]==="--policy")await checkPagesPolicy(process.env);
  else {
    const bytes=await probe(process.env.ERAFIELD_PLAY_PASSWORD);
    if(process.argv[3])await checkGameDelivery(process.argv[3],process.env.ERAFIELD_PLAY_PASSWORD);
    fs.writeFileSync(process.argv[2],bytes,{flag:"wx"});
  }
}
