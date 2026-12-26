import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readdir,readFile,writeFile,link} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {crc32} from 'node:zlib';
import {fixtureScenarioZip} from './publicContentFixture.mjs';
import {createContentWriterClient} from '../client/contentWriterClient.mjs';
import {createContentWriterRequestHandler} from '../api/contentWriterRequestHandler.mjs';
import {createContentOperationJournal} from '../client/contentOperationJournal.mjs';
import {createDurableContentClient} from '../client/durableContentClient.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex'),id=()=>randomUUID(),h='a'.repeat(64),origin='https://alpha.invalid',owner=id(),other=id(),token='qa.owner.token',zip=fixtureScenarioZip();
const state=(accountId=owner)=>Object.freeze({phase:'verified',account:Object.freeze({accountId,emailVerified:true,profileComplete:true,mfaSatisfied:false})});
const workshop=(b=zip,extra={})=>({requestId:id(),scenarioId:null,expectedVersionId:null,title:'Synthetic journal fixture',sha256:hash(b),bytes:b.length,categories:['historical'],tags:['test'],profileId:id(),localScenarioId:'fixture',nativeSourceId:id(),reviewId:id(),localProjectionSha256:h,licenseDeclarationSha256:h,licenseNoticeSha256:h,submissionEvidenceSha256:h,...extra});
function archive(entries){
 const l=[],c=[];let offset=0,centralSize=0;
 for(const [name,value] of entries){
  const n=Buffer.from(name),d=Buffer.from(JSON.stringify(value)),a=Buffer.alloc(30),b=Buffer.alloc(46),crc=crc32(d);
  a.writeUInt32LE(0x04034b50);a.writeUInt16LE(20,4);a.writeUInt32LE(crc,14);a.writeUInt32LE(d.length,18);a.writeUInt32LE(d.length,22);a.writeUInt16LE(n.length,26);
  b.writeUInt32LE(0x02014b50);b.writeUInt16LE(0x0314,4);b.writeUInt16LE(20,6);b.writeUInt32LE(crc,16);b.writeUInt32LE(d.length,20);b.writeUInt32LE(d.length,24);b.writeUInt16LE(n.length,28);b.writeUInt32LE(offset,42);
  l.push(a,n,d);c.push(b,n);offset+=a.length+n.length+d.length;centralSize+=b.length+n.length;
 }
 const e=Buffer.alloc(22);e.writeUInt32LE(0x06054b50);e.writeUInt16LE(entries.length,8);e.writeUInt16LE(entries.length,10);e.writeUInt32LE(centralSize,12);e.writeUInt32LE(offset,16);return Buffer.concat([...l,...c,e]);
}
function cloud(extra={}){
 const campaignId=id(),scenarioId=id(),scenarioVersionId=id(),baseRevisionId=null,gameVersion='qa-build';
 const manifest={schema:'erafield-cloud-save/1',version:1,campaignId,baseRevisionId,gameVersion,dependency:{kind:'workshop',scenarioId,scenarioVersionId}};
 const game={schema:'open-historia-game-bundle/1',exportedAt:'2026-12-12T00:00:00Z',game:{accentColor:'',createdAt:'',features:{},description:'',eyebrow:'',heroSubtitle:'',heroTitle:'',name:'Synthetic fixture',subtitle:'',updatedAt:''},data:{actions:[],advisor:[],chat:[],events:[],game:{},prompts:{},world:extra},scenarioRef:{scenarioId,scenarioName:'Synthetic fixture'}};
 const b=archive([['cloud.json',manifest],['game.json',game]]);
 return {b,m:{requestId:id(),campaignId,baseRevisionId,saveSha256:hash(b),saveBytes:b.length,saveSchemaVersion:1,gameVersion,dependencyKind:'workshop',scenarioId,scenarioVersionId}};
}
function service(){
 let selected=state(),lost=false,mutate=null,calls=0,writes=0,uploads=0;
 const ledger=new Map(),json=v=>Response.json(v,{headers:{'Cache-Control':'no-store'}});
 const reserve=(kind,m)=>{
  writes++;const prior=ledger.get(m.requestId);if(prior){assert.deepEqual(prior.m,m);return prior.r;}
  const r=kind==='workshop'?{schemaVersion:1,requestId:m.requestId,reservationId:id(),scenarioId:m.scenarioId??id(),versionId:id(),sha256:m.sha256,bytes:m.bytes,currentVersionId:m.expectedVersionId,visibility:m.expectedVersionId?'published':'draft',phase:'reserved'}:
   {schemaVersion:1,requestId:m.requestId,campaignId:m.campaignId,revisionId:id(),baseRevisionId:m.baseRevisionId,saveSha256:m.saveSha256,saveBytes:m.saveBytes,outcome:null,available:true,phase:'reserved'};
  ledger.set(m.requestId,{m,r,owner:selected.account.accountId});return r;
 };
 const find=k=>[...ledger.values()].find(x=>(x.r.reservationId??x.r.revisionId)===k&&x.owner===selected.account.accountId);
 const writer={reserveWorkshop:async(_t,m)=>reserve('workshop',m),reserveCloud:async(_t,m)=>reserve('cloud',m),
  attempt:async(_t,_kind,k)=>{const e=ledger.get(k);return e?.owner===selected.account.accountId?e.r:null;},
  expect:async(_t,_kind,k)=>{const e=find(k);return {bytes:e.r.bytes??e.r.saveBytes};},
  finalizeWorkshop:async(_t,k,b)=>{uploads++;const e=find(k);assert.equal(hash(b),e.m.sha256);e.r={...e.r,phase:'committed',currentVersionId:e.r.versionId,visibility:'published'};return e.r;},
  finalizeCloud:async(_t,k,b)=>{uploads++;const e=find(k);assert.equal(hash(b),e.m.saveSha256);e.r={...e.r,phase:'committed',outcome:'conflict'};return e.r;}};
 const handler=createContentWriterRequestHandler({origin,writer});
 const options={origin,getSession:async()=>({data:{session:{access_token:token}}}),getAccountState:()=>selected,verifyRequest:async()=>json({schemaVersion:1,...selected.account}),writeRequest:async r=>{
  calls++;const response=await handler(r);if(lost){lost=false;throw Error('fixture lost acknowledgement');}return mutate?await mutate(response):response;
 }};
 return {client:()=>createContentWriterClient(options),state:options.getAccountState,select:v=>selected=v,lose:()=>lost=true,mutate:v=>mutate=v,ledger,stats:()=>({calls,writes,uploads})};
}
async function fixture(run){
 const root=await mkdtemp(join(tmpdir(),'erafield-intent-journal-qa-')),opened=[];
 const open=async options=>{const j=await createContentOperationJournal({root,...options});opened.push(j);return j;};
 try{await run(root,open);}finally{for(const j of opened)await j.close();await rm(root,{recursive:true,force:true});}
}
function compose(journal,s){const client=s.client();return {client,d:createDurableContentClient({journal,client,getAccountState:s.state})};}
test('real journal + actual client/handler, restart after lost reserve, exact replay and committed upload',()=>fixture(async(root,open)=>{
 const s=service(),m=workshop(),j=await open(),a=compose(j,s);
 assert.equal((await a.d.stage('workshop',m,zip)).phase,'staged');s.lose();
 assert.equal((await a.d.reserve(m.requestId)).phase,'outcome_unknown');
 assert.equal((await a.d.reserve(m.requestId)).phase,'reconciliation_required');assert.equal(s.stats().calls,1);
 a.d.dispose();a.client.dispose();await j.close();
 const reopened=await open(),b=compose(reopened,s);
 assert.equal((await b.d.upload(m.requestId)).phase,'reconciliation_required');
 assert.equal((await b.d.reserve(m.requestId)).phase,'reconciliation_required');
 assert.equal((await b.d.reconcile(m.requestId)).phase,'reserved');
 assert.equal((await b.d.upload(m.requestId)).phase,'reconciliation_required');
 assert.equal((await b.d.reserve(m.requestId)).phase,'reserved');
 assert.equal((await b.d.upload(m.requestId)).phase,'committed');
 assert.equal((await b.d.reserve(m.requestId)).phase,'terminal');assert.equal(s.ledger.size,1);assert.equal(s.stats().uploads,1);
 const x=await reopened.read(m.requestId);assert.equal(x.state.committed,true);assert.equal(x.state.terminal,true);assert.equal(x.state.sequence,8);assert.deepEqual(x.bytes,zip);
 for(const name of await readdir(root)){const raw=await readFile(join(root,name));assert.equal(raw.includes(Buffer.from(token)),false);}
}));
test('cloud conflict after lost upload acknowledgement survives reopen; no local overwrite or automatic retry',()=>fixture(async(_root,open)=>{
 const s=service(),{b,m}=cloud(),j=await open(),a=compose(j,s);
 assert.equal((await a.d.stage('cloud',m,b)).phase,'staged');assert.equal((await a.d.reserve(m.requestId)).phase,'reserved');
 s.lose();assert.equal((await a.d.upload(m.requestId)).phase,'outcome_unknown');a.d.dispose();a.client.dispose();await j.close();
 const restored=await open(),c=compose(restored,s);
 assert.equal((await c.d.reserve(m.requestId)).phase,'reconciliation_required');
 const r=await c.d.reconcile(m.requestId);assert.equal(r.phase,'committed');assert.equal(r.receipt.outcome,'conflict');
 assert.equal((await c.d.upload(m.requestId)).phase,'terminal');assert.equal(s.stats().uploads,1);
 assert.deepEqual((await restored.read(m.requestId)).bytes,b);
 const listing=await c.d.list();assert.equal(listing.operations[0].receipt.outcome,'conflict');assert.equal(Object.hasOwn(listing.operations[0],'ownerId'),false);
}));
test('pending write-ahead begin without result is recovered by original request ID, never by new identity',()=>fixture(async(_root,open)=>{
 const s=service(),m=workshop(),j=await open(),client=s.client();
 await j.stage({kind:'workshop',ownerId:owner,metadata:m},zip);
 await j.begin(m.requestId,'reserve');
 // Simulate process loss after remote mutation and before local finish.
 assert.equal((await client.reserve(client.prepare('workshop',owner,m))).phase,'reserved');
 await j.close();client.dispose();
 const reopened=await open(),a=compose(reopened,s);
 assert.equal((await a.d.list()).operations[0].phase,'reconciliation_required');
 assert.equal((await a.d.reserve(m.requestId)).phase,'reconciliation_required');
 assert.equal((await a.d.reconcile(m.requestId)).phase,'reserved');
 assert.equal((await a.d.reserve(m.requestId)).phase,'reserved');
 assert.equal((await a.d.upload(m.requestId)).phase,'committed');assert.equal(s.ledger.size,1);
}));
test('owner isolation, immutable exact stage, snapshot isolation and invalid archive refusal',()=>fixture(async(_root,open)=>{
 const s=service(),m=workshop(),j=await open(),a=compose(j,s),b=Buffer.from(zip);
 const pending=a.d.stage('workshop',m,b);b.fill(0);assert.equal((await pending).phase,'staged');
 const x=await j.read(m.requestId);x.bytes.fill(0);assert.deepEqual((await j.read(m.requestId)).bytes,zip);
 await assert.rejects(j.stage({kind:'workshop',ownerId:owner,metadata:{...m,title:'Different'}},zip),{code:'CONTENT_INTENT_CONFLICT'});
 await assert.rejects(j.stage({kind:'workshop',ownerId:other,metadata:m},zip),{code:'CONTENT_INTENT_CONFLICT'});
 s.select(state(other));assert.deepEqual((await a.d.list()).operations,[]);assert.equal((await a.d.reserve(m.requestId)).phase,'sign_in_required');assert.equal(s.stats().calls,0);
 const bad=Buffer.from('bad archive');await assert.rejects(j.stage({kind:'workshop',ownerId:other,metadata:workshop(bad)},bad));
 const {b:cb,m:cm}=cloud({credentials:{fixture:'not a real credential'}});await assert.rejects(j.stage({kind:'cloud',ownerId:other,metadata:cm},cb),{code:'CLOUD_CREDENTIAL_FIELD'});
 assert.equal(j.stats().intents,1);
}));
test('durable receipt prevents changed version, disappearing attempt and committed downgrade after restart',()=>fixture(async(_root,open)=>{
 const s=service(),m=workshop(),j=await open(),a=compose(j,s);
 await a.d.stage('workshop',m,zip);await a.d.reserve(m.requestId);await a.d.upload(m.requestId);await j.close();a.client.dispose();a.d.dispose();
 const restored=await open(),b=compose(restored,s),original=s.ledger.get(m.requestId).r;
 s.mutate(async r=>Response.json({...await r.json(),versionId:id()},{headers:{'Cache-Control':'no-store'}}));
 assert.equal((await b.d.reconcile(m.requestId)).phase,'unavailable');
 assert.equal((await restored.read(m.requestId)).state.receipt.versionId,original.versionId);
 s.mutate(()=>Response.json({error:{code:'NOT_FOUND'}},{status:404,headers:{'Cache-Control':'no-store'}}));
 assert.equal((await b.d.reconcile(m.requestId)).phase,'unavailable');
 s.mutate(()=>Response.json({...original,phase:'reserved',visibility:'draft',currentVersionId:null},{headers:{'Cache-Control':'no-store'}}));
 assert.equal((await b.d.reconcile(m.requestId)).phase,'unavailable');
 s.mutate(null);
 // Durable prior is restored before dispatch, so the very same coordinator
 // can recover the correct receipt without being poisoned by bad responses.
 assert.equal((await b.d.reconcile(m.requestId)).phase,'committed');
 assert.equal((await b.d.reserve(m.requestId)).phase,'terminal');assert.equal(s.stats().uploads,1);
}));
test('failed local finish after real handler commit reports unknown; no mutation before begin is durable',()=>fixture(async(_root,open)=>{
 const s=service(),m=workshop(),j=await open(),client=s.client();let failBegin=true,failFinish=false;
 const proxy={...j,async begin(...args){if(failBegin)throw Error('fixture begin write failure');return j.begin(...args);},async finish(...args){if(failFinish)throw Error('fixture result write failure');return j.finish(...args);}};
 const d=createDurableContentClient({journal:proxy,client,getAccountState:s.state});await d.stage('workshop',m,zip);
 assert.equal((await d.reserve(m.requestId)).phase,'journal_unavailable');assert.equal(s.stats().calls,0);failBegin=false;
 assert.equal((await d.reserve(m.requestId)).phase,'reserved');failFinish=true;
 assert.equal((await d.upload(m.requestId)).phase,'outcome_unknown');assert.equal((await j.read(m.requestId)).state.pending,'upload');
 d.dispose();client.dispose();await j.close();
 const reopened=await open(),a=compose(reopened,s);assert.equal((await a.d.reconcile(m.requestId)).phase,'committed');assert.equal(s.stats().uploads,1);
}));
test('corrupted event, unexpected staged file, hard-linked input and duplicate root fail closed',()=>fixture(async(root,open)=>{
 const s=service(),m=workshop(),j=await open(),a=compose(j,s);await a.d.stage('workshop',m,zip);
 await assert.rejects(open(),{code:'CONTENT_JOURNAL_ALREADY_OPEN'});
 await a.d.reserve(m.requestId);await j.close();
 const file=join(root,m.requestId+'.0001.event'),old=await readFile(file);await writeFile(file,Buffer.from(old.toString().replace('"reserve"','"upload"')));
 await assert.rejects(open());await writeFile(file,old);
 const orphan=join(root,'.stage-fixture');await writeFile(orphan,'uncommitted fixture');await assert.rejects(open(),{code:'CONTENT_JOURNAL_RECONCILIATION_REQUIRED'});await rm(orphan);
 const duplicate=join(root,id()+'.intent');await link(join(root,m.requestId+'.intent'),duplicate);
 await assert.rejects(open(),{code:'CONTENT_JOURNAL_RECONCILIATION_REQUIRED'});await rm(duplicate);
 const restored=await open();assert.equal((await restored.read(m.requestId)).state.last.phase,'reserved');
}));
test('capacity denies new intent and session change invalidates in-memory upload grant',()=>fixture(async(_root,open)=>{
 const s=service(),m=workshop(),j=await open({maxIntents:1}),a=compose(j,s);
 await a.d.stage('workshop',m,zip);await assert.rejects(j.stage({kind:'workshop',ownerId:owner,metadata:workshop()},zip),{code:'CONTENT_JOURNAL_CAPACITY'});
 await a.d.reserve(m.requestId);s.select(state());assert.equal((await a.d.upload(m.requestId)).phase,'reconciliation_required');
 assert.equal((await a.d.reconcile(m.requestId)).phase,'reserved');assert.equal((await a.d.reserve(m.requestId)).phase,'reserved');assert.equal((await a.d.upload(m.requestId)).phase,'committed');
}));


