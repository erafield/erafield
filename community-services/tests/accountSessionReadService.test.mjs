import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createAccountSessionReadService} from '../api/accountSessionReadService.mjs';
import {createSupabaseSessionAuthority} from '../api/supabaseSessionAuthority.mjs';
const accountId=randomUUID(),subject=randomUUID(),sessionId=randomUUID(),issuer='https://abcdefghijklmnopqrst.supabase.co/auth/v1',token='signed.fixture.token';
const request=(path='/v1/me/session',method='GET',headers={Authorization:'Bearer '+token})=>new Request('https://alpha.invalid'+path,{method,headers});
function fixture(){
 let calls=0,reads=0,row={issuer,subject,sessionId,accountId,governanceRevision:'0',sessionCurrent:true,emailVerified:true,profileComplete:true,mfaCurrent:false},fail=false;
 const auth={async getClaims(){calls++;const n=Math.floor(Date.now()/1000);return {data:{claims:{iss:issuer,aud:'authenticated',role:'authenticated',is_anonymous:false,sub:subject,session_id:sessionId,aal:'aal1',iat:n-5,exp:n+300}}};}};
 const authority=createSupabaseSessionAuthority({auth,issuer,allowedSubjects:[subject],async readCurrentBinding(){reads++;if(fail)throw Error('internal fixture');return row;}});
 const handle=createAccountSessionReadService({readService:async()=>new Response('guest'),sessionAuthority:authority});
 return {handle,authority,stats:()=>({calls,reads}),revoke:()=>{row={...row,sessionCurrent:false};},fail:()=>{fail=true;}};
}
test('only canonical identity and assurance returned; two authoritative checks; no-store',async()=>{
 const x=fixture(),r=await x.handle(request());
 assert.equal(r.status,200);assert.equal(r.headers.get('Cache-Control'),'no-store');
 assert.deepEqual(await r.json(),{schemaVersion:1,accountId,emailVerified:true,profileComplete:true,mfaSatisfied:false});
 assert.deepEqual(x.stats(),{calls:1,reads:2});
});
test('revoked session denied; guest routes unaffected',async()=>{
 const x=fixture();x.revoke();
 assert.equal((await x.handle(request())).status,401);
 assert.equal(await (await x.handle(request('/v1/workshop','GET',{}))).text(),'guest');
});
test('method query cookie malformed input denied before authority lookup',async()=>{
 const x=fixture();
 for(const [req,status] of [[request('/v1/me/session','POST'),405],[request('/v1/me/session?accountId='+accountId),400],[request('/v1/me/session','GET',{Cookie:'x'}),400],[request('/v1/me/session','GET',{}),401],[request('/v1/me/session','GET',{Authorization:'Bearer a b'}),401]]){
  assert.equal((await x.handle(req)).status,status);
 }
 assert.deepEqual(x.stats(),{calls:0,reads:0});
});
test('authority unavailable remains generic',async()=>{
 const x=fixture();x.fail();
 const r=await x.handle(request());assert.equal(r.status,503);assert.deepEqual(await r.json(),{error:{code:'COMMUNITY_UNAVAILABLE'}});
});
test('revocation between resolution and final check denies status',async()=>{
 const x=fixture(),handle=createAccountSessionReadService({readService:async()=>new Response('guest'),sessionAuthority:{async resolve(t){const s=await x.authority.resolve(t);x.revoke();return s;},isCurrent:x.authority.isCurrent}});
 assert.equal((await handle(request())).status,401);
});
test('incomplete adapter or malformed authority snapshot fails closed',async()=>{
 assert.throws(()=>createAccountSessionReadService({}),/INVALID_ACCOUNT_SESSION_ADAPTER/);
 const handle=createAccountSessionReadService({readService:async()=>new Response('guest'),sessionAuthority:{async resolve(){return {accountId:'invalid'};},async isCurrent(){return true;}}});
 assert.equal((await handle(request())).status,503);
});
