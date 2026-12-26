// Server-only direct PostgreSQL runtime candidate. No listener, deployment,
// credential discovery, browser configuration, or automatic provider call.
// The host supplies trusted library constructors and server configuration.
import {createHash} from 'node:crypto';
import {createAlphaFetchHandler} from './alphaFetchHandler.mjs';
const project='dojiwnpjggufhpimpzmz',provider='https://'+project+'.supabase.co';
const host='aws-1-eu-west-1.pooler.supabase.com';
const caSha='700723581420dd1ac98fd7e9ac529f0ef210eadcaf87fc868a3ad7d114c2f3b7';
const roles=Object.freeze({catalogue:'erafield_catalogue_login',session:'erafield_session_login'});
const validRuntimePassword=v=>typeof v==='string'&&v.length>=32&&v.length<=128&&!/[^\x21-\x7e]/.test(v);
const validKey=v=>typeof v==='string'&&v.length<=256&&/^sb_publishable_[A-Za-z0-9_-]+$/.test(v);
const uuid=v=>typeof v==='string'&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const fail=()=>Error('INVALID_ALPHA_DIRECT_CONFIGURATION');
function validate(config){
 if(!config||typeof config!=='object'||Array.isArray(config)||Object.keys(config).length!==6||
 !['origin','cataloguePassword','sessionPassword','ca','publishableKey','allowedSubjects'].every(k=>Object.hasOwn(config,k)))throw fail();
 const {origin,cataloguePassword,sessionPassword,ca,publishableKey,allowedSubjects}=config;
 if(!validRuntimePassword(cataloguePassword)||!validRuntimePassword(sessionPassword)||cataloguePassword===sessionPassword||
 typeof ca!=='string'||ca.length>32768||createHash('sha256').update(ca,'utf8').digest('hex')!==caSha||
 !validKey(publishableKey)||!Array.isArray(allowedSubjects)||allowedSubjects.length>3||
 !allowedSubjects.every(uuid)||new Set(allowedSubjects).size!==allowedSubjects.length)throw fail();
 return Object.freeze({origin,cataloguePassword,sessionPassword,ca,publishableKey,allowedSubjects:Object.freeze([...allowedSubjects])});
}
export function createAlphaDirectReadRuntime({config,Pool,createClient,fetchImpl=globalThis.fetch}={}){
 const c=validate(config);
 if(typeof Pool!=='function'||typeof createClient!=='function'||typeof fetchImpl!=='function')throw fail();
 // Restrict all SDK traffic to the exact Auth issuer's origin and namespace.
 const authFetch=(input,init)=>{
  const request=new Request(input,init);
  const u=new URL(request.url);
  if(u.origin!==provider||u.username||u.password||!u.pathname.startsWith('/auth/v1/'))throw Error('AUTH_ORIGIN_NOT_ALLOWED');
  return fetchImpl(new Request(request,{redirect:'error',signal:AbortSignal.any([request.signal,AbortSignal.timeout(12000)])}));
 };
 async function openScope(){
  const pools=[];let idleError=false,closed=false,client=null;
  function make(role,value){
   const pool=new Pool({host,port:5432,database:'postgres',user:role+'.'+project,password:value,
    ssl:{ca:c.ca,rejectUnauthorized:true,servername:host},max:1,connectionTimeoutMillis:10000,
    idleTimeoutMillis:1000,query_timeout:25000,application_name:'erafield_alpha_read'});
   pools.push(pool);
   pool.on('error',()=>{idleError=true;});
   return pool;
  }
  async function close(){
   if(closed)return;
   closed=true;
   const results=await Promise.allSettled(pools.map(p=>Promise.resolve().then(()=>p.end())));
   if(idleError||results.some(r=>r.status==='rejected'))throw Error('ALPHA_SCOPE_CLOSE_FAILED');
  }
  try{
   const cataloguePool=make(roles.catalogue,c.cataloguePassword),sessionPool=make(roles.session,c.sessionPassword);
   const auth=Object.freeze({async getClaims(token){
    if(closed)throw Error('ALPHA_SCOPE_CLOSED');
    if(!client)client=createClient(provider,c.publishableKey,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},global:{fetch:authFetch}});
    return client.auth.getClaims(token);
   }});
   return {cataloguePool,sessionPool,auth,allowedSubjects:c.allowedSubjects,close};
  }catch{
   await close().catch(()=>{});
   throw Error('ALPHA_SCOPE_OPEN_FAILED');
  }
 }
 return createAlphaFetchHandler({origin:c.origin,openScope});
}