test('linked intents require exact reviewed dispatch; legacy pending intent is visible only to trusted recovery',()=>fixture(async(_root,open)=>{
 const s=service(),m=workshop(),old=workshop(),j=await open(),a=compose(j,s),localSource={schema:'erafield-local-content-source/1',profileId:m.profileId,localId:m.localScenarioId,captureReviewSha256:h,outboundReviewSha256:h};
 await a.d.stage('workshop',old,zip);
 assert.throws(()=>j.stage({kind:'workshop',ownerId:owner,metadata:m,localSource:{...localSource,localId:'other'}},zip),{code:'INVALID_CONTENT_LOCAL_SOURCE'});
 assert.equal((await a.d.stage('workshop',m,zip,localSource)).phase,'staged');
 assert.equal((await j.read(m.requestId)).header.schema,'erafield-content-intent/2');
 assert.equal((await j.read(old.requestId)).header.schema,'erafield-content-intent/1');
 await assert.rejects(j.stage({kind:'workshop',ownerId:owner,metadata:m,localSource:{...localSource,outboundReviewSha256:'b'.repeat(64)}},zip),{code:'CONTENT_INTENT_CONFLICT'});
 const l=await a.d.listPrepared();assert.equal(l.unlinkedPending,1);assert.equal(l.operations.length,1);let x=l.operations[0];
 const yes=(d,b)=>{assert.equal(d.requestId,m.requestId);assert.deepEqual(b,zip);b.fill(0);return true;};
 assert.equal((await a.d.reserve(m.requestId)).phase,'review_required');
 assert.equal((await a.d.reconcile(m.requestId)).phase,'review_required');
 assert.equal((await a.d.dispatchReviewed(m.requestId,'reserve','b'.repeat(64),yes,()=>true)).phase,'selection_changed');
 assert.equal((await a.d.dispatchReviewed(m.requestId,'reserve',x.fingerprint,()=>false,()=>true)).phase,'review_required');
 assert.equal((await j.read(m.requestId)).state.sequence,0);assert.equal(s.stats().writes,0);
 assert.equal((await a.d.dispatchReviewed(m.requestId,'reserve',x.fingerprint,yes,()=>true)).phase,'reserved');
 x=(await a.d.listPrepared()).operations[0];assert.equal(x.nextAction,'upload');
 // A fresh coordinator retains the receipt, not the ephemeral upload grant.
 a.d.dispose();a.client.dispose();await j.close();
 const jj=await open(),b=compose(jj,s);const fresh=(await b.d.listPrepared()).operations[0];
 assert.equal(fresh.nextAction,'reconcile');assert.notEqual(fresh.fingerprint,x.fingerprint);
 assert.equal((await b.d.dispatchReviewed(m.requestId,'upload',x.fingerprint,yes,()=>true)).phase,'selection_changed');
 assert.equal((await b.d.dispatchReviewed(m.requestId,'reconcile',fresh.fingerprint,yes,()=>true)).phase,'reserved');
 x=(await b.d.listPrepared()).operations[0];assert.equal(x.nextAction,'reserve');
 assert.equal((await b.d.dispatchReviewed(m.requestId,'reserve',x.fingerprint,yes,()=>true)).phase,'reserved');
 x=(await b.d.listPrepared()).operations[0];
 assert.equal((await b.d.dispatchReviewed(m.requestId,'upload',x.fingerprint,yes,()=>true)).phase,'committed');
 assert.equal(s.stats().uploads,1);assert.deepEqual((await jj.read(m.requestId)).bytes,zip);
 s.select(state(other));assert.deepEqual((await b.d.listPrepared()).operations,[]);assert.equal((await b.d.listPrepared()).unlinkedPending,0);
 assert.equal((await b.d.dispatchReviewed(m.requestId,'reconcile',x.fingerprint,yes,()=>true)).phase,'sign_in_required');
}));
test('reviewed cloud conflict and lost upload response retain the same frozen revision across journal restart',()=>fixture(async(_root,open)=>{
 const s=service(),{b,m}=cloud(),j=await open(),a=compose(j,s),localSource={schema:'erafield-local-content-source/1',profileId:id(),localId:'fixture-campaign',captureReviewSha256:h,outboundReviewSha256:h};
 await a.d.stage('cloud',m,b,localSource);
 const yes=(d,bytes)=>d.localSource.localId==='fixture-campaign'&&hash(bytes)===m.saveSha256;
 let x=(await a.d.listPrepared()).operations[0];
 assert.equal((await a.d.dispatchReviewed(m.requestId,'reserve',x.fingerprint,yes,()=>true)).phase,'reserved');
 x=(await a.d.listPrepared()).operations[0];s.lose();
 assert.equal((await a.d.dispatchReviewed(m.requestId,'upload',x.fingerprint,yes,()=>true)).phase,'outcome_unknown');
 a.d.dispose();a.client.dispose();await j.close();
 const reopened=await open(),c=compose(reopened,s);
 x=(await c.d.listPrepared()).operations[0];assert.equal(x.nextAction,'reconcile');assert.equal(x.requestId,m.requestId);
 const r=await c.d.dispatchReviewed(m.requestId,'reconcile',x.fingerprint,yes,()=>true);
 assert.equal(r.phase,'committed');assert.equal(r.receipt.outcome,'conflict');assert.equal(s.stats().uploads,1);
 x=(await c.d.listPrepared()).operations[0];assert.equal(x.nextAction,null);assert.equal(x.terminal,true);assert.equal(x.receipt.outcome,'conflict');
 assert.deepEqual((await reopened.read(m.requestId)).bytes,b);
}));
test('frame fence prevents network mutation after verification starts and host review is repeated after durable begin',()=>fixture(async(_root,open)=>{
 const m=workshop(),j=await open(),localSource={schema:'erafield-local-content-source/1',profileId:m.profileId,localId:m.localScenarioId,captureReviewSha256:h,outboundReviewSha256:h};
 const selected=state();let current=true,writes=0,checks=0,allow=true;
 const client=createContentWriterClient({origin,getSession:async()=>({data:{session:{access_token:token}}}),getAccountState:()=>selected,
  verifyRequest:async()=>{checks++;current=false;return Response.json({schemaVersion:1,...selected.account},{headers:{'Cache-Control':'no-store'}});},writeRequest:async()=>{writes++;throw Error('must not dispatch');}});
 const d=createDurableContentClient({journal:j,client,getAccountState:()=>selected});
 await d.stage('workshop',m,zip,localSource);
 let x=(await d.listPrepared()).operations[0],reviews=0;
 const policy=()=>{reviews++;return allow;};
 assert.equal((await d.dispatchReviewed(m.requestId,'reserve',x.fingerprint,policy,()=>current)).phase,'session_changed');
 assert.equal(checks,1);assert.equal(writes,0);assert.equal(reviews,2);
 x=(await d.listPrepared()).operations[0];assert.equal(x.nextAction,'reconcile');current=true;reviews=0;
 const secondDenial=()=>++reviews===1;
 assert.equal((await d.dispatchReviewed(m.requestId,'reconcile',x.fingerprint,secondDenial,()=>current)).phase,'rejected');
 assert.equal(reviews,2);assert.equal(checks,1);assert.equal(writes,0);
}));

