// Public CURRENT content delivery. Only the trusted repository decides
// visibility; storage possession is not access authority. No range/resume,
// telemetry, real provider transport or historical-version grants.
import {createHash} from 'node:crypto';
const uuid=v=>typeof v==='string'&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const digest=v=>typeof v==='string'&&v.length===64&&/^[a-f0-9]+$/.test(v);
const base={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const err=(status,code,extra={})=>Response.json({error:{code}},{status,headers:{...base,...extra}});
export function createPublicContentDelivery({fallback,repository,store}){
 if(typeof fallback!=='function'||typeof repository?.withScenario!=='function'||typeof repository?.withFlag!=='function'||typeof store?.readScenario!=='function'||typeof store?.readFlag!=='function')throw Error('INVALID_CONTENT_DELIVERY_ADAPTER');
 async function deliver(record,kind,scenarioId,versionId){
  if(!record)return err(404,'NOT_PUBLIC');
  if(kind==='scenario'&&(record.scenarioId!==scenarioId||record.versionId!==versionId))throw Error('INVALID_OBJECT_RESPONSE');
  const r=await (kind==='scenario'?store.readScenario(record):store.readFlag(record));
  const max=kind==='scenario'?50_000_000:2_000_000;
  if(!(r.bytes instanceof Uint8Array)||!Number.isSafeInteger(record.bytes)||record.bytes<1||record.bytes>max||r.bytes.length!==record.bytes||!digest(record.sha256)||r.receipt?.sha256!==record.sha256||createHash('sha256').update(r.bytes).digest('hex')!==record.sha256)throw Error('INVALID_OBJECT_RESPONSE');
  return new Response(r.bytes,{status:200,headers:{...base,'Content-Type':kind==='scenario'?'application/zip':'image/png','Content-Length':String(record.bytes),'X-Content-SHA256':record.sha256,'Content-Disposition':kind==='scenario'?'attachment; filename="scenario.zip"':'inline; filename="flag.png"'}});
 }
 return async request=>{
  if(!(request instanceof Request))return err(400,'INVALID_REQUEST');
  if(request.url.length>4096)return err(414,'REQUEST_TOO_LONG');
  const url=new URL(request.url),parts=url.pathname.split('/');
  const scenario=parts.length===7&&parts[1]==='v1'&&parts[2]==='workshop'&&parts[4]==='versions'&&parts[6]==='package';
  const flag=parts.length===5&&parts[1]==='v1'&&parts[2]==='flags'&&parts[4]==='image';
  if(!scenario&&!flag)return fallback(request);
  if(!uuid(parts[3])||(scenario&&!uuid(parts[5])))return err(404,'NOT_FOUND');
  if(request.method!=='GET')return err(405,'METHOD_NOT_ALLOWED',{Allow:'GET'});
  if(url.search||request.body||request.headers.has('transfer-encoding')||request.headers.has('content-encoding')||(request.headers.has('content-length')&&request.headers.get('content-length')!=='0'))return err(400,'INVALID_QUERY');
  if(request.headers.has('range'))return err(400,'RANGE_NOT_SUPPORTED');
  try{
   if(scenario)return await repository.withScenario(parts[3],parts[5],r=>deliver(r,'scenario',parts[3],parts[5]));
   return await repository.withFlag(parts[3],r=>deliver(r,'flag'));
  }catch{return err(503,'CONTENT_UNAVAILABLE');}
 };
}
