import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {randomUUID,createHash} from 'node:crypto';
import {createAlphaNodeReadIngress} from '../api/alphaNodeReadIngress.mjs';
import {contentReadRoute,createAlphaContentReadHandler} from '../api/contentReadRoutes.mjs';
const origin='https://alpha.invalid',token='synthetic.fixture.token',id=randomUUID(),version=randomUUID(),revision=randomUUID();
const workshop='/v1/workshop/'+id+'/versions/'+version+'/package',flag='/v1/flags/'+id+'/image',cloud='/v1/me/cloud/revisions/'+revision+'/package',list='/v1/me/cloud/saves';
const bytes=Buffer.from('synthetic package'),sha256=createHash('sha256').update(bytes).digest('hex');
const json=(v,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'no-store'}});
const binary=(media='application/zip',overrides={})=>new Response(bytes,{headers:{'Cache-Control':'no-store','Content-Type':media,'Content-Length':String(bytes.length),'X-Content-SHA256':sha256,'Set-Cookie':'untrusted','Content-Disposition':'untrusted',...overrides}});
function exchange(url,{headers=['Host','alpha.invalid','Authorization','Bearer '+token],method='GET',flush=true}={}){
 const req=Object.assign(new EventEmitter(),{url,method,rawHeaders:headers,socket:{encrypted:true},httpVersion:'1.1'});
 let resolve;
 const completed=new Promise(r=>resolve=r);
 const res=Object.assign(new EventEmitter(),{destroyed:false,writableEnded:false,writableFinished:false,headersSent:false,
  writeHead(status,headers){this.status=status;this.headers=headers;this.headersSent=true;},
  end(body){this.body=body;this.writableEnded=true;resolve(this);if(flush)this.finish();},
  finish(){this.writableFinished=true;this.emit('finish');},
  destroy(){this.destroyed=true;this.emit('close');}
 });
 return {req,res,completed,async call(ingress){await ingress(req,res);return res;}};
}
test('content routes exact and disabled by default; no new authority on ordinary read listener',async()=>{
 for(const p of [workshop,flag,cloud,list]){
  assert.ok(contentReadRoute(p));
  const r=await exchange(p).call(createAlphaNodeReadIngress({origin,handle(){assert.fail('disabled route allocated');}}));
  assert.equal(r.status,404);
 }
 for(const p of [workshop+'/',workshop+'?q=x',workshop.toUpperCase(),'/v1/workshop/00000000-0000-0000-0000-000000000000/versions/'+version+'/package','/v1/me/cloud/revisions/'+revision+'/upload','/v1/me/cloud/saves/'])assert.equal(contentReadRoute(p),null);
 assert.throws(()=>createAlphaNodeReadIngress({origin,handle(){},contentRead:'true'}));
});
test('opt-in ingress and trusted composition forward bearer only to exact private paths and project binary headers',async()=>{
 const publicCalls=[],privateCalls=[],fallback=[];
 const handle=createAlphaContentReadHandler({origin,fallback:r=>{fallback.push(r);return json({});},publicDelivery:r=>{publicCalls.push(r);return binary(r.url.endsWith('/image')?'image/png':'application/zip');},cloudRead:r=>{privateCalls.push(r);return r.url.endsWith('/saves')?json({schemaVersion:1}):binary();}});
 const ingress=createAlphaNodeReadIngress({origin,handle,contentRead:true});
 for(const [p,media,name] of [[workshop,'application/zip','attachment; filename="scenario.zip"'],[flag,'image/png','inline; filename="flag.png"'],[cloud,'application/zip','attachment; filename="save.zip"']]){
  const r=await exchange(p).call(ingress);assert.equal(r.status,200);assert.deepEqual(r.body,bytes);
  assert.equal(r.headers['Content-Type'],media);assert.equal(r.headers['Content-Disposition'],name);assert.equal(r.headers['X-Content-SHA256'],sha256);assert.equal(r.headers['Content-Length'],bytes.length);assert.equal(r.headers['Set-Cookie'],undefined);
 }
 assert.equal((await exchange(list).call(ingress)).status,200);
 assert.equal((await exchange('/v1/me/session').call(ingress)).status,200);
 assert.ok(publicCalls.every(r=>!r.headers.has('authorization')));assert.ok(privateCalls.every(r=>r.headers.get('authorization')==='Bearer '+token));assert.equal(fallback[0].headers.get('authorization'),'Bearer '+token);
 const n=publicCalls.length+privateCalls.length;
 for(const p of [workshop,cloud,list]){
  assert.equal((await exchange(p+'?x=1').call(ingress)).status,400);
  assert.equal((await exchange(p,{headers:['Host','alpha.invalid','Range','bytes=0-5']}).call(ingress)).status,400);
  assert.equal((await exchange(p,{method:'PUT'}).call(ingress)).status,405);
 }
 assert.equal(publicCalls.length+privateCalls.length,n);
});
test('binary response is length/digest/media bounded and no-store; errors remain JSON',async()=>{
 for(const response of [
  binary('application/zip',{'X-Content-SHA256':'f'.repeat(64)}),
  binary('application/zip',{'Content-Length':'50000001'}),
  binary('application/zip',{'Content-Length':String(bytes.length+1)}),
  binary('image/png'),binary('application/zip',{'Cache-Control':'public'}),
  binary('application/zip',{'Content-Encoding':'gzip'}),json({schemaVersion:1})
 ]){
  const r=await exchange(workshop).call(createAlphaNodeReadIngress({origin,contentRead:true,handle:()=>response}));
  assert.equal(r.status,503);assert.equal(r.headers['Content-Type'],'application/json; charset=utf-8');
 }
 const r=await exchange(cloud).call(createAlphaNodeReadIngress({origin,contentRead:true,handle:()=>json({error:{code:'SESSION_INVALID'}},401)}));
 assert.equal(r.status,401);assert.equal(r.headers['WWW-Authenticate'],'Bearer');
});
test('single binary allocation stays held through actual response flush and deadline closes stalled transport',async()=>{
 let calls=0;
 const ingress=createAlphaNodeReadIngress({origin,contentRead:true,deadlineMs:1000,handle:()=>{calls++;return binary();}});
 const a=exchange(workshop,{flush:false}),running=a.call(ingress);await a.completed;
 assert.equal((await exchange(cloud).call(ingress)).status,503);assert.equal(calls,1);
 a.res.finish();await running;assert.equal((await exchange(cloud).call(ingress)).status,200);assert.equal(calls,2);
 const short=createAlphaNodeReadIngress({origin,contentRead:true,deadlineMs:10,handle:()=>binary()});
 const stalled=exchange(workshop,{flush:false});await stalled.call(short);assert.equal(stalled.res.destroyed,true);
 assert.equal((await exchange(workshop).call(short)).status,200);
});
