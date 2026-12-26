import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createWorkshopLifecycleClient} from '../client/workshopLifecycleClient.mjs';
const actor=randomUUID(),scenarioId=randomUUID(),versionId=randomUUID(),revisionId=randomUUID(),token='signed.fixture.token';
const account={accountId:actor,emailVerified:true,profileComplete:true,mfaSatisfied:false},target={scenarioId,versionId};
const state={...target,ownRating:4,bookmarked:false,canRate:true,metrics:{ratingCount:1,averageRating:4,verifiedDownloadAccounts:0}};
const json=(v,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'no-store'}});
function fixture(handler,lookup=async()=>({data:{session:{access_token:token}}}),savedScenarios=false){
 let selected={phase:'verified',account},calls=[];
 const client=createWorkshopLifecycleClient({savedScenarios,getSession:lookup,getAccountState:()=>selected,request:async r=>{
  calls.push(r);if(r.url.endsWith('/v1/me/session'))return json({schemaVersion:1,...account});return handler(r);
 }});
 return {client,calls,signout(){selected={phase:'signed_out'};client.invalidate();}};
}
test('exact canonical identity verification, bounded version-specific request and response, no private data returned',async()=>{
 const x=fixture(async r=>{
  assert.equal(r.url,'https://api.erafield.net/v1/workshop/actions');assert.equal(r.method,'POST');
  assert.equal(r.headers.get('authorization'),'Bearer '+token);const b=await r.text();
  assert.equal(r.headers.get('content-length'),String(Buffer.byteLength(b)));assert.deepEqual(JSON.parse(b),{operation:'rate',...target,stars:4});
  return json({schemaVersion:1,operation:'rate',result:state});
 });
 const out=await x.client.action({operation:'rate',...target,stars:4});assert.deepEqual(out,{phase:'accepted',value:state});assert.ok(Object.isFrozen(out.value.metrics));assert.equal(x.calls.length,2);
 assert.equal((await x.client.action({operation:'rate',...target,stars:4,accountId:actor})).phase,'invalid_input');assert.equal(x.calls.length,2);
});
test('guest reviews require no SDK session and reject cross-version projection and invalid page cursor',async()=>{
 const review={revisionId,reviewedVersionId:versionId,reviewedVersionOrdinal:1,authorUsername:'Tester',body:'Good',createdAt:'2026-12-13T10:00:00Z'};
 let out={schemaVersion:1,...target,items:[review],next:revisionId};
 const x=fixture(r=>{assert.equal(r.headers.get('authorization'),null);assert.equal(r.method,'GET');assert.equal(new URL(r.url).searchParams.get('versionId'),versionId);return json(out);},()=>assert.fail('guest session lookup'));
 const input={...target,afterId:null,limit:1};assert.equal((await x.client.reviews(input)).phase,'accepted');assert.equal(x.calls.length,1);
 out={...out,next:randomUUID()};assert.equal((await x.client.reviews(input)).phase,'unavailable');
 out={...out,next:null,versionId:randomUUID()};assert.equal((await x.client.reviews(input)).phase,'unavailable');
});
test('signout during mutation yields unknown outcome; deliberate exact retry only; malformed responses and denied operations fail closed',async()=>{
 let start,finish;const started=new Promise(r=>start=r),pending=new Promise(r=>finish=r);
 const x=fixture(r=>{start(r);return pending;});const p=x.client.action({operation:'rate',...target,stars:4});const req=await started;x.signout();assert.equal(req.signal.aborted,true);finish(json({schemaVersion:1,operation:'rate',result:state}));assert.deepEqual(await p,{phase:'outcome_unknown'});assert.equal(x.calls.length,2);
 const y=fixture(()=>json({error:{code:'STALE_PUBLICATION_POINTER'}},409));assert.deepEqual(await y.client.action({operation:'withdraw',...target,requestId:randomUUID(),visibilityRevision:'1'}),{phase:'rejected',code:'STALE_PUBLICATION_POINTER'});
 const z=fixture(()=>json({schemaVersion:1,operation:'rate',result:{...state,private:'forbidden'}}));assert.deepEqual(await z.client.action({operation:'rate',...target,stars:4}),{phase:'outcome_unknown'});
});

