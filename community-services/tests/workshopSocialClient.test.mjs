import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createWorkshopSocialClient} from '../client/workshopSocialClient.mjs';
import {createAccountSessionReadService} from '../api/accountSessionReadService.mjs';
import {createAlphaSocialService} from '../api/alphaSocialService.mjs';
const origin='https://alpha.invalid',token='signed.fixture.token',id=randomUUID(),scenarioId=randomUUID(),versionId=randomUUID(),reportId=randomUUID();
const row={scenarioId,versionId,creatorId:randomUUID(),creatorUsername:'Fixture',ordinal:1,title:'QA scenario',packageBytes:1000,firstPublishedAt:'2026-12-11T00:00:00Z',updatedAt:'2026-12-11T00:00:00Z',ratingCount:1,averageRating:4,weightedRating:3.5,verifiedDownloadAccounts:0,trendingDownloadAccounts:0,categories:['historical'],tags:['fixture']};
const snapshot=Object.freeze({accountId:id,emailVerified:true,profileComplete:true,mfaSatisfied:false});
const report={requestId:randomUUID(),scenarioId,versionId,category:'rights',explanation:'Fixture explanation'};
const json=(v,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'no-store'}});
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
function fixture({override,sessionOverride,accountOverride}={}){
 let state=Object.freeze({phase:'verified',account:snapshot}),live=true,account=snapshot;
 const calls=[],writes=[];
 const authority={async resolve(t){return live&&t===token?account:null;},async isCurrent(){return live;},async currentWriteContext(t,s){return live&&s===account?Object.freeze({accountId:s.accountId}):null;}};
 const readService=createAccountSessionReadService({readService:async()=>json({},404),sessionAuthority:authority});
 const handle=createAlphaSocialService({readService,sessionAuthority:authority,repository:{
  async rate(c,s,v){writes.push([c.accountId,s,v]);return v;},
  async bookmark(c,s,v){writes.push([c.accountId,s,v]);return v;},
  async bookmarks(c){assert.equal(c.accountId,id);return [row];},
  async report(c,v){writes.push([c.accountId,v]);return reportId;}
 }});
 const client=createWorkshopSocialClient({origin,getAccountState:accountOverride??(()=>state),getSession:sessionOverride??(async()=>({data:{session:{access_token:token}}})),request:async r=>{
  calls.push(r);return override?override(r,handle):handle(r);
 }});
 return {client,calls,writes,signout(){state={phase:'signed_out',account:null};client.invalidate();},replace(){account={...snapshot,accountId:randomUUID()};},revoke(){live=false;}};
}
test('real account and social service contracts, same token, exact paths, no actor or token result',async()=>{
 const x=fixture();assert.deepEqual(await x.client.rate(scenarioId,4),{phase:'accepted',value:4});
 assert.deepEqual(await x.client.bookmark(scenarioId,false),{phase:'accepted',value:false});
 const list=await x.client.bookmarks(5);assert.deepEqual(list,{phase:'accepted',value:[row]});assert.ok(Object.isFrozen(list.value[0].tags));
 assert.deepEqual(await x.client.report(report),{phase:'accepted',value:reportId});
 assert.equal(x.calls.length,8);
 for(const r of x.calls){assert.equal(r.headers.get('authorization'),'Bearer '+token);assert.equal(r.credentials,'omit');assert.equal(r.redirect,'error');assert.equal(r.cache,'no-store');}
 assert.deepEqual(x.writes,[[id,scenarioId,4],[id,scenarioId,false],[id,{...report,flagId:null}]]);
 assert.ok(!JSON.stringify(list).includes(token));
});
test('input invalid and unverified account never issue requests',async()=>{
 const x=fixture();for(const p of [x.client.rate(scenarioId,6),x.client.bookmark(scenarioId,'false'),x.client.bookmarks(51),x.client.report({...report,accountId:id}),x.client.report({...report,explanation:' '})])assert.equal((await p).phase,'invalid_input');
 assert.deepEqual(x.calls,[]);x.signout();assert.equal((await x.client.rate(scenarioId,4)).phase,'sign_in_required');
 const y=fixture({accountOverride:()=>({phase:'verified',account:{...snapshot,emailVerified:false}})});assert.equal((await y.client.rate(scenarioId,4)).phase,'account_incomplete');assert.deepEqual(y.calls,[]);
});
test('canonical account replacement and revoked token rejected before social call',async()=>{
 const x=fixture();x.replace();assert.equal((await x.client.rate(scenarioId,4)).phase,'session_changed');assert.equal(x.calls.length,1);assert.deepEqual(x.writes,[]);
 const y=fixture();y.revoke();assert.equal((await y.client.rate(scenarioId,4)).phase,'session_invalid');assert.equal(y.calls.length,1);
});
test('signout during SDK lookup fences request and prevents concurrent actions',async()=>{
 const d=deferred(),x=fixture({sessionOverride:()=>d.promise});
 const p=x.client.rate(scenarioId,4);assert.equal((await x.client.bookmark(scenarioId,true)).phase,'busy');x.signout();d.resolve({data:{session:{access_token:token}}});
 assert.equal((await p).phase,'session_changed');assert.deepEqual(x.calls,[]);
});
test('signout after dispatch discards late mutation response and reports uncertain outcome',async()=>{
 const started=deferred(),pending=deferred(),x=fixture({override:(r,h)=>{if(r.url.endsWith('/v1/me/session'))return h(r);started.resolve(r);return pending.promise;}});
 const p=x.client.rate(scenarioId,4),r=await started.promise;x.signout();assert.equal(r.signal.aborted,true);pending.resolve(json({schemaVersion:1,stars:4}));
 assert.deepEqual(await p,{phase:'outcome_unknown'});assert.equal(x.calls.length,2);
});
test('unknown outcome never retried; exact report request ID preserved on deliberate replay',async()=>{
 let n=0;const received=[],x=fixture({override:async(r,h)=>{if(r.url.endsWith('/v1/me/session'))return h(r);received.push(await r.clone().json());return ++n===1?json({error:{code:'COMMUNITY_UNAVAILABLE'}},503):h(r);}});
 assert.equal((await x.client.report(report)).phase,'outcome_unknown');assert.equal(received.length,1);
 assert.equal((await x.client.report(report)).phase,'accepted');assert.deepEqual(received,[report,report]);
});
test('known domain errors and malformed success/extra fields fail closed',async()=>{
 for(const [response,phase] of [[json({error:{code:'REPORT_RATE_LIMIT'}},429),'rejected'],[json({error:{code:'SESSION_INVALID'}},401),'session_invalid'],[json({schemaVersion:1,reportId,secret:'fixture'}),'outcome_unknown'],[json({schemaVersion:1,reportId:'wrong'}),'outcome_unknown'],[json({error:{code:'unexpected'}},400),'outcome_unknown']]){
  const x=fixture({override:(r,h)=>r.url.endsWith('/v1/me/session')?h(r):response});assert.equal((await x.client.report(report)).phase,phase);assert.equal(x.calls.length,2);
 }
 const x=fixture({override:(r,h)=>r.url.endsWith('/v1/me/session')?h(r):json({schemaVersion:1,items:[{...row,privateReason:'fixture'}]})});assert.equal((await x.client.bookmarks()).phase,'unavailable');
});
test('wrong origin configuration and provider error denied',async()=>{
 for(const v of ['http://alpha.invalid','https://alpha.invalid/','https://alpha.invalid/path'])assert.throws(()=>createWorkshopSocialClient({origin:v,getSession(){},request(){},getAccountState(){}}),/INVALID_SOCIAL_CLIENT_CONFIGURATION/);
 const x=fixture({sessionOverride:async()=>({error:Error('fixture details')})});assert.equal((await x.client.rate(scenarioId,4)).phase,'unavailable');assert.deepEqual(x.calls,[]);
});

test('account-state dependency failure is generic and cannot start transport',async()=>{
 const x=fixture({accountOverride:()=>{throw Error('fixture details');}});assert.deepEqual(await x.client.rate(scenarioId,4),{phase:'unavailable'});assert.deepEqual(x.calls,[]);
});
