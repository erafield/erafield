import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {createContentWriterClient} from '../client/contentWriterClient.mjs';
import {createContentWriterRequestHandler} from '../api/contentWriterRequestHandler.mjs';
import {createAlphaPlayerSessionRuntime} from '../client/alphaPlayerSessionRuntime.mjs';
const origin='https://alpha.invalid',token='qa.owner.token',owner=randomUUID(),other=randomUUID(),bytes=Buffer.from('synthetic package bytes'),sha=createHash('sha256').update(bytes).digest('hex');
const h='a'.repeat(64),id=()=>randomUUID(),prefix='/v1/workshop/publications',cloudPrefix='/v1/me/cloud/revisions';
const metadata=(extra={})=>({requestId:id(),scenarioId:null,expectedVersionId:null,title:'Fixture',sha256:sha,bytes:bytes.length,categories:['historical'],tags:['test'],profileId:id(),localScenarioId:'fixture',nativeSourceId:id(),reviewId:id(),localProjectionSha256:h,licenseDeclarationSha256:h,licenseNoticeSha256:h,submissionEvidenceSha256:h,...extra});
const cloudMetadata=(extra={})=>({requestId:id(),campaignId:id(),baseRevisionId:null,saveSha256:sha,saveBytes:bytes.length,saveSchemaVersion:1,gameVersion:'fixture-build',dependencyKind:'workshop',scenarioId:id(),scenarioVersionId:id(),...extra});
const identity=(accountId=owner)=>Response.json({schemaVersion:1,accountId,emailVerified:true,profileComplete:true,mfaSatisfied:false},{headers:{'Cache-Control':'no-store'}});
const state=(accountId=owner)=>Object.freeze({phase:'verified',account:Object.freeze({accountId,emailVerified:true,profileComplete:true,mfaSatisfied:false})});
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
const json=(v,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'no-store'}});
const err=(code,status)=>json({error:{code}},status);
function fixture(){
 let selected=state(),canonical=owner,requestCount=0,writeCount=0,uploadCount=0,mutate=null,loss=false,hold=null;
 const ledger=new Map(),verifyCalls=[],calls=[];
 const writer={
  async reserveWorkshop(t,m){assert.equal(t,token);writeCount++;let entry=ledger.get(m.requestId);if(entry){assert.deepEqual(entry.m,m);return entry.r;}
   const r={schemaVersion:1,requestId:m.requestId,reservationId:id(),scenarioId:m.scenarioId??id(),versionId:id(),sha256:m.sha256,bytes:m.bytes,currentVersionId:m.expectedVersionId,visibility:m.expectedVersionId?'published':'draft',phase:'reserved'};
   ledger.set(m.requestId,{m,r});return r;
  },
  async reserveCloud(t,m){assert.equal(t,token);writeCount++;let entry=ledger.get(m.requestId);if(entry){assert.deepEqual(entry.m,m);return entry.r;}
   const r={schemaVersion:1,requestId:m.requestId,campaignId:m.campaignId,revisionId:id(),baseRevisionId:m.baseRevisionId,saveSha256:m.saveSha256,saveBytes:m.saveBytes,outcome:null,available:true,phase:'reserved'};
   ledger.set(m.requestId,{m,r});return r;
  },
  async attempt(t,kind,k){assert.equal(t,token);const v=ledger.get(k)?.r;return v??null;},
  async expect(t,kind,k){assert.equal(t,token);const e=[...ledger.values()].find(x=>(x.r.reservationId??x.r.revisionId)===k);return {bytes:e.r.bytes??e.r.saveBytes};},
  async finalizeWorkshop(t,k,b){assert.equal(t,token);uploadCount++;assert.deepEqual(Buffer.from(b),bytes);const e=[...ledger.values()].find(x=>x.r.reservationId===k);e.r={...e.r,phase:'committed',currentVersionId:e.r.versionId,visibility:'published'};return e.r;},
  async finalizeCloud(t,k,b){assert.equal(t,token);uploadCount++;assert.deepEqual(Buffer.from(b),bytes);const e=[...ledger.values()].find(x=>x.r.revisionId===k);e.r={...e.r,phase:'committed',outcome:'conflict'};return e.r;}
 };
 const handler=createContentWriterRequestHandler({origin,writer});
 const options={origin,getSession:async()=>({data:{session:{access_token:token,refresh_token:'never-return-refresh'}}}),getAccountState:()=>selected,
  verifyRequest:async r=>{verifyCalls.push(r);assert.equal(r.url,origin+'/v1/me/session');assert.equal(r.headers.get('authorization'),'Bearer '+token);return identity(canonical);},
  writeRequest:async r=>{
   requestCount++;calls.push({url:r.url,method:r.method,headers:Object.fromEntries(r.headers),credentials:r.credentials,redirect:r.redirect,cache:r.cache});
   assert.equal(r.headers.get('authorization'),'Bearer '+token);assert.equal(r.headers.has('cookie'),false);
   if(hold)await hold.promise;
   const response=await handler(r);
   if(loss){loss=false;throw Error('fixture lost acknowledgement');}
   return mutate?await mutate(response):response;
  }};
 const client=createContentWriterClient(options);
 return {client,ledger,calls,verifyCalls,options,stats:()=>({requestCount,writeCount,uploadCount}),select:v=>selected=v,canonical:v=>canonical=v,mutate:v=>mutate=v,lose:()=>loss=true,hold:v=>hold=v};
}
test('real Fetch handler contract: exact owner intent, reserve and immutable upload, no raw token in result',async()=>{
 const x=fixture(),m=metadata(),intent=x.client.prepare('workshop',owner,m);m.title='changed outside intent';
 assert.equal((await x.client.upload(intent,bytes)).phase,'reserve_required');
 assert.equal((await x.client.reserve({...intent})).phase,'invalid_input');
 const reserved=await x.client.reserve(intent);assert.equal(reserved.phase,'reserved');
 assert.equal(x.ledger.get(intent.metadata.requestId).m.title,'Fixture');
 assert.equal(x.calls[0].url,origin+prefix+'/reserve');
 assert.equal(x.calls[0].headers['content-length'],String(Buffer.byteLength(JSON.stringify(intent.metadata))));
 assert.equal((await x.client.upload(intent,Buffer.alloc(bytes.length))).phase,'invalid_input');
 const committed=await x.client.upload(intent,bytes);assert.equal(committed.phase,'committed');assert.equal(committed.receipt.currentVersionId,reserved.receipt.versionId);
 assert.equal(x.calls[1].url,origin+prefix+'/'+reserved.receipt.reservationId+'/package');
 assert.equal(x.calls[1].headers['content-length'],String(bytes.length));
 assert.equal(x.calls[1].headers['content-type'],'application/zip');
 assert.ok(x.calls.every(c=>c.credentials==='omit'&&c.redirect==='error'&&c.cache==='no-store'));
 assert.equal(JSON.stringify(committed).includes(token),false);
 assert.equal((await x.client.upload(intent,bytes)).phase,'reserve_required');
 assert.equal(x.stats().uploadCount,1);assert.equal(x.verifyCalls.length,2);
});
test('lost reserve acknowledgement requires explicit reconciliation and exact reserve replay, not a second ID',async()=>{
 const x=fixture(),intent=x.client.prepare('workshop',owner,metadata());
 x.lose();assert.equal((await x.client.reserve(intent)).phase,'outcome_unknown');
 assert.equal((await x.client.reserve(intent)).phase,'reconciliation_required');
 assert.equal((await x.client.upload(intent,bytes)).phase,'reconciliation_required');
 assert.equal(x.stats().requestCount,1);
 const r=await x.client.reconcile(intent);assert.equal(r.phase,'reserved');
 assert.equal((await x.client.upload(intent,bytes)).phase,'reserve_required');
 const replay=await x.client.reserve(intent);assert.deepEqual(replay.receipt,r.receipt);
 assert.equal((await x.client.upload(intent,bytes)).phase,'committed');
 assert.equal(x.ledger.size,1);assert.equal(x.stats().uploadCount,1);
});
test('cloud conflict and lost upload acknowledgement reconcile without another write; fresh runtime recovery',async()=>{
 const x=fixture(),m=cloudMetadata(),intent=x.client.prepare('cloud',owner,m);
 const r=await x.client.reserve(intent);assert.equal(r.phase,'reserved');
 x.lose();assert.equal((await x.client.upload(intent,bytes)).phase,'outcome_unknown');
 assert.equal((await x.client.upload(intent,bytes)).phase,'reconciliation_required');
 const recovered=await x.client.reconcile(intent);assert.equal(recovered.phase,'committed');assert.equal(recovered.receipt.outcome,'conflict');
 assert.equal(x.calls.at(-1).url,origin+cloudPrefix+'/attempts/'+m.requestId);
 assert.equal(x.stats().uploadCount,1);
 x.client.dispose();
 const fresh=createContentWriterClient(x.options),restored=fresh.prepare('cloud',owner,m);
 assert.deepEqual(await fresh.reconcile(restored),recovered);
 assert.equal((await fresh.upload(restored,bytes)).phase,'reserve_required');
 assert.equal(x.stats().uploadCount,1);fresh.dispose();
});
test('canonical account mismatch and incomplete or changed account never dispatch mutation',async()=>{
 const x=fixture(),i=x.client.prepare('workshop',owner,metadata());
 x.select(state(other));assert.equal((await x.client.reserve(i)).phase,'sign_in_required');
 x.select({phase:'verified',account:{...state().account,emailVerified:false}});assert.equal((await x.client.reserve(i)).phase,'account_incomplete');
 x.select(state());x.canonical(other);assert.equal((await x.client.reserve(i)).phase,'session_changed');
 assert.equal(x.stats().requestCount,0);
 x.canonical(owner);assert.equal((await x.client.reserve(i)).phase,'reserved');
 x.client.invalidate();assert.equal((await x.client.upload(i,bytes)).phase,'reserve_required');
});
test('ambiguous and malformed response cannot grant a write; mismatched receipt is uncertain',async()=>{
 for(const bad of [
  ()=>Response.redirect(origin+prefix,302),()=>json({phase:'reserved'}),()=>json({error:{code:'WRITE_RECONCILIATION_REQUIRED'}},503),
  ()=>new Response('x'.repeat(4097),{headers:{'Content-Type':'application/json','Cache-Control':'no-store'}}),
  ()=>new Response('{"schemaVersion":1,"schemaVersion":1}',{headers:{'Content-Type':'application/json','Cache-Control':'no-store'}}),
  async r=>json({...await r.json(),sha256:h}),async r=>json({...await r.json(),ownerId:owner}),
  ()=>err('SESSION_INVALID',409)
 ]){
  const x=fixture(),i=x.client.prepare('workshop',owner,metadata());x.mutate(bad);
  assert.equal((await x.client.reserve(i)).phase,'outcome_unknown');
  assert.equal((await x.client.upload(i,bytes)).phase,'reconciliation_required');
 }
 const x=fixture(),i=x.client.prepare('workshop',owner,metadata());x.mutate(()=>err('WORKSHOP_ADMISSION_UNVERIFIED',403));
 assert.deepEqual(await x.client.reserve(i),{phase:'rejected',requestId:i.metadata.requestId,code:'WORKSHOP_ADMISSION_UNVERIFIED'});
});
test('in-flight session invalidation retains uncertainty and rejects concurrent dispatch',async()=>{
 const x=fixture(),i=x.client.prepare('workshop',owner,metadata()),d=deferred();x.hold(d);
 const p=x.client.reserve(i);while(!x.stats().requestCount)await new Promise(r=>setImmediate(r));
 assert.equal((await x.client.reserve(i)).phase,'busy');
 x.client.invalidate();d.resolve();assert.equal((await p).phase,'outcome_unknown');
 x.hold(null);assert.equal((await x.client.reserve(i)).phase,'reconciliation_required');
 // Aborted handler did not commit, so reconcile exact ID before explicit replay.
 assert.equal((await x.client.reconcile(i)).phase,'not_found');assert.equal((await x.client.reserve(i)).phase,'reserved');
});
test('stalled response body cancellation fences completion; known receipt cannot disappear or change identity',async()=>{
 const x=fixture(),i=x.client.prepare('workshop',owner,metadata());const first=await x.client.reserve(i);
 x.mutate(()=>err('NOT_FOUND',404));assert.equal((await x.client.reconcile(i)).phase,'unavailable');
 x.mutate(async r=>json({...await r.json(),versionId:id()}));assert.equal((await x.client.reconcile(i)).phase,'unavailable');
 x.mutate(null);assert.deepEqual((await x.client.reconcile(i)).receipt,first.receipt);
 let cancel=false,entered=false;
 x.mutate(()=>new Response(new ReadableStream({start(){entered=true;},cancel(){cancel=true;}}),{headers:{'Content-Type':'application/json','Cache-Control':'no-store'}}));
 const p=x.client.reserve(i);while(!entered)await new Promise(r=>setImmediate(r));await new Promise(r=>setImmediate(r));
 x.client.invalidate();assert.equal((await p).phase,'outcome_unknown');assert.equal(cancel,true);
});
test('session runtime only exposes optional writer, binds same captured token and fences logout',async()=>{
 const x=fixture();let callback,session=null,options,authCalls=0;
 const auth={onAuthStateChange(f){callback=f;return {data:{subscription:{unsubscribe(){}}}};},async getSession(){return {data:{session}};},
  async signInWithPassword(){authCalls++;session={access_token:token,refresh_token:'fixture-refresh'};callback('SIGNED_IN',session);return {data:{session}};},
  async signOut(){session=null;callback('SIGNED_OUT',null);await options.global.fetch('https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1/logout?scope=local',{method:'POST'});return {error:null};}};
 const cfg={origin,publishableKey:'sb_publishable_fixture',createClient(_u,_k,o){options=o;return {auth};},fetchImpl:async r=>r.url===origin+'/v1/me/session'?identity():new Response(null,{status:204})};
 const closed=createAlphaPlayerSessionRuntime(cfg);assert.equal(Object.hasOwn(closed,'contentWriter'),false);closed.dispose();
 const runtime=createAlphaPlayerSessionRuntime({...cfg,contentRequest:x.options.writeRequest});
 const writer=runtime.contentWriter,i=writer.prepare('workshop',owner,metadata());
 assert.equal((await writer.reserve(i)).phase,'sign_in_required');
 assert.equal((await runtime.signIn('qa@example.invalid','fixture-only')).phase,'signed_in_unverified');
 assert.equal((await writer.reserve(i)).phase,'sign_in_required');
 assert.equal((await runtime.sessionClient.verify()).phase,'verified');
 assert.equal((await writer.reserve(i)).phase,'reserved');
 assert.equal((await runtime.signOut()).phase,'signed_out');
 assert.equal((await writer.upload(i,bytes)).phase,'reserve_required');
 assert.equal(x.stats().uploadCount,0);assert.equal(authCalls,1);runtime.dispose();
 assert.equal((await writer.reconcile(i)).phase,'invalid_input');
});
