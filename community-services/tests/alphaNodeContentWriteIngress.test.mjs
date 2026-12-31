import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {Readable} from 'node:stream';
import {randomUUID,createHash} from 'node:crypto';
import {createAlphaNodeReadIngress} from '../api/alphaNodeReadIngress.mjs';
import {createContentWriterRequestHandler} from '../api/contentWriterRequestHandler.mjs';
import {contentWriteRoute} from '../api/contentWriteRoutes.mjs';
const origin='https://alpha.invalid',token='qa.owner.token',id=randomUUID(),prefix='/v1/me/cloud/revisions',upload=prefix+'/'+id+'/package',attempt=prefix+'/attempts/'+id,reserve=prefix+'/reserve';
const json=(v,status=200,extra={})=>Response.json(v,{status,headers:{'Cache-Control':'no-store',...extra}});
const auth=['Host','alpha.invalid','Authorization','Bearer '+token];
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
function exchange({url=upload,method='PUT',headers=[...auth,'Content-Type','application/zip','Content-Length','4'],body=[Buffer.from('test')],complete=true,encrypted=true,version='1.1'}={}){
 let pulls=0,resolve;
 const req=Object.assign(Readable.from(body,{objectMode:false}),{url,method,rawHeaders:headers,socket:{encrypted},httpVersion:version,complete});
 const original=req.iterator.bind(req);
 req.iterator=options=>{const it=original(options);return {next(){pulls++;return it.next();},return:()=>it.return()};};
 const completed=new Promise(r=>resolve=r);
 const res=Object.assign(new EventEmitter(),{destroyed:false,writableEnded:false,headersSent:false,writableFinished:false,
  writeHead(status,headers){this.status=status;this.headers=headers;this.headersSent=true;},
  end(body){this.body=body;this.writableEnded=true;this.writableFinished=true;this.emit('finish');resolve(this);}});
 return {req,res,completed,pulls:()=>pulls,async call(ingress){await ingress(req,res);return res;}};
}
test('exact opt-in write routes, default read-only, cloud GET and PUT have distinct owners',async()=>{
 assert.deepEqual(contentWriteRoute(upload),{kind:'cloud',op:'upload',method:'PUT',id,limit:50_000_000,media:'application/zip'});
 assert.equal(contentWriteRoute(prefix+'/00000000-0000-0000-0000-000000000000/package'),null);
 assert.equal(contentWriteRoute(upload+'/'),null);
 let reads=0,writes=0;
 const read=async r=>{reads++;assert.equal(r.method,'GET');assert.equal(r.headers.get('authorization'),'Bearer '+token);const b=Buffer.from('test');return new Response(b,{headers:{'Cache-Control':'no-store','Content-Type':'application/zip','Content-Length':'4','X-Content-SHA256':createHash('sha256').update(b).digest('hex')}});};
 const write=async r=>{writes++;assert.equal(r.url,origin+upload);assert.equal(r.method,'PUT');assert.equal(r.headers.get('authorization'),'Bearer '+token);assert.equal(r.headers.get('content-type'),'application/zip');assert.equal(r.headers.get('content-length'),'4');assert.equal(r.cache,'no-store');assert.equal(r.credentials,'omit');assert.equal(r.redirect,'error');assert.equal(await r.text(),'test');return json({ok:true});};
 const closed=createAlphaNodeReadIngress({origin,handle:read,contentRead:true});
 assert.equal((await exchange().call(closed)).status,400);assert.equal(writes,0);
 const ingress=createAlphaNodeReadIngress({origin,handle:read,contentRead:true,contentWriter:write});
 assert.equal((await exchange().call(ingress)).status,200);assert.equal(writes,1);
 const r=await exchange({method:'GET',headers:auth,body:[]}).call(ingress);assert.equal(r.status,200);assert.equal(r.headers['Content-Type'],'application/zip');assert.equal(reads,1);
 assert.equal((await exchange({method:'DELETE',headers:auth,body:[]}).call(ingress)).headers.Allow,'GET, PUT');
 assert.equal(writes,1);assert.equal(reads,1);
});
test('wrong headers, host, aliases, methods and length fail before handler or body pull',async()=>{
 let calls=0;const ingress=createAlphaNodeReadIngress({origin,handle(){calls++;return json({});},contentWriter(){calls++;return json({});}});
 for(const [options,status] of [
  [{encrypted:false},403],[{version:'1.0'},403],[{headers:['Host','other.invalid']},403],
  [{headers:[...auth,'authorization','Bearer '+token]},400],[{headers:[...auth,'Cookie','x']},400],
  [{headers:[...auth,'Origin','https://other.invalid']},403],[{headers:[...auth,'Sec-Fetch-Site','cross-site']},403],
  [{headers:[...auth,'X-Forwarded-Host','alpha.invalid']},400],[{headers:[...auth,'Transfer-Encoding','chunked']},400],
  [{headers:[...auth,'Content-Encoding','gzip']},400],[{headers:[...auth,'Range','bytes=0-1']},400],
  [{headers:['Host','alpha.invalid','Content-Type','application/zip','Content-Length','4']},401],
  [{headers:[...auth,'Content-Type','application/zip']},411],[{headers:[...auth,'Content-Type','application/zip','Content-Length','50000001']},413],
  [{headers:[...auth,'Content-Type','application/zip','Content-Length','04']},400],[{headers:[...auth,'Content-Type','application/json','Content-Length','4']},415],
  [{url:upload+'?'},400],[{url:prefix+'/../revisions/'+id+'/package'},400],[{url:prefix+'/%61/package'},400],
  [{url:'/v1/me/session',method:'PUT'},405],[{url:reserve,method:'GET',headers:auth,body:[]},405]
 ]){const e=exchange(options);assert.equal((await e.call(ingress)).status,status,JSON.stringify(options));assert.equal(e.pulls(),0);}
 assert.equal(calls,0);
});
test('actual writer preflight precedes any stream pull; refusal and mismatched length never finalize',async()=>{
 let expected=4,deny=true,finalized=0,pullsAtPreflight=[];
 let active;
 const writer={reserveWorkshop:async()=>({}),reserveCloud:async()=>({}),attempt:async()=>null,expect:async(t,kind,k)=>{
  assert.equal(t,token);assert.equal(kind,'cloud');assert.equal(k,id);pullsAtPreflight.push(active.pulls());
  if(deny)throw Object.assign(Error('fixture'),{code:'CLOUD_REVISION_NOT_FOUND'});return {bytes:expected};
 },finalizeWorkshop:async()=>assert.fail(),finalizeCloud:async(t,k,b)=>{finalized++;assert.equal(t,token);assert.equal(k,id);assert.deepEqual(b,Buffer.from('test'));return {ok:true};}};
 const ingress=createAlphaNodeReadIngress({origin,handle:()=>json({}),contentWriter:createContentWriterRequestHandler({origin,writer})});
 active=exchange();assert.equal((await active.call(ingress)).status,404);assert.equal(active.pulls(),0);
 deny=false;expected=5;active=exchange();assert.equal((await active.call(ingress)).status,409);assert.equal(active.pulls(),0);
 expected=4;
 for(const opts of [{body:[Buffer.from('tes')]},{body:[Buffer.from('tests')]},{complete:false}]){active=exchange(opts);assert.equal((await active.call(ingress)).status,400);assert.equal(finalized,0);}
 active=exchange({body:[Buffer.from('te'),Buffer.from('st')]});assert.equal((await active.call(ingress)).status,200);assert.equal(finalized,1);
 assert.ok(pullsAtPreflight.every(n=>n===0));
});
test('attempt is private, GET without body, response bounds and domain statuses retained',async()=>{
 let calls=0;const ingress=createAlphaNodeReadIngress({origin,handle:()=>assert.fail(),contentWriter:async r=>{
  calls++;assert.equal(r.url,origin+attempt);assert.equal(r.method,'GET');assert.equal(r.headers.get('authorization'),'Bearer '+token);assert.equal(r.body,null);
  return json({error:{code:'WRITE_RECONCILIATION_REQUIRED'}},503,{'Set-Cookie':'must not forward','X-Internal':'fixture'});
 }});
 const e=exchange({url:attempt,method:'GET',headers:auth,body:[]}),r=await e.call(ingress);
 assert.equal(r.status,503);assert.deepEqual(JSON.parse(r.body),{error:{code:'WRITE_RECONCILIATION_REQUIRED'}});assert.ok(!r.headers['Set-Cookie']&&!r.headers['X-Internal']);
 assert.equal(calls,1);
 const tooLarge=createAlphaNodeReadIngress({origin,handle:()=>assert.fail(),contentWriter:()=>json({x:'x'.repeat(4096)})});
 assert.equal((await exchange({url:attempt,method:'GET',headers:auth,body:[]}).call(tooLarge)).status,503);
 for(const status of [409,411,413,415,429]){
  const h=createAlphaNodeReadIngress({origin,handle:()=>assert.fail(),contentWriter:()=>json({error:{code:'fixture'}},status)});
  assert.equal((await exchange({url:attempt,method:'GET',headers:auth,body:[]}).call(h)).status,status);
 }
});
test('writer slot remains held on deadline until downstream settles; binary read and second writer denied',async()=>{
 const d=deferred();let signal,calls=0;
 const ingress=createAlphaNodeReadIngress({origin,contentRead:true,writeDeadlineMs:15,handle:r=>json({ok:true}),contentWriter:async r=>{calls++;signal=r.signal;if(calls===1)await d.promise;return json({ok:true});}});
 const e=exchange(),p=ingress(e.req,e.res);
 await e.completed;assert.equal(e.res.status,503);assert.equal(signal.aborted,true);
 assert.equal((await exchange().call(ingress)).status,503);
 assert.equal((await exchange({method:'GET',headers:auth,body:[]}).call(ingress)).status,503);
 const read=await exchange({url:'/v1/me/session',method:'GET',headers:auth,body:[]}).call(ingress);assert.equal(read.status,200);
 d.resolve();await p;assert.equal((await exchange().call(ingress)).status,200);assert.equal(calls,2);
});
test('reserve and attempt routes are fixed; nonwriter reads still strip public bearer',async()=>{
 const seen=[];const ingress=createAlphaNodeReadIngress({origin,handle:r=>{seen.push(r);return json({ok:true});},contentWriter:async r=>{seen.push(r);assert.equal(await r.text(),'{}');return json({ok:true});}});
 const r=await exchange({url:reserve,method:'POST',headers:[...auth,'Content-Type','application/json','Content-Length','2'],body:[Buffer.from('{}')]}).call(ingress);assert.equal(r.status,200);
 assert.equal((await exchange({url:'/v1/workshop',method:'GET',headers:auth,body:[]}).call(ingress)).status,200);
 assert.equal(seen[0].headers.get('authorization'),'Bearer '+token);assert.equal(seen[1].headers.get('authorization'),null);
 assert.throws(()=>createAlphaNodeReadIngress({origin,handle(){},contentWriter:true}),/INVALID_ALPHA_INGRESS/);
 assert.throws(()=>createAlphaNodeReadIngress({origin,handle(){},contentWriter(){},writeDeadlineMs:55001}),/INVALID_ALPHA_INGRESS/);
});

test('one publication can wait behind a flag without reading its body or dispatching twice',async()=>{
 const gate=deferred();let writes=0;
 const ingress=createAlphaNodeReadIngress({origin,production:true,ordinaryWorkshop:true,contentRead:true,
  handle:async()=>{await gate.promise;return json({},404);},
  contentWriter:async r=>{writes++;assert.equal(await r.text(),'test');return json({ok:true});}});
 const send=x=>{x.req.socket.remoteAddress='192.0.2.1';return x.call(ingress);};
 const image=send(exchange({url:'/v1/flags/'+randomUUID()+'/image',method:'GET',headers:['Host','alpha.invalid'],body:[]}));
 const url='/v1/workshop/publications/'+id+'/package',first=exchange({url}),other=exchange({url});
 const queued=send(first);
 assert.equal((await send(other)).status,503);
 assert.equal(first.pulls(),0);assert.equal(other.pulls(),0);assert.equal(writes,0);
 gate.resolve();await image;
 assert.equal((await queued).status,200);assert.equal(writes,1);
});
