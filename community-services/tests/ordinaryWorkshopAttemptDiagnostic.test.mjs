import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {randomUUID} from 'node:crypto';
import {createConnectedContentTransport} from '../client/connectedContentTransport.mjs';
const origin='https://api.erafield.net',id=randomUUID(),url=origin+'/v1/workshop/publications/attempts/'+id;
const req=(u=url,options={})=>new Request(u,{method:'GET',cache:'no-store',credentials:'omit',redirect:'error',headers:{accept:'application/json',authorization:'Bearer synthetic.fixture.token'},...options});
const opts={productionAccounts:true,accountManagement:true,workshopLifecycle:true,fullContent:true,workshopOnly:true,ordinaryWorkshop:true};
function mock(status,body,extra=[]){
 const calls=[];let respond;
 const request=(u,o,callback)=>{calls.push({path:u.pathname,method:o.method});const out=new EventEmitter();out.destroy=()=>{};out.end=()=>{respond=()=>{const res=new PassThrough();res.statusCode=status;res.complete=true;res.rawHeaders=['Cache-Control','no-store','Content-Type','application/json','Content-Length',String(Buffer.byteLength(body)),...extra];callback(res);res.end(Buffer.from(body));};queueMicrotask(respond);};return out;};
 return {request,calls};
}
for(const [status,code] of [[404,'NOT_FOUND'],[503,'COMMUNITY_UNAVAILABLE'],[401,'SESSION_INVALID'],[503,'synthetic-private-value']]){
 test('bounded attempt observation '+status+' '+code,async t=>{
  const events=[],m=mock(status,JSON.stringify({error:{code}})),transport=createConnectedContentTransport({...opts,attemptDiagnostic:e=>events.push(e),request:m.request});t.after(()=>transport.dispose());
  const r=await transport.request(req());assert.equal(r.status,status);assert.deepEqual(await r.json(),{error:{code}});
  assert.deepEqual(m.calls,[{path:new URL(url).pathname,method:'GET'}]);assert.deepEqual(events.map(x=>x.stage),['transport_entered','request_invoked','request_created','response_received','response_accepted']);
  assert.deepEqual(events.at(-1),{stage:'response_accepted',status,code:code==='synthetic-private-value'?'UNRECOGNIZED':code});
  assert.ok(!JSON.stringify(events).includes('synthetic.fixture.token'));assert.ok(!JSON.stringify(events).includes(id));assert.ok(!JSON.stringify(events).includes('synthetic-private-value'));
 });
}
test('malformed response preserves raw HTTP status, never treats it as accepted',async t=>{
 const events=[],m=mock(503,'{"error":{"code":"COMMUNITY_UNAVAILABLE"}}',['Content-Encoding','gzip']),transport=createConnectedContentTransport({...opts,attemptDiagnostic:e=>events.push(e),request:m.request});t.after(()=>transport.dispose());
 await assert.rejects(transport.request(req()),/CONNECTED_CONTENT_TRANSPORT_UNAVAILABLE/);assert.deepEqual(events.at(-1),{stage:'transport_failed',status:503,code:null});assert.ok(!events.some(x=>x.stage==='response_accepted'));
});
test('local heavy capacity blocks attempt before request dispatch',async t=>{
 const events=[],calls=[];let entered,release;const ready=new Promise(r=>entered=r);
 const request=(u,o,callback)=>{calls.push(u.pathname);const out=new EventEmitter();out.destroy=()=>{};out.end=()=>{release=()=>{const res=new PassThrough();const b=Buffer.from('{}');res.statusCode=200;res.complete=true;res.rawHeaders=['Cache-Control','no-store','Content-Type','application/json','Content-Length','2'];callback(res);res.end(b);};entered();};return out;};
 const transport=createConnectedContentTransport({...opts,attemptDiagnostic:e=>events.push(e),request});t.after(()=>transport.dispose());
 const body=Buffer.from('{}'),inflight=transport.request(req(origin+'/v1/workshop/actions',{method:'POST',headers:{accept:'application/json',authorization:'Bearer synthetic.fixture.token','content-type':'application/json','content-length':String(body.length)},body}));
 await ready;try{await assert.rejects(transport.request(req()),/CONNECTED_CONTENT_TRANSPORT_UNAVAILABLE/);assert.deepEqual(events.map(e=>e.stage),['transport_entered','capacity_busy']);assert.deepEqual(calls,['/v1/workshop/actions']);}finally{release();await inflight;}
});
test('guard/network failure distinct from HTTP failure, no diagnostics on unrelated routes',async t=>{
 const events=[];const transport=createConnectedContentTransport({...opts,attemptDiagnostic:e=>events.push(e),request:()=>{throw Error('private data not projected');}});t.after(()=>transport.dispose());
 await assert.rejects(transport.request(req()),/CONNECTED_CONTENT_TRANSPORT_UNAVAILABLE/);assert.deepEqual(events.map(e=>e.stage),['transport_entered','request_invoked','transport_failed']);assert.equal(events.at(-1).status,null);
 events.length=0;await assert.rejects(transport.request(req(origin+'/v1/me/session')),/CONNECTED_CONTENT_TRANSPORT_UNAVAILABLE/);assert.deepEqual(events,[]);
 events.length=0;await assert.rejects(transport.request(req(url,{headers:{accept:'application/json'}})),/CONNECTED_CONTENT_TRANSPORT_UNAVAILABLE/);assert.deepEqual(events.map(e=>e.stage),['transport_entered','route_rejected']);
});

