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