test('saved collection uses verified identity, preserves explicit unavailable rows and exact cursor',async()=>{
 const ids=[scenarioId,randomUUID()].sort(),item={scenarioId:ids[0],availability:'available',versionId,ordinal:2,title:'Saved scenario',creatorUsername:'Tester',packageBytes:1000};
 const removed={scenarioId:ids[1],availability:'unavailable',versionId:null,ordinal:null,title:null,creatorUsername:null,packageBytes:null};
 let response={items:[item],next:ids[0]},expected={operation:'savedScenarios',afterId:null,limit:1};
 const x=fixture(async r=>{assert.equal(r.method,'POST');assert.equal(r.headers.get('authorization'),'Bearer '+token);assert.deepEqual(await r.json(),expected);return json({schemaVersion:1,operation:'savedScenarios',result:response});},undefined,true);
 assert.deepEqual(await x.client.action(expected),{phase:'accepted',value:response});
 expected={...expected,afterId:ids[0]};response={items:[removed],next:null};
 const page=await x.client.action(expected);assert.deepEqual(page,{phase:'accepted',value:response});assert.ok(Object.isFrozen(page.value.items[0]));
 assert.equal(x.calls.length,4);
});
test('saved collection rejects invalid cursor, duplicates, out of order, cross-page and hidden metadata',async()=>{
 const ids=[scenarioId,randomUUID()].sort(),a={scenarioId:ids[0],availability:'available',versionId,ordinal:1,title:'Public',creatorUsername:'Tester',packageBytes:1000},b={scenarioId:ids[1],availability:'unavailable',versionId:null,ordinal:null,title:null,creatorUsername:null,packageBytes:null};
 const input={operation:'savedScenarios',afterId:null,limit:2};
 let response;
 const x=fixture(()=>json({schemaVersion:1,operation:'savedScenarios',result:response}),undefined,true);
 for(const v of [{items:[a,a],next:null},{items:[b,a],next:null},{items:[a],next:a.scenarioId},{items:[a,b],next:a.scenarioId},{items:[{...b,title:'Hidden'}],next:null},{items:[{...b,versionId}],next:null},{items:[{...a,versionId:null}],next:null},{items:[{...a,packageBytes:0}],next:null},{items:[{...a,accountId:actor}],next:null},{items:[{...a,title:'Public\u202e'}],next:null},{items:[{...a,availability:'withdrawn'}],next:null}]){
  response=v;assert.deepEqual(await x.client.action(input),{phase:'unavailable'});
 }
 response={items:[a],next:null};
 assert.deepEqual(await x.client.action({...input,afterId:a.scenarioId}),{phase:'unavailable'});
 const before=x.calls.length;for(const v of [{...input,limit:26},{...input,afterId:'00000000-0000-0000-0000-000000000000'},{...input,accountId:actor}])assert.equal((await x.client.action(v)).phase,'invalid_input');
 assert.equal(x.calls.length,before);
});
test('saved collection lost session/read failure never returns empty success or unknown write',async()=>{
 const input={operation:'savedScenarios',afterId:null,limit:25};
 let start,finish;const pending=new Promise(r=>finish=r),started=new Promise(r=>start=r);
 const x=fixture(r=>{start(r);return pending;},undefined,true);const p=x.client.action(input),r=await started;x.signout();assert.equal(r.signal.aborted,true);finish(json({schemaVersion:1,operation:'savedScenarios',result:{items:[],next:null}}));assert.deepEqual(await p,{phase:'session_changed'});
 const denied=fixture(()=>json({error:{code:'SAVED_COLLECTION_NOT_ADMITTED'}},404),undefined,true);assert.deepEqual(await denied.client.action(input),{phase:'rejected',code:'SAVED_COLLECTION_NOT_ADMITTED'});
 const down=fixture(()=>json({error:{code:'COMMUNITY_UNAVAILABLE'}},503),undefined,true);assert.deepEqual(await down.client.action(input),{phase:'unavailable'});
});

test('existing admitted Workshop client cannot send saved collection without separate opt-in',async()=>{const x=fixture(()=>assert.fail('network forbidden'),()=>assert.fail('session lookup forbidden'));assert.deepEqual(await x.client.action({operation:'savedScenarios',afterId:null,limit:25}),{phase:'rejected',code:'SAVED_COLLECTION_NOT_ADMITTED'});assert.equal(x.calls.length,0);});
