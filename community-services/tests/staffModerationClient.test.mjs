import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createStaffModerationClient} from '../client/staffModerationClient.mjs';
const actor=randomUUID(),reportId=randomUUID(),scenarioId=randomUUID(),versionId=randomUUID(),revisionId=randomUUID(),token='signed.fixture.token';
const account={accountId:actor,emailVerified:true,profileComplete:true,mfaSatisfied:true};
const item={reportId,scenarioId,versionId,revisionId,reviewBody:'fixture review',category:'content',explanation:'fixture report',createdAt:'2026-12-13T00:00:00Z'};
const page={operation:'page',kind:'review',afterId:null,limit:1};
const decision={operation:'decide',kind:'review',requestId:randomUUID(),reportId,outcome:'dismiss',reason:'Reviewed'};
const reply={schemaVersion:1,operation:'decide',kind:'review',result:{decisionId:randomUUID(),requestId:decision.requestId,reportId,outcome:'dismiss'}};
const json=(v,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'no-store'}});
function fixture(handler,selectedAccount=account,verifiedAccount=account){
 let selected={phase:'verified',account:selectedAccount},calls=[];
 const client=createStaffModerationClient({getSession:async()=>({data:{session:{access_token:token}}}),getAccountState:()=>selected,request:async r=>{
 calls.push(r);assert.equal(r.headers.get('authorization'),'Bearer '+token);if(r.url.endsWith('/v1/me/session'))return json({schemaVersion:1,...verifiedAccount});return handler(r);
 }});
 return {client,calls,signout(){selected={phase:'signed_out'};client.invalidate();}};
}
test('exact canonical MFA verification and bounded private report projection',async()=>{
 const x=fixture(async r=>{assert.equal(r.url,'https://api.erafield.net/v1/staff/moderation');assert.equal(r.method,'POST');assert.deepEqual(await r.json(),page);return json({schemaVersion:1,operation:'page',kind:'review',result:{items:[item],nextId:null}});});
 assert.deepEqual(await x.client.run(page),{phase:'accepted',value:{items:[item],nextId:null}});
 assert.equal(x.calls.length,2);
 assert.deepEqual(await x.client.run({...page,actorId:actor}),{phase:'invalid_input'});
 assert.equal(x.calls.length,2);
});
test('MFA, account mismatch, invalid cursor and extra private fields fail closed',async()=>{
 const x=fixture(()=>assert.fail(),{...account,mfaSatisfied:false});assert.equal((await x.client.run(page)).phase,'mfa_required');assert.equal(x.calls.length,0);
 const y=fixture(()=>assert.fail(),account,{...account,accountId:randomUUID()});assert.equal((await y.client.run(page)).phase,'session_changed');assert.equal(y.calls.length,1);
 for(const result of [{items:[{...item,reporterId:actor}],nextId:null},{items:[item],nextId:randomUUID()}]){
 const z=fixture(()=>json({schemaVersion:1,operation:'page',kind:'review',result}));assert.equal((await z.client.run(page)).phase,'unavailable');
 }
});
test('exact decision response, typed denial and uncertainty; no automatic replay',async()=>{
 const x=fixture(async r=>{assert.deepEqual(await r.json(),decision);return json(reply);});
 assert.deepEqual(await x.client.run(decision),{phase:'accepted',value:reply.result});
 const y=fixture(()=>json({...reply,result:{...reply.result,reportId:randomUUID()}}));assert.equal((await y.client.run(decision)).phase,'outcome_unknown');assert.equal(y.calls.length,2);
 const z=fixture(()=>json({error:{code:'STAFF_DISCORD_REQUIRED'}},403));assert.deepEqual(await z.client.run(decision),{phase:'rejected',code:'STAFF_DISCORD_REQUIRED'});
 let start,finish;const begun=new Promise(r=>start=r),pending=new Promise(r=>finish=r);
 const k=fixture(r=>{start(r);return pending;});const p=k.client.run(decision);const request=await begun;k.signout();assert.equal(request.signal.aborted,true);finish(json(reply));assert.equal((await p).phase,'outcome_unknown');assert.equal(k.calls.length,2);
});
