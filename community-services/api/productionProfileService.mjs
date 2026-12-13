// New canonical account onboarding API. Only verified provider claims and
// current managed session rows may bootstrap a player. No password handling.
import {strictJson} from '../validation/scenarioManifest.mjs';
import {exact,uuid} from './contentWriterContracts.mjs';
const issuer='https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1';
const shape=v=>typeof v==='string'&&v.length<=8199&&/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v)&&!/[^!-~ ]/.test(v);
const username=v=>typeof v==='string'&&v.length>=3&&v.length<=24&&/^[A-Za-z0-9][A-Za-z0-9_]*[A-Za-z0-9]$/.test(v)&&!/[^A-Za-z0-9_]/.test(v)&&!['admin','administrator','moderator','staff','support','system','erafield','official','root','null','undefined'].includes(v.toLowerCase());
const json=(v,status=200,extra={})=>Response.json(v,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...extra}});
const err=(code,status)=>json({error:{code}},status,status===401?{'WWW-Authenticate':'Bearer'}:{});
const invalid=()=>err('SESSION_INVALID',401);
export function createProductionProfileService({origin,auth,bridge,clock=Date.now}={}){
 if(origin!=='https://api.erafield.net'||typeof auth?.getClaims!=='function'||typeof bridge?.transaction!=='function')throw Error('INVALID_PROFILE_SERVICE');
 async function verified(token){
  const r=await auth.getClaims(token);if(r?.error){if([401,403].includes(r.error.status)||r.error.name==='AuthInvalidJwtError'||['bad_jwt','session_not_found','user_not_found','user_banned','invalid_jwt'].includes(r.error.code))return null;throw Error('AUTH_UNAVAILABLE');}
  const c=r?.data?.claims,n=Math.floor(clock()/1000);
  if(!c||c.iss!==issuer||!(c.aud==='authenticated'||Array.isArray(c.aud)&&c.aud.length===1&&c.aud[0]==='authenticated')||c.role!=='authenticated'||c.is_anonymous!==false||!uuid(c.sub)||!uuid(c.session_id)||!['aal1','aal2'].includes(c.aal)||!Number.isSafeInteger(c.exp)||!Number.isSafeInteger(c.iat)||c.exp<=n||c.exp<=c.iat||c.iat>n+30||c.iat<0||c.exp>9007199254740||c.nbf!==undefined&&(!Number.isSafeInteger(c.nbf)||c.nbf>n||c.nbf<0))return null;
  return [issuer,c.sub,c.session_id,c.aal==='aal2',c.exp];
 }
 async function body(r){
  const n=r.headers.get('content-length');if(!n||!/^[1-9][0-9]{0,3}$/.test(n)||Number(n)>4096||!r.body)throw Error('INVALID_BODY');
  const bytes=Buffer.alloc(Number(n)),reader=r.body.getReader();let i=0,done=false;
  try{for(;;){const c=await reader.read();if(r.signal.aborted)throw Error();if(c.done)break;if(!(c.value instanceof Uint8Array)||i+c.value.length>bytes.length)throw Error();bytes.set(c.value,i);i+=c.value.length;}if(i!==bytes.length)throw Error();const v=strictJson(bytes,4096,'INVALID_BODY');if(!exact(v,['username'])||!username(v.username))throw Error('INVALID_USERNAME');done=true;return v.username;}finally{if(!done)void reader.cancel().catch(()=>{});reader.releaseLock();}
 }
 return async r=>{
  if(!(r instanceof Request))return err('INVALID_REQUEST',400);
  const u=new URL(r.url);if(u.origin!==origin||u.pathname!=='/v1/me/profile'||u.search||u.hash||r.headers.has('cookie')||r.headers.has('transfer-encoding')||r.headers.has('content-encoding')||r.headers.has('range')||r.headers.has('origin')&&r.headers.get('origin')!==origin)return err('INVALID_REQUEST',400);
  if(!['GET','POST'].includes(r.method))return json({error:{code:'METHOD_NOT_ALLOWED'}},405,{Allow:'GET, POST'});
  const header=r.headers.get('authorization');if(!shape(header))return invalid();
  let name=null;
  try{if(r.method==='POST'){if(r.headers.get('content-type')!=='application/json')return err('UNSUPPORTED_MEDIA_TYPE',415);name=await body(r);}else if(r.body||r.headers.has('content-length')&&r.headers.get('content-length')!=='0')return err('INVALID_BODY',400);}catch(e){return err(e.message==='INVALID_USERNAME'?'INVALID_USERNAME':'INVALID_BODY',400);}
  try{
   const c=await verified(header.slice(7));if(!c||r.signal.aborted)return invalid();
   const v=await bridge.transaction(async tx=>{
    if(r.signal.aborted)throw Error('SESSION_INVALID');
    const {rows}=await tx.query('SELECT erafield_production_identity.profile($1::text,$2::uuid,$3::uuid,$4::boolean,$5::bigint,$6::text) AS result',[...c,name]);
    if(r.signal.aborted||rows.length!==1||!exact(rows[0],['result']))throw Error('PROFILE_UNAVAILABLE');
    const a=rows[0].result;
    if(!(exact(a,['schemaVersion','phase'])&&a.schemaVersion===1&&a.phase==='profile_required'&&name===null)&&!(exact(a,['schemaVersion','phase','username'])&&a.schemaVersion===1&&a.phase==='complete'&&username(a.username)))throw Error('PROFILE_UNAVAILABLE');
    return a;
   });
   if(r.signal.aborted)return err('COMMUNITY_UNAVAILABLE',503);
   return json(v);
  }catch(e){if(e.code==='23514'){if(e.message==='SESSION_INVALID')return invalid();if(e.message==='INVALID_USERNAME')return err(e.message,400);if(['USERNAME_UNAVAILABLE','PROFILE_ALREADY_EXISTS'].includes(e.message))return err(e.message,409);}return err('COMMUNITY_UNAVAILABLE',503);}
 };
}

