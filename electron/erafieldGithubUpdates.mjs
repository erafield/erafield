import {setTimeout as wait} from "node:timers/promises";
import {requireUpdate as check} from "./erafieldDesktopIndex.mjs";

const api="https://api.github.com/repos/erafield/erafield/releases";
const auth="https://github.com/login/";
export const deviceURL=auth+"device";
const credentials=v=>typeof v==="string"&&/^[a-zA-Z0-9._-]{12,512}$/.test(v);

export async function bounded(response,max){
 const chunks=[];
 let n=0;
 for await(const part of response.body){
  n+=part.length;
  check(n<=max);
  chunks.push(part);
 }
 return Buffer.concat(chunks);
}
export function githubUpdates({client,ask,save,request=fetch,sleep=wait,now=Date.now}){
 let session=null;
 const send=(url,options,timeout=30000)=>request(url,{...options,redirect:"manual",signal:AbortSignal.timeout(timeout)});
 async function exchange(path,fields){
  check(/^[A-Za-z0-9._-]{8,64}$/.test(client),"Update access is not configured");
  const res=await send(auth+path,{method:"POST",headers:{Accept:"application/json"},body:new URLSearchParams({client_id:client,...fields})});
  check(res.status===200);
  return JSON.parse(await bounded(res,16384));
 }
 async function store(result){
  check(credentials(result.access_token)&&credentials(result.refresh_token)&&result.token_type==="bearer"&&
   Number.isSafeInteger(result.expires_in)&&result.expires_in>60&&result.expires_in<=86400);
  session={access:result.access_token,refresh:result.refresh_token,expires:now()+1000*(result.expires_in-60),client};
  await save(session);
 }
 async function login(){
  const data=await exchange("device/code",{scope:"offline_access"});
  check(data.verification_uri===deviceURL&&/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(data.user_code)&&credentials(data.device_code)&&
   Number.isInteger(data.expires_in)&&data.expires_in>0&&data.expires_in<=1800);
  const end=now()+data.expires_in*1000;
  let delay=data.interval??5;
  check(Number.isInteger(delay)&&delay>=1&&delay<=60);
  await ask(data.user_code);
  while(now()+delay*1000<end){
   await sleep(delay*1000);
   if(now()>=end)break;
   const result=await exchange("oauth/access_token",{grant_type:"urn:ietf:params:oauth:grant-type:device_code",device_code:data.device_code});
   if(result.error==="authorization_pending")continue;
   if(result.error==="slow_down"){delay+=5;continue;}
   if(result.error)break;
   return store(result);
  }
  throw Error("Sign-in expired or declined");
 }
 async function renew(){
  const r=await exchange("oauth/access_token",{grant_type:"refresh_token",refresh_token:session.refresh});
  if(["bad_refresh_token","invalid_grant","expired_token"].includes(r.error)){
   session=null;
   await save(null);
   return login();
  }
  return store(r);
 }
 async function get(suffix,accept,range){
  if(session&&session.expires<=now())await renew();
  const headers={Accept:accept,"User-Agent":"erafield-desktop","Accept-Encoding":"identity"};
  if(range)headers.Range=range;
  if(session)headers.Authorization="Bearer "+session.access;
  return send(api+suffix,{headers},range?120000:60000);
 }
 async function list(saved){
  // Always discover public releases anonymously, including after app retirement.
  const page=n=>get("?per_page=100&page="+n,"application/vnd.github+json");
  session=null;
  let res=await page(1);
  if(res.status===404||res.status===401){
   if(saved?.client===client&&credentials(saved.access)&&credentials(saved.refresh)&&Number.isFinite(saved.expires))session=saved;
   else await login();
   res=await page(1);
   if(res.status===401){await renew();res=await page(1);}
  }else if(res.status===200&&saved)await save(null);
  const rows=[];
  for(let n=1;n<=10;n++){
   check(res.status===200,"Release access unavailable");
   const batch=JSON.parse(await bounded(res,8*1024*1024));
   check(Array.isArray(batch)&&batch.length<=100);
   rows.push(...batch);
   if(batch.length<100)return rows;
   res=await page(n+1);
  }
  throw Error("Release history exceeds budget");
 }
 async function asset(id,range){
  check(Number.isSafeInteger(id)&&id>0);
  let res=await get("/assets/"+id,"application/octet-stream",range);
  if(res.status===302){
   const u=new URL(res.headers.get("location"));
   check(["https://release-assets.githubusercontent.com","https://objects.githubusercontent.com"].includes(u.origin)&&!u.username&&!u.password);
   // Never forward the API Authorization header or follow further redirects.
   res=await send(u.href,{headers:range?{Range:range}:{}},300000);
  }
  check(res.status===200||(range&&res.status===206));
  return res;
 }
 return {list,asset};
}
