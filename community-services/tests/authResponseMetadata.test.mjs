import test from 'node:test';
import assert from 'node:assert/strict';
import {projectAuthResponseMetadata} from '../client/connectedAuthTransport.mjs';
const standard=['Content-Type','application/json','Content-Length','32'];
test('pure response metadata accepts exact JSON and empty logout; no network involved',()=>{
 const stages=[];
 const r=projectAuthResponseMetadata({statusCode:200,rawHeaders:standard},{logout:false},s=>stages.push(s));
 assert.deepEqual(r,{status:200,empty:false,n:'32',headers:{'Cache-Control':'no-store','Content-Type':'application/json'}});
 assert.equal(stages.at(-1),'response_api_version');
 const q=projectAuthResponseMetadata({statusCode:204,rawHeaders:['Content-Length','0']},{logout:true},()=>{});
 assert.deepEqual(q,{status:204,empty:true,n:'0',headers:{'Cache-Control':'no-store'}});
});
test('pure response metadata marks exact rejection stage and retains fail-closed predicates',()=>{
 const cases=[
  [{statusCode:200,rawHeaders:['Content-Type']},false,'response_header_shape'],
  [{statusCode:200,rawHeaders:[...standard,'Content-Type','application/json']},false,'response_duplicate_header'],
  [{statusCode:200,rawHeaders:['Content-Type','application/json\ninvalid']},false,'response_header_value'],
  [{statusCode:302,rawHeaders:standard},false,'response_status'],
  [{statusCode:200,rawHeaders:[...standard,'Location','/other']},false,'response_location'],
  [{statusCode:200,rawHeaders:[...standard,'Set-Cookie','fixture=1']},false,'response_cookie'],
  [{statusCode:200,rawHeaders:[...standard,'Content-Encoding','gzip']},false,'response_encoding'],
  [{statusCode:200,rawHeaders:[...standard,'Transfer-Encoding','chunked']},false,'response_transfer_framing'],
  [{statusCode:200,rawHeaders:['Content-Type','application/json','Content-Length','262145']},false,'response_length_header'],
  [{statusCode:200,rawHeaders:['Content-Type','text/plain']},false,'response_content_type_or_empty'],
  [{statusCode:204,rawHeaders:['Content-Length','1']},true,'response_content_type_or_empty'],
  [{statusCode:200,rawHeaders:[...standard,'X-Supabase-Api-Version','not-a-date']},false,'response_api_version']
 ];
 for(const [response,logout,stage] of cases){
  let current=null;
  assert.throws(()=>projectAuthResponseMetadata(response,{logout},s=>{current=s;}));
  assert.equal(current,stage);
 }
});

