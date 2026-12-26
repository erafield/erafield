// Exact opt-in binary/private read route classifier. No method/authority grant.
import {workshopNonceHeader} from './workshopDistributionAdmission.mjs';
const uuid='[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
const zero='00000000-0000-0000-0000-000000000000';
const scenario=new RegExp('^/v1/workshop/('+uuid+')/versions/('+uuid+')/package$');
const flag=new RegExp('^/v1/flags/('+uuid+')/image$');
const cloud=new RegExp('^/v1/me/cloud/revisions/('+uuid+')/package$');
const types=Object.freeze({
 scenario:Object.freeze({workshop:true,private:false,binary:true,media:'application/zip',limit:50_000_000,disposition:'attachment; filename="scenario.zip"'}),
 flag:Object.freeze({private:false,binary:true,media:'image/png',limit:2_000_000,disposition:'inline; filename="flag.png"'}),
 cloud:Object.freeze({private:true,binary:true,media:'application/zip',limit:50_000_000,disposition:'attachment; filename="save.zip"'}),
 list:Object.freeze({private:true,binary:false,limit:4_000_000})
});
export function contentReadRoute(path,portable=false){
 if(typeof path!=='string')return null;
 if(portable===true&&path==='/v1/me/cloud/portable')return {...types.list,portable:true};
 if(portable===true&&path.startsWith('/v1/me/cloud/portable/')){
  const id=path.slice('/v1/me/cloud/portable/'.length);
  if(new RegExp('^'+uuid+'$').test(id)&&id.length===36&&id!==zero)return {...types.cloud,portable:true,id};
 }
 if(path==='/v1/me/cloud/saves')return types.list;
 for(const [re,t] of [[scenario,types.scenario],[flag,types.flag],[cloud,types.cloud]]){
  const m=re.exec(path);
  if(m&&m[0]===path&&m.slice(1).every(x=>x!==zero))return t;
 }
 return null;
}
// Trusted composition only. Existing normal staging entry is unchanged.
export function createAlphaContentReadHandler({origin,fallback,publicDelivery,cloudRead}={}){
 let u;try{u=new URL(origin);}catch{throw Error('INVALID_CONTENT_READ_CONFIG');}
 if(u.origin!==origin||u.protocol!=='https:'||![fallback,publicDelivery,cloudRead].every(f=>typeof f==='function'))throw Error('INVALID_CONTENT_READ_CONFIG');
 const err=(status,code)=>Response.json({error:{code}},{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
 return async req=>{
  if(!(req instanceof Request))return err(400,'INVALID_REQUEST');
  const url=new URL(req.url);
  if(url.origin!==origin||url.hash||url.username||url.password||req.headers.has('cookie')||req.headers.has('origin')&&req.headers.get('origin')!==origin||req.headers.has('sec-fetch-site')&&!['same-origin','none'].includes(req.headers.get('sec-fetch-site')))return err(403,'ORIGIN_NOT_ALLOWED');
  const route=contentReadRoute(url.pathname);
  if(!route)return fallback(req);
  if(req.method!=='GET')return err(405,'METHOD_NOT_ALLOWED');
  if(url.search||req.body||req.headers.has('range')||req.headers.has('content-encoding')||req.headers.has('transfer-encoding')||req.headers.has('content-length')&&req.headers.get('content-length')!=='0')return err(400,'INVALID_REQUEST');
  const headers=new Headers(),nonce=req.headers.get(workshopNonceHeader);
  if(nonce!==null){if(!route.workshop||! /^[a-f0-9]{64}$/.test(nonce))return err(400,'INVALID_REQUEST');headers.set(workshopNonceHeader,nonce);}
  if(route.private&&req.headers.has('authorization'))headers.set('Authorization',req.headers.get('authorization'));
  const r=new Request(req.url,{method:'GET',headers,cache:'no-store',credentials:'omit',redirect:'error',signal:req.signal});
  return route.private?cloudRead(r):publicDelivery(r);
 };
}
