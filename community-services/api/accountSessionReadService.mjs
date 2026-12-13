// Read-only account session status. This is not a permission decision:
// account sanctions and all mutation policy still require the account lock.
const json=(data,status=200,extra={})=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...extra}});
const error=(status,code,extra)=>json({error:{code}},status,extra);
const invalid=()=>error(401,'SESSION_INVALID',{'WWW-Authenticate':'Bearer'});
const uuid=v=>typeof v==='string'&&v.length===36&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
export function createAccountSessionReadService({readService,sessionAuthority}={}){
 if(typeof readService!=='function'||typeof sessionAuthority?.resolve!=='function'||typeof sessionAuthority?.isCurrent!=='function')throw Error('INVALID_ACCOUNT_SESSION_ADAPTER');
 return async function handle(request){
  if(!(request instanceof Request))return error(400,'INVALID_REQUEST');
  if(request.url.length>4096)return error(414,'REQUEST_TOO_LONG');
  const url=new URL(request.url);
  if(url.pathname!=='/v1/me/session')return readService(request);
  if(request.method!=='GET')return error(405,'METHOD_NOT_ALLOWED',{Allow:'GET'});
  if(url.search)return error(400,'INVALID_QUERY');
  if(request.body)return error(400,'INVALID_BODY');
  if(request.headers.has('cookie'))return error(400,'COOKIE_AUTH_NOT_SUPPORTED');
  const header=request.headers.get('authorization');
  if(!header||!header.startsWith('Bearer ')||header.length>8199)return invalid();
  const token=header.slice(7);
  if(!token||!/^[A-Za-z0-9_.-]+$/.test(token))return invalid();
  try{
   const s=await sessionAuthority.resolve(token);
   if(s===null)return invalid();
   if(!s||!uuid(s.accountId)||![s.emailVerified,s.profileComplete,s.mfaSatisfied].every(v=>typeof v==='boolean'))throw Error('INVALID_SESSION_SNAPSHOT');
   if(await sessionAuthority.isCurrent(token,s)!==true)return invalid();
   // Only the canonical identity and session assurance, never provider IDs,
   // raw claims, access credentials, governance or application permissions.
   return json({schemaVersion:1,accountId:s.accountId,emailVerified:s.emailVerified,profileComplete:s.profileComplete,mfaSatisfied:s.mfaSatisfied});
  }catch{return error(503,'COMMUNITY_UNAVAILABLE');}
 };
}