const ordinaryRoute=p=>({logout:p==='/auth/v1/logout?scope=local',productionAccounts:true,lifecycleMode:null,p});
const cookieHeaders=['Set-Cookie','fixture-a=ignored; Secure; HttpOnly','sEt-CoOkIe','fixture-b=ignored'];
test('production Auth discards all cookie lines without reading their values',()=>{
 for(const route of ['/auth/v1/token?grant_type=password','/auth/v1/token?grant_type=refresh_token','/auth/v1/signup','/auth/v1/verify','/auth/v1/logout?scope=local']){
  const r=ordinaryRoute(route),statusCode=r.logout?204:200,rawHeaders=[...(r.logout?['Content-Length','0']:standard),...cookieHeaders];
  for(let i=1;i<rawHeaders.length;i+=2)if(rawHeaders[i-1].toLowerCase()==='set-cookie')Object.defineProperty(rawHeaders,i,{get(){assert.fail('cookie value must not be read');}});
  const actual=projectAuthResponseMetadata({statusCode,rawHeaders},r,()=>{});
  const expected=projectAuthResponseMetadata({statusCode,rawHeaders:r.logout?['Content-Length','0']:standard},r,()=>{});
  assert.deepEqual(actual,expected);
  assert.equal(new Headers(actual.headers).has('set-cookie'),false);
 }
});
test('cookie isolation is scoped to the production JSON-token channel',()=>{
 for(const r of [{logout:false},{...ordinaryRoute('/auth/v1/token?grant_type=password'),productionAccounts:false},{...ordinaryRoute('/auth/v1/token?grant_type=password'),lifecycleMode:'recovery'},{...ordinaryRoute('/auth/v1/token?grant_type=password'),lifecycleMode:'social'},{...ordinaryRoute('/auth/v1/token?grant_type=password'),p:'/auth/v1/token?grant_type=other'}]){
  let stage;
  assert.throws(()=>projectAuthResponseMetadata({statusCode:200,rawHeaders:[...standard,'Set-Cookie','fixture=ignored']},r,s=>{stage=s;}));
  assert.equal(stage,'response_cookie');
 }
});
test('cookie-bearing production responses still reject unrelated invalid metadata',()=>{
 const r=ordinaryRoute('/auth/v1/token?grant_type=password');
 const cases=[
  [{statusCode:302,rawHeaders:standard},'response_status'],
  [{statusCode:200,rawHeaders:[...standard,'Location','/other']},'response_location'],
  [{statusCode:200,rawHeaders:[...standard,'Content-Encoding','gzip']},'response_encoding'],
  [{statusCode:200,rawHeaders:[...standard,'Content-Type','application/json']},'response_duplicate_header'],
  [{statusCode:200,rawHeaders:[...standard,'Transfer-Encoding','chunked']},'response_transfer_framing'],
  [{statusCode:200,rawHeaders:['Content-Type','application/json','Content-Length','262145']},'response_length_header'],
  [{statusCode:200,rawHeaders:['Content-Type','text/html']},'response_content_type_or_empty'],
  [{statusCode:200,rawHeaders:[...standard,'X-Supabase-Api-Version','invalid']},'response_api_version']
 ];
 for(const [response,expected] of cases){
  let stage;
  assert.throws(()=>projectAuthResponseMetadata({...response,rawHeaders:[...cookieHeaders,...response.rawHeaders]},r,s=>{stage=s;}));
  assert.equal(stage,expected);
 }
 const rejected=projectAuthResponseMetadata({statusCode:429,rawHeaders:[...standard,...cookieHeaders]},r,()=>{});
 assert.equal(rejected.status,429);
 assert.equal(new Headers(rejected.headers).has('set-cookie'),false);
});

test('phase-bound recovery and OAuth projection isolates cookie lines on exact method and route',()=>{
 const allowed={recovery:[['/auth/v1/recover','POST'],['/auth/v1/verify','POST'],['/auth/v1/user','PUT'],['/auth/v1/logout?scope=local','POST']],oauth:[['/auth/v1/token?grant_type=pkce','POST'],['/auth/v1/token?grant_type=refresh_token','POST'],['/auth/v1/logout?scope=local','POST']]};
 for(const [lifecycleMode,routes] of Object.entries(allowed))for(const [p,method] of routes){
  const logout=p==='/auth/v1/logout?scope=local',r={productionAccounts:false,lifecycleMode,p,method,logout,authorizeLifecycle(){assert.fail('metadata must not consume a permit');}},statusCode=logout?204:200,base=logout?['Content-Length','0']:standard;
  const rawHeaders=[...base,...cookieHeaders];
  for(let i=1;i<rawHeaders.length;i+=2)if(rawHeaders[i-1].toLowerCase()==='set-cookie')Object.defineProperty(rawHeaders,i,{get(){assert.fail('cookie value must not be read');}});
  assert.deepEqual(projectAuthResponseMetadata({statusCode,rawHeaders},r,()=>{}),projectAuthResponseMetadata({statusCode,rawHeaders:base},r,()=>{}));
  for(const override of [{method:'GET'},{authorizeLifecycle:null},{productionAccounts:true},{p:'/auth/v1/admin/users'},{lifecycleMode:'unknown'}]){
   let stage;assert.throws(()=>projectAuthResponseMetadata({statusCode,rawHeaders:[...base,'Set-Cookie','fixture=ignored']},{...r,...override},s=>{stage=s;}));assert.equal(stage,'response_cookie');
  }
  for(const [extra,stage] of [[['Location','/other'],'response_location'],[['Content-Encoding','gzip'],'response_encoding'],[['Content-Length','1'],'response_duplicate_header']]){
   let current;assert.throws(()=>projectAuthResponseMetadata({statusCode,rawHeaders:[...base,...cookieHeaders,...extra]},r,s=>{current=s;}));assert.equal(current,stage);
  }
 }
});
