import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createAlphaNodeReadIngress,createAlphaNodeReadServer} from '../api/alphaNodeReadIngress.mjs';
import {createAlphaFetchHandler} from '../api/alphaFetchHandler.mjs';
import {createAccountSessionClient} from '../client/accountSessionClient.mjs';
import {randomUUID} from 'node:crypto';
const origin='https://alpha.invalid',token='signed.fixture.token';
const json=(value,status=200,extra={})=>Response.json(value,{status,headers:{'Cache-Control':'no-store',...extra}});
function exchange({url='/v1/me/session',method='GET',headers=['Host','alpha.invalid','Authorization','Bearer '+token],encrypted=true,version='1.1'}={}){
 const req=Object.assign(new EventEmitter(),{url,method,rawHeaders:headers,socket:{encrypted},httpVersion:version});
 let resolve;
 const completed=new Promise(r=>resolve=r);
 const res=Object.assign(new EventEmitter(),{destroyed:false,writableEnded:false,headersSent:false,
  writeHead(status,headers){this.status=status;this.headers=headers;this.headersSent=true;},
  end(body){this.body=body;this.writableEnded=true;resolve(this);}});
 return {req,res,completed,async call(ingress){await ingress(req,res);return res;}};
}
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
test('exact read ingress forwards only account bearer, projects safe response headers and strips public identity',async()=>{
 const seen=[];
 const ingress=createAlphaNodeReadIngress({origin,async handle(r){seen.push(r);return json({ok:true},200,{'Set-Cookie':'must-not-escape','X-Internal':'private'});}});
 const a=await exchange().call(ingress),b=await exchange({url:'/v1/workshop?q=history'}).call(ingress);
 assert.equal(a.status,200);assert.deepEqual(JSON.parse(a.body),{ok:true});
 assert.equal(a.headers['Cache-Control'],'no-store');assert.equal(a.headers.Connection,'close');
 assert.ok(!a.headers['Set-Cookie']&&!a.headers['X-Internal']);
 assert.equal(seen[0].url,origin+'/v1/me/session');assert.equal(seen[0].headers.get('authorization'),'Bearer '+token);
 assert.equal(seen[0].redirect,'error');assert.equal(seen[0].credentials,'omit');
 assert.equal(b.status,200);assert.equal(seen[1].headers.get('authorization'),null);
});
test('wrong TLS, authority, duplicate credentials, body, forwarding, methods and aliases fail before the handler',async()=>{
 let calls=0;const ingress=createAlphaNodeReadIngress({origin,handle(){calls++;return json({});}});
 for(const [options,status] of [
  [{encrypted:false},403],[{version:'1.0'},403],[{headers:['Host','other.invalid']},403],
  [{headers:['Host','alpha.invalid','Host','alpha.invalid']},400],
  [{headers:['Host','alpha.invalid','Authorization','a','authorization','b']},400],
  [{headers:['Host','alpha.invalid','Cookie','x']},400],
  [{headers:['Host','alpha.invalid','Origin','https://other.invalid']},403],
  [{headers:['Host','alpha.invalid','Sec-Fetch-Site','cross-site']},403],
  [{headers:['Host','alpha.invalid','X-Forwarded-Host','alpha.invalid']},400],
  [{headers:['Host','alpha.invalid','Transfer-Encoding','chunked']},400],
  [{headers:['Host','alpha.invalid','Content-Length','1']},400],
  [{headers:['Host','alpha.invalid','Content-Length','00']},400],
  [{method:'POST'},405],[{url:'//other.invalid/v1/me/session'},400],
  [{url:'/v1/../v1/me/session'},400],[{url:'/v1/%6de/session'},400],
  [{url:'/v1/me/session?'},400],[{url:'/v1/me/session?accountId=x'},400],
  [{url:'/v1/workshop#fragment'},400],[{url:'/v1/workshop\\other'},400],
  [{url:'/v1/workshop?q='+'a'.repeat(4096)},414]
 ])assert.equal((await exchange(options).call(ingress)).status,status,JSON.stringify(options));
 assert.equal(calls,0);
});
test('only bounded no-store JSON responses accepted; generic failure and challenge projected',async()=>{
 for(const bad of [()=>new Response('private'),()=>json({tooLong:'x'.repeat(4096)}),()=>json({},302),()=>{throw Error('internal fixture');}]){
  const r=await exchange().call(createAlphaNodeReadIngress({origin,handle:bad}));
  assert.equal(r.status,503);assert.deepEqual(JSON.parse(r.body),{error:{code:'COMMUNITY_UNAVAILABLE'}});
 }
 const r=await exchange().call(createAlphaNodeReadIngress({origin,handle:()=>json({error:{code:'SESSION_INVALID'}},401,{'WWW-Authenticate':'untrusted'})}));
 assert.equal(r.status,401);assert.equal(r.headers['WWW-Authenticate'],'Bearer');
});
test('two scopes maximum; deadline does not release capacity until underlying handler settles',async()=>{
 const holds=[deferred(),deferred()];const signals=[];
 const ingress=createAlphaNodeReadIngress({origin,deadlineMs:15,async handle(r){const i=signals.length;signals.push(r.signal);if(i<holds.length)await holds[i].promise;return json({ok:true});}});
 const a=exchange(),b=exchange();const pa=ingress(a.req,a.res),pb=ingress(b.req,b.res);
 assert.equal((await exchange().call(ingress)).status,503);
 await Promise.all([a.completed,b.completed]);assert.equal(a.res.status,503);assert.equal(b.res.status,503);
 assert.ok(signals.every(s=>s.aborted));assert.equal((await exchange().call(ingress)).status,503);assert.equal(signals.length,2);
 holds.forEach(h=>h.resolve());await Promise.all([pa,pb]);
 const c=exchange();const pc=ingress(c.req,c.res);await pc;
 assert.equal(signals.length,3);assert.equal(c.res.status,200);
});
test('disconnect aborts delivery but does not permit a third scope or late response',async()=>{
 const hold=deferred();const signals=[];
 const ingress=createAlphaNodeReadIngress({origin,async handle(r){signals.push(r.signal);await hold.promise;return json({ok:true});}});
 const a=exchange(),b=exchange();const pa=ingress(a.req,a.res),pb=ingress(b.req,b.res);
 a.res.destroyed=true;a.res.emit('close');assert.equal(signals[0].aborted,true);
 assert.equal((await exchange().call(ingress)).status,503);
 hold.resolve();await Promise.all([pa,pb]);assert.equal(a.res.headersSent,false);assert.equal(b.res.status,200);
 assert.equal((await exchange().call(ingress)).status,200);
});
test('existing account client and Fetch authority through ingress; stale bearer rejected without identity',async()=>{
 const subject=randomUUID(),sessionId=randomUUID(),accountId=randomUUID(),issuer='https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1';
 let live=true,closed=0;
 const handle=createAlphaFetchHandler({origin,async openScope(){
  const pool={async connect(){return {async query(sql){
   if(sql.trimStart().startsWith('WITH r AS'))return {rows:[{ok:true}]};
   if(sql.startsWith('SELECT * FROM erafield_session_bridge.read_current_binding('))return {rows:live?[{issuer,subject,sessionId,accountId,governanceRevision:'0',sessionCurrent:true,emailVerified:true,profileComplete:true,mfaCurrent:false}]:[]};
   if(/^BEGIN|^SET LOCAL|^SET TRANSACTION|^ROLLBACK|^COMMIT/.test(sql))return {rows:[],command:sql.split(' ')[0]};
   assert.fail('Unexpected SQL');
  },release(){}};}};
  return {cataloguePool:{...pool},sessionPool:{...pool},allowedSubjects:[subject],auth:{async getClaims(t){assert.equal(t,token);const n=Math.floor(Date.now()/1000);return {data:{claims:{iss:issuer,aud:'authenticated',role:'authenticated',is_anonymous:false,sub:subject,session_id:sessionId,aal:'aal1',iat:n-1,exp:n+300}}};}},async close(){closed++;}};
 }});
 const ingress=createAlphaNodeReadIngress({origin,handle});
 const client=createAccountSessionClient({origin,getSession:async()=>({data:{session:{access_token:token}}}),request:async r=>{
  const e=exchange({headers:['Host','alpha.invalid','Authorization',r.headers.get('authorization')]});
  await e.call(ingress);return new Response(e.res.body,{status:e.res.status,headers:e.res.headers});
 }});
 assert.deepEqual(await client.verify(),{phase:'verified',account:{accountId,emailVerified:true,profileComplete:true,mfaSatisfied:false}});
 live=false;assert.deepEqual(await client.verify(),{phase:'session_invalid',account:null});assert.equal(closed,2);
});
test('configuration is explicit and server never binds by construction',()=>{
 for(const config of [{origin:'http://alpha.invalid'},{origin:origin+'/'},{origin,deadlineMs:8001},{origin,deadlineMs:0}]){
  assert.throws(()=>createAlphaNodeReadIngress({handle(){},...config}),/INVALID_ALPHA_INGRESS/);
 }
 assert.throws(()=>createAlphaNodeReadServer({origin,handle(){}}),/INVALID_ALPHA_TLS_CONFIGURATION/);
 assert.throws(()=>createAlphaNodeReadServer({origin,handle(){},tls:{key:'fixture',cert:'fixture',rejectUnauthorized:false}}),/INVALID_ALPHA_TLS_CONFIGURATION/);
});

