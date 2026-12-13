import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {randomUUID,createHash} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {crc32} from 'node:zlib';
import {fixtureScenarioZip} from './publicContentFixture.mjs';
import {createConnectedContentTransport} from '../client/connectedContentTransport.mjs';
import {createConnectedContentReader} from '../client/connectedContentReader.mjs';
import {createConnectedContentRuntime} from '../client/connectedContentRuntime.mjs';
import {createContentWriterRequestHandler} from '../api/contentWriterRequestHandler.mjs';
const origin='https://api.erafield.net',provider='https://dojiwnpjggufhpimpzmz.supabase.co',id=()=>randomUUID(),owner=id(),other=id(),token='qa.fixture.token',hash=b=>createHash('sha256').update(b).digest('hex'),h='a'.repeat(64),zip=fixtureScenarioZip(),scenarioId=id(),versionId=id();
const target=Object.freeze({scenarioId,versionId,packageBytes:zip.length}),packagePath='/v1/workshop/'+scenarioId+'/versions/'+versionId+'/package';
const opts={cache:'no-store',credentials:'omit',redirect:'error'};
const json=(v,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'no-store'}});
const binary=b=>new Response(b,{headers:{'Cache-Control':'no-store','Content-Type':'application/zip','Content-Length':String(b.length),'X-Content-SHA256':hash(b)}});
const account=accountId=>Object.freeze({accountId,emailVerified:true,profileComplete:true,mfaSatisfied:false});
const state=accountId=>Object.freeze({phase:'verified',account:account(accountId)});
const req=(path,headers={Accept:'application/json'},extra={})=>new Request(origin+path,{...opts,headers,...extra});
function archive(entries){
 const l=[],c=[];let offset=0,centralSize=0;
 for(const [name,value] of entries){
  const n=Buffer.from(name),d=Buffer.from(JSON.stringify(value)),a=Buffer.alloc(30),b=Buffer.alloc(46),crc=crc32(d);
  a.writeUInt32LE(0x04034b50);a.writeUInt16LE(20,4);a.writeUInt32LE(crc,14);a.writeUInt32LE(d.length,18);a.writeUInt32LE(d.length,22);a.writeUInt16LE(n.length,26);
  b.writeUInt32LE(0x02014b50);b.writeUInt16LE(0x0314,4);b.writeUInt16LE(20,6);b.writeUInt32LE(crc,16);b.writeUInt32LE(d.length,20);b.writeUInt32LE(d.length,24);b.writeUInt16LE(n.length,28);b.writeUInt32LE(offset,42);
  l.push(a,n,d);c.push(b,n,d.length?Buffer.alloc(0):Buffer.alloc(0));offset+=a.length+n.length+d.length;centralSize+=b.length+n.length;
 }
 const e=Buffer.alloc(22);e.writeUInt32LE(0x06054b50);e.writeUInt16LE(entries.length,8);e.writeUInt16LE(entries.length,10);e.writeUInt32LE(centralSize,12);e.writeUInt32LE(offset,16);return Buffer.concat([...l,...c,e]);
}
const campaignId=id(),revisionId=id(),cloudPath='/v1/me/cloud/revisions/'+revisionId+'/package';
const save=archive([['cloud.json',{schema:'erafield-cloud-save/1',version:1,campaignId,baseRevisionId:null,gameVersion:'qa-build',dependency:{kind:'workshop',scenarioId,scenarioVersionId:versionId}}],['game.json',{schema:'open-historia-game-bundle/1',exportedAt:'2026-12-12T00:00:00Z',game:{accentColor:'',createdAt:'',features:{},description:'',eyebrow:'',heroSubtitle:'',heroTitle:'',name:'Synthetic fixture',subtitle:'',updatedAt:''},data:{actions:[],advisor:[],chat:[],events:[],game:{},prompts:{},world:{}},scenarioRef:{scenarioId,scenarioName:'Synthetic fixture'}}]]);
const revision={campaignId,revisionId,baseRevisionId:null,bytes:save.length,sha256:hash(save),scenarioId,scenarioVersionId:versionId};
const list={schemaVersion:1,quotaBytes:50_000_000,chargedBytes:save.length,campaigns:[{campaignId,headRevisionId:revisionId}],revisions:[revision]};
function fakeTransport(config={}){
 let calls=0,last,closed=0;
 const lookup=(_host,_o,cb)=>cb(null,config.addresses??[{address:'8.8.8.8',family:4}]);
 const request=(u,o,cb)=>{
  calls++;last={u,o};const r=new EventEmitter();r.destroy=()=>closed++;
  r.end=b=>{last.body=b;o.lookup(u.hostname,{all:false},(err,address)=>{
   if(err){r.emit('error',err);return;}assert.equal(address,'8.8.8.8');if(config.stall)return;
   setImmediate(()=>{const s=new PassThrough(),body=config.body??Buffer.from('{}');s.statusCode=config.status??200;s.rawHeaders=config.headers??['Content-Type','application/json','Cache-Control','no-store','Content-Length',String(body.length)];s.complete=true;cb(s);if(!s.destroyed)s.end(body);});
  });};return r;
 };
 return {transport:createConnectedContentTransport({lookup,request}),stats:()=>({calls,last,closed})};
}
test('exact transport accepts private JSON and public ZIP without credential crossover',async()=>{
 const x=fakeTransport();const a=await x.transport.request(req('/v1/me/session',{Accept:'application/json',Authorization:'Bearer '+token}));
 assert.equal(a.status,200);assert.equal(x.stats().last.o.rejectUnauthorized,true);assert.equal(x.stats().last.o.servername,'api.erafield.net');
 assert.equal(x.stats().last.o.headers.authorization,'Bearer '+token);
 const body=Buffer.from('{}');await x.transport.request(req('/v1/workshop/publications/reserve',{Accept:'application/json',Authorization:'Bearer '+token,'Content-Type':'application/json','Content-Length':'2'},{method:'POST',body}));
 assert.deepEqual(x.stats().last.body,body);x.transport.dispose();
 const y=fakeTransport({body:zip,headers:['Content-Type','application/zip','Cache-Control','no-store','Content-Length',String(zip.length),'X-Content-SHA256',hash(zip)]});
 const response=await y.transport.request(req(packagePath,{Accept:'application/zip'}));assert.deepEqual(Buffer.from(await response.arrayBuffer()),zip);assert.equal(y.stats().last.o.headers.authorization,undefined);y.transport.dispose();
});
test('transport denies public bearer, route aliases, private DNS, redirect, encoding, malformed bytes and overlong bodies',async()=>{
 const x=fakeTransport();
 for(const r of [req(packagePath,{Accept:'application/zip',Authorization:'Bearer '+token}),req('/v1/me/session'),req('/v1/me/session?x=1',{Accept:'application/json',Authorization:'Bearer '+token}),req('/v1/workshop'),req('/v1/me/session',{Accept:'application/json',Authorization:'Bearer '+token,Cookie:'x'}),req('/v1/workshop/publications/reserve',{Accept:'application/json',Authorization:'Bearer '+token,'Content-Type':'application/json','Content-Length':'1'},{method:'POST',body:'{}'})])await assert.rejects(x.transport.request(r));
 assert.equal(x.stats().calls,0);x.transport.dispose();
 for(const c of [{addresses:[{address:'127.0.0.1',family:4}]},{status:302},{body:Buffer.alloc(4097)},{headers:['Content-Type','application/json','Cache-Control','no-store','Content-Encoding','gzip']},{headers:['Content-Type','application/json','Cache-Control','no-store','Content-Length','5']}]){const y=fakeTransport(c);await assert.rejects(y.transport.request(req('/v1/me/session',{Accept:'application/json',Authorization:'Bearer '+token})));y.transport.dispose();}
});
test('transport aborts stalled write and blocks overlapping heavy requests',async()=>{
 const x=fakeTransport({stall:true}),a=new AbortController(),request=()=>req('/v1/workshop/publications/reserve',{Accept:'application/json',Authorization:'Bearer '+token,'Content-Type':'application/json','Content-Length':'2'},{method:'POST',body:'{}',signal:a.signal});
 const p=x.transport.request(request());const rejected=assert.rejects(p);await assert.rejects(x.transport.request(request()));a.abort();await rejected;x.transport.dispose();
});
test('Cabinet read requires current exact selected revision and repeats same bearer verification',async()=>{
 let selected=state(owner),canonical=owner,checks=0,reads=0,guest=0;
 const reader=createConnectedContentReader({origin,getSession:async()=>({data:{session:{access_token:token}}}),getAccountState:()=>selected,verifyRequest:async r=>{checks++;assert.equal(r.headers.get('authorization'),'Bearer '+token);return json({schemaVersion:1,...account(canonical)});},contentRequest:async r=>{
  if(r.url===origin+packagePath){guest++;assert.equal(r.headers.has('authorization'),false);return binary(zip);}
  reads++;assert.equal(r.headers.get('authorization'),'Bearer '+token);return r.url.endsWith('/saves')?json(list):binary(save);
 }});
 assert.equal((await reader.workshop(target)).phase,'verified_bytes');assert.equal(guest,1);assert.equal(checks,0);
 assert.equal((await reader.cloud(revision)).phase,'selection_required');
 const l=await reader.cloudList();assert.equal(l.phase,'available');assert.equal(checks,2);
 const r=l.snapshot.revisions[0];assert.equal((await reader.cloud({...r})).phase,'selection_required');
 assert.deepEqual((await reader.cloud(r)).bytes,save);assert.equal(checks,4);
 canonical=other;assert.equal((await reader.cloud(r)).phase,'session_invalid');assert.equal(reads,2);
 canonical=owner;selected=state(owner);assert.equal((await reader.cloud(r)).phase,'selection_required');reader.dispose();
});
test('failed list clears old selection and post-delivery identity change discards private bytes',async()=>{
 const selected=state(owner);let n=0,failList=false,change=false;
 const reader=createConnectedContentReader({origin,getSession:async()=>({data:{session:{access_token:token}}}),getAccountState:()=>selected,verifyRequest:async()=>json({schemaVersion:1,...account(change&&++n===2?other:owner)}),contentRequest:async r=>r.url.endsWith('/saves')?json(failList?{...list,chargedBytes:0}:list):binary(save)});
 let l=await reader.cloudList();assert.equal(l.phase,'available');failList=true;assert.equal((await reader.cloudList()).phase,'unavailable');assert.equal((await reader.cloud(l.snapshot.revisions[0])).phase,'selection_required');
 failList=false;l=await reader.cloudList();change=true;n=0;assert.equal((await reader.cloud(l.snapshot.revisions[0])).phase,'session_invalid');reader.dispose();
});
function backend(){
 let session=null,change,options,receipt=null,lost=false,uploads=0,reserves=0;
 const auth={onAuthStateChange(f){change=f;return {data:{subscription:{unsubscribe(){}}}};},async getSession(){return {data:{session}};},async signInWithPassword(){session={access_token:token};change('SIGNED_IN',session);return {data:{session}};},async signOut(){session=null;change('SIGNED_OUT',null);await options.global.fetch(provider+'/auth/v1/logout?scope=local',{method:'POST'});return {error:null};}};
 const createClient=(_u,_k,o)=>{options=o;return {auth};};
 const writer={reserveWorkshop:async(_t,m)=>{reserves++;return receipt??={schemaVersion:1,requestId:m.requestId,reservationId:id(),scenarioId:id(),versionId:id(),sha256:m.sha256,bytes:m.bytes,currentVersionId:null,visibility:'draft',phase:'reserved'};},reserveCloud:async()=>assert.fail(),attempt:async()=>receipt,expect:async()=>({bytes:zip.length}),finalizeWorkshop:async(_t,_k,b)=>{uploads++;assert.deepEqual(b,zip);receipt={...receipt,phase:'committed',currentVersionId:receipt.versionId,visibility:'published'};return receipt;},finalizeCloud:async()=>assert.fail()};
 const handler=createContentWriterRequestHandler({origin,writer});
 const transport=()=>({dispose(){},async request(r){
  if(r.url===origin+packagePath){assert.equal(r.headers.has('authorization'),false);return binary(zip);}
  assert.equal(r.headers.get('authorization'),'Bearer '+token);
  if(r.url.endsWith('/v1/me/session'))return json({schemaVersion:1,...account(owner)});
  if(r.url.endsWith('/saves'))return json(list);
  if(r.url===origin+cloudPath)return binary(save);
  const out=await handler(r);if(lost&&r.method==='PUT'){lost=false;throw Error('fixture lost response');}return out;
 }});
 return {createClient,transport,authRequest:async r=>{assert.equal(r.url,provider+'/auth/v1/logout?scope=local');return new Response(null,{status:204});},lose(){lost=true;},stats:()=>({reserves,uploads})};
}
test('connected composition: guest archive, verified Cabinet, durable upload recovery after reopen',async()=>{
 const root=await mkdtemp(join(tmpdir(),'erafield-connected-qa-')),b=backend();let rt;
 const open=()=>createConnectedContentRuntime({publishableKey:'sb_publishable_fixture',createClient:b.createClient,authRequest:b.authRequest,journalRoot:root,transport:b.transport()});
 try{
  rt=await open();let stage=await rt.content.stageWorkshop(target);assert.equal(stage.phase,'verified_archive');const first=stage.handle;
  stage=await rt.content.stageWorkshop(target);assert.equal(rt.content.takeArchive(first),null);
  assert.deepEqual(rt.content.takeArchive(stage.handle).bytes,zip);assert.equal(rt.content.takeArchive(stage.handle),null);
  assert.equal((await rt.content.cloudList()).phase,'sign_in_required');
  assert.equal((await rt.accountRuntime.signIn('qa@example.invalid','fixture-only')).phase,'signed_in_unverified');
  assert.equal((await rt.accountRuntime.sessionClient.verify()).phase,'verified');
  const l=await rt.content.cloudList();assert.equal(l.phase,'available');
  stage=await rt.content.stageCloud(l.snapshot.revisions[0]);assert.equal(stage.phase,'verified_archive');assert.deepEqual(rt.content.takeArchive(stage.handle).bytes,save);
  stage=await rt.content.stageCloud(l.snapshot.revisions[0]);assert.equal(stage.phase,'verified_archive');
  assert.equal((await rt.accountRuntime.signOut()).phase,'signed_out');assert.equal(rt.content.takeArchive(stage.handle),null);
  await rt.accountRuntime.signIn('qa@example.invalid','fixture-only');await rt.accountRuntime.sessionClient.verify();
  const m={requestId:id(),scenarioId:null,expectedVersionId:null,title:'Fixture',sha256:hash(zip),bytes:zip.length,categories:['historical'],tags:[],profileId:id(),localScenarioId:'fixture',nativeSourceId:id(),reviewId:id(),localProjectionSha256:h,licenseDeclarationSha256:h,licenseNoticeSha256:h,submissionEvidenceSha256:h};
  assert.equal((await rt.content.stageUpload('workshop',m,zip)).phase,'staged');assert.equal((await rt.content.reserve(m.requestId)).phase,'reserved');
  b.lose();assert.equal((await rt.content.upload(m.requestId)).phase,'outcome_unknown');await rt.dispose();rt=await open();
  await rt.accountRuntime.signIn('qa@example.invalid','fixture-only');await rt.accountRuntime.sessionClient.verify();
  assert.equal((await rt.content.reconcile(m.requestId)).phase,'committed');assert.equal((await rt.content.upload(m.requestId)).phase,'terminal');assert.deepEqual(b.stats(),{reserves:1,uploads:1});
 }finally{await rt?.dispose();await rm(root,{recursive:true,force:true});}
});