test('Workshop-only journal preserves but never exposes or dispatches cloud intents',()=>fixture(async(_root,open)=>{
 const s=service(),j=await open(),legacy=compose(j,s),{b,m}=cloud(),w=workshop();
 assert.equal((await legacy.d.stage('cloud',m,b)).phase,'staged');legacy.d.dispose();legacy.client.dispose();
 const client=s.client(),d=createDurableContentClient({journal:j,client,getAccountState:s.state,workshopOnly:true});
 try{
  assert.deepEqual((await d.list()).operations,[]);assert.deepEqual((await d.listPrepared()).operations,[]);assert.equal((await d.stage('cloud',cloud().m,b)).phase,'invalid_input');
  for(const op of ['reserve','upload','reconcile'])assert.equal((await d[op](m.requestId)).phase,'sign_in_required');
  assert.equal(s.stats().calls,0);assert.deepEqual((await j.read(m.requestId)).bytes,b);
  assert.equal((await d.stage('workshop',w,zip)).phase,'staged');assert.equal((await d.reserve(w.requestId)).phase,'reserved');assert.equal((await d.upload(w.requestId)).phase,'committed');
  assert.equal((await d.list()).operations.length,1);assert.equal((await j.read(m.requestId)).state.sequence,0);
 }finally{d.dispose();client.dispose();}
}));