import {createHash} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import https from 'node:https';
import {createConnectedContentRuntime} from '../client/connectedContentRuntime.mjs';
test('actual ordinary runtime checks the same durable intent through session verification and GET only',async t=>{
 const root=await mkdtemp(join(tmpdir(),'erafield-attempt-only-'));let rt,session=null,change,code='NOT_FOUND',status=404,owner=randomUUID();
 const calls=[],auth={onAuthStateChange(f){change=f;return {data:{subscription:{unsubscribe(){}}}};},async getSession(){return {data:{session}};},async signInWithPassword(){session={access_token:'synthetic.fixture.token',refresh_token:'fixture-refresh'};change('SIGNED_IN',session);return {data:{session}};},async signOut(){return {error:null};},async signUp(){assert.fail();},async verifyOtp(){assert.fail();},async refreshSession(){assert.fail();}};
 const requestId=randomUUID(),target='/v1/workshop/publications/attempts/'+requestId;
 t.mock.method(https,'request',(u,o,cb)=>{
  const out=new EventEmitter();out.destroy=()=>{};out.end=()=>queueMicrotask(()=>{
   try{calls.push({path:u.pathname,method:o.method});assert.equal(u.origin,origin);assert.equal(o.method,'GET');assert.equal(new Headers(o.headers).get('authorization'),'Bearer synthetic.fixture.token');
    const r=u.pathname==='/v1/me/session'?Response.json({schemaVersion:1,accountId:owner,emailVerified:true,profileComplete:true,mfaSatisfied:false},{headers:{'Cache-Control':'no-store'}}):u.pathname===target?Response.json({error:{code}},{status,headers:{'Cache-Control':'no-store'}}):assert.fail('unexpected route');
    void r.arrayBuffer().then(body=>{const s=new PassThrough();s.statusCode=r.status;s.rawHeaders=[...r.headers].flat();s.complete=true;cb(s);s.end(Buffer.from(body));}).catch(e=>out.emit('error',e));
   }catch(e){out.emit('error',e);}
  });return out;
 });
 try{
  rt=await createConnectedContentRuntime({...opts,publishableKey:'sb_publishable_fixture',createClient:()=>({auth}),restrictedAuth:true,journalRoot:root,assertCustody:()=>true,sessionVault:{take:async()=>null,replace:async()=>true,clear:async()=>true}});
  await rt.accountRuntime.initializePersistence({rememberOnFutureSignIn:false});
  assert.equal((await rt.accountRuntime.signIn('fixture@example.invalid','fixture-only','fixture-only')).phase,'signed_in_unverified');
  assert.equal((await rt.accountRuntime.sessionClient.verify()).account.accountId,owner);
  const bytes=Buffer.from(JSON.stringify({schema:'open-historia-scenario-bundle/2',version:2,mode:'full',scenario:{id:'moon',name:'Moon Republics'},data:{actions:{},advisor:{},chat:{},events:{},game:{},prompts:{},world:{customRegions:true}},assets:{regionsGeojson:{mode:'embedded',fileName:'regions.geojson',data:{type:'FeatureCollection',features:[{type:'Feature',properties:{id:'moon-1',gid0:'Luna',owner:'Luna'},geometry:{type:'Polygon',coordinates:[[[0,0],[4,0],[4,4],[0,4],[0,0]]]}}]}}}}));
  const m={requestId,scenarioId:null,expectedVersionId:null,title:'Moon Republics',description:'Original fixture',sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length,mediaType:'application/json',categories:['fictional'],tags:[],rightsAcknowledged:true};
  assert.equal((await rt.content.stageUpload('workshop',m,bytes)).phase,'staged');calls.length=0;
  let checked=await rt.content.checkAttempt(requestId);assert.equal(checked.phase,'not_found');assert.deepEqual(checked.trace.at(-1),{stage:'response_accepted',status:404,code:'NOT_FOUND'});assert.deepEqual(calls,[{path:'/v1/me/session',method:'GET'},{path:target,method:'GET'}]);
  let pending=await rt.content.listOperations();assert.equal(pending.operations.length,1);assert.equal(pending.operations[0].requestId,requestId);assert.equal(pending.operations[0].terminal,false);assert.equal(pending.operations[0].phase,'not_found');
  calls.length=0;status=503;code='COMMUNITY_UNAVAILABLE';checked=await rt.content.checkAttempt(requestId);assert.equal(checked.phase,'unavailable');assert.deepEqual(checked.trace.at(-1),{stage:'response_accepted',status:503,code:'COMMUNITY_UNAVAILABLE'});assert.deepEqual(calls,[{path:'/v1/me/session',method:'GET'},{path:target,method:'GET'}]);
  pending=await rt.content.listOperations();assert.equal(pending.operations[0].requestId,requestId);assert.equal(pending.operations[0].terminal,false);
 }finally{await rt?.dispose();await rm(root,{recursive:true,force:true});}
});