function productionExchange(url,index=1,extra={}){
 const x=exchange({url,headers:['Host','alpha.invalid'],...extra});
 x.req.socket.remoteAddress='192.0.2.'+index;
 return x;
}
test('five simultaneous Community openings share public lists but isolate all five session checks',async()=>{
 const urls=['/v1/workshop?q=&sort=new&limit=24&editorial=1','/v1/workshop/featured?editorial=1','/v1/flags?limit=12&v=2&page=0'];
 let active=0,peak=0,calls=0;
 const ingress=createAlphaNodeReadIngress({origin,production:true,async handle(r){
  calls++;peak=Math.max(peak,++active);
  await new Promise(resolve=>setTimeout(resolve,12));
  active--;
  return json({path:r.url,auth:r.headers.get('authorization')});
 }});
 const results=await Promise.all(Array.from({length:5},async(_,i)=>{
  const reads=urls.map(url=>productionExchange(url,i+1));
  const bearer='Bearer test.user.'+i;
  reads.push(productionExchange('/v1/me/session',i+1,{headers:['Host','alpha.invalid','Authorization',bearer]}));
  const responses=await Promise.all(reads.map(x=>x.call(ingress)));
  for(const [j,res] of responses.entries()){
   assert.equal(res.status,200);
   assert.deepEqual(JSON.parse(res.body),{path:origin+(urls[j]??'/v1/me/session'),auth:j===3?bearer:null});
  }
  return responses.length;
 }));
 assert.equal(results.reduce((a,b)=>a+b),20);
 assert.equal(peak,2);assert.equal(calls,8);
 await productionExchange(urls[0]).call(ingress);
 assert.equal(calls,9,'no completed server response retained');
});
test('a Workshop action waits for a flag transfer and runs only once',async()=>{
 const hold=deferred(),calls=[];
 const ingress=createAlphaNodeReadIngress({origin,production:true,contentRead:true,async handle(r){
  calls.push(r.method);
  if(r.method==='GET'){await hold.promise;return json({error:{code:'NOT_FOUND'}},404);}
  return json({ok:true});
 }});
 const flag=productionExchange('/v1/flags/'+randomUUID()+'/image').call(ingress);
 const click=productionExchange('/v1/workshop/actions',2,{method:'POST',headers:['Host','alpha.invalid','Authorization','Bearer '+token,'Content-Length','2','Content-Type','application/json']}).call(ingress);
 assert.deepEqual(calls,['GET']);hold.resolve();
 assert.equal((await flag).status,404);assert.equal((await click).status,200);
 assert.deepEqual(calls,['GET','POST']);
});
test('queued disconnects, deadlines and capacity limits cannot dispatch extra work',async()=>{
 const hold=deferred();let count=0;
 const ingress=createAlphaNodeReadIngress({origin,production:true,deadlineMs:100,async handle(){count++;await hold.promise;return json({});}});
 const players=Array.from({length:19},(_,i)=>productionExchange('/v1/me/session',i+1));
 const all=players.map(x=>x.call(ingress));
 assert.equal((await all.at(-1)).status,503);
 players[3].req.aborted=true;players[3].req.emit('aborted');
 await all[3];assert.equal(players[3].res.headersSent,false);
 assert.equal((await all[2]).status,503);assert.equal(count,2);
 await Promise.all(all.slice(2));hold.resolve();await Promise.all(all);assert.equal(count,2);
});
