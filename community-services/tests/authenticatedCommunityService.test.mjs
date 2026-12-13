import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createInspectionDatabase} from '../admin/inspectionDatabase.mjs';
import {createCommunityReadService} from '../api/communityReadService.mjs';
import {createPostgresCommunityReadRepository} from '../api/postgresCommunityReadRepository.mjs';
import {createPostgresCommunityWriteRepository} from '../api/postgresCommunityWriteRepository.mjs';
import {createAuthenticatedCommunityService} from '../api/authenticatedCommunityService.mjs';
import {createSyntheticSessions} from '../api/syntheticSessions.mjs';
import {startLocalAuthenticatedCommunityServer} from '../api/localCommunityReadServer.mjs';
import {request as httpRequest} from 'node:http';
let db,handle,sessions,reader,reader2,alice,admin,mod,scenario,second,flag,hiddenFlag,now=Date.now();
const q=(sql,p=[])=>db.query(sql,p),one=async(sql,p=[])=>(await q(sql,p)).rows[0];
async function account(name){return (await one('SELECT account_id FROM erafield_private.accounts WHERE username=$1',[name])).account_id;}
async function issue(a,claims={}){const r=await one('SELECT governance_revision::text AS rev FROM erafield_private.accounts WHERE account_id=$1',[a]);return sessions.issue({accountId:a,governanceRevision:r.rev,...claims});}
async function request(path,method='GET',token=null,data=undefined,extra={}){
 const headers={...(token?{Authorization:'Bearer '+token}:{}),...(data!==undefined?{'Content-Type':'application/json'}:{}),...extra};
 return handle(new Request('http://127.0.0.1:4190'+path,{method,headers,...(data!==undefined?{body:typeof data==='string'?data:JSON.stringify(data)}:{})}));
}
async function ok(path,method,token,data){const r=await request(path,method,token,data);const b=await r.json();assert.equal(r.status,200,JSON.stringify(b));return b;}
async function fail(path,method,token,data,status,code,extra={}){const r=await request(path,method,token,data,extra);const b=await r.json();assert.equal(r.status,status,JSON.stringify(b));assert.equal(b.error.code,code);}
before(async()=>{
 ({db}=await createInspectionDatabase());
 sessions=createSyntheticSessions({clock:()=>now,ttlMs:1000,maxSessions:128});
 handle=createAuthenticatedCommunityService({readService:createCommunityReadService(createPostgresCommunityReadRepository(db)),repository:createPostgresCommunityWriteRepository(db),sessions});
 reader=await account('Demo_Player');reader2=await account('Demo_Reader');alice=await account('Atlas_Creator');admin=await account('Demo_Admin');mod=await account('Demo_Moderator');
 scenario=await one("SELECT scenario_id,version_id FROM erafield_private.workshop_publications WHERE title LIKE '1912%'");
 second=await one("SELECT scenario_id,version_id FROM erafield_private.workshop_publications WHERE title LIKE '2026%'");
 flag=(await one("SELECT flag_id FROM erafield_private.flag_catalogue WHERE title='Demonstration republican flag'")).flag_id;
 hiddenFlag=(await one("SELECT flag_id FROM erafield_private.community_flags WHERE title='Flag under appeal'")).flag_id;
});
after(async()=>{sessions?.clear();if(db)await db.close();});
test('public GET remains anonymous; write endpoints require valid opaque session',async()=>{
 assert.equal((await request('/v1/workshop')).status,200);
 for(const t of [null,'a'.repeat(64),'fabricated.jwt.token'])await fail('/v1/workshop/rating','PUT',t,{scenarioId:scenario.scenario_id,stars:3},401,'SESSION_INVALID');
 const token=await issue(reader);
 await fail('/v1/workshop/rating','POST',token,{scenarioId:scenario.scenario_id,stars:3},405,'METHOD_NOT_ALLOWED');
 await fail('/v1/workshop/rating','PUT',token,{scenarioId:scenario.scenario_id,stars:3},400,'COOKIE_AUTH_NOT_SUPPORTED',{Cookie:'anything'});
});
test('rating derives actor, edits own rating and does not change other account',async()=>{
 const token=await issue(reader),data={scenarioId:scenario.scenario_id,stars:2};
 await fail('/v1/workshop/rating','PUT',token,{...data,actorId:reader2},400,'INVALID_BODY');
 assert.equal((await ok('/v1/workshop/rating','PUT',token,data)).stars,2);
 assert.equal((await ok('/v1/workshop/rating','PUT',token,data)).stars,2);
 const rows=(await q('SELECT account_id,stars FROM erafield_private.workshop_ratings WHERE scenario_id=$1',[scenario.scenario_id])).rows;
 assert.equal(rows.find(r=>r.account_id===reader).stars,2);assert.equal(rows.find(r=>r.account_id===reader2).stars,4);
 await fail('/v1/workshop/rating','PUT',await issue(alice),data,403,'SELF_RATING_DENIED');
 await fail('/v1/workshop/rating','PUT',token,{scenarioId:randomUUID(),stars:4},404,'NOT_PUBLIC');
});
test('bookmark list scoped to own account, add/remove idempotent and owner isolation',async()=>{
 const a=await issue(reader),b=await issue(reader2);
 assert.equal((await ok('/v1/me/bookmarks','GET',a)).items.length,1);assert.deepEqual((await ok('/v1/me/bookmarks','GET',b)).items,[]);
 const data={scenarioId:second.scenario_id,enabled:true};
 await ok('/v1/workshop/bookmark','PUT',b,data);await ok('/v1/workshop/bookmark','PUT',b,data);
 assert.deepEqual((await ok('/v1/me/bookmarks?limit=1','GET',b)).items.map(x=>x.scenarioId),[second.scenario_id]);
 await fail('/v1/me/bookmarks?accountId='+reader,'GET',b,undefined,400,'INVALID_QUERY');
 await ok('/v1/workshop/bookmark','PUT',b,{...data,enabled:false});
 assert.deepEqual((await ok('/v1/me/bookmarks','GET',b)).items,[]);
 assert.equal((await ok('/v1/me/bookmarks','GET',a)).items.length,1);
});
test('reports bind exact version or flag; exact replay and changed request conflict',async()=>{
 const t=await issue(reader2),v={requestId:randomUUID(),scenarioId:scenario.scenario_id,versionId:scenario.version_id,category:'metadata',explanation:'Synthetic API report'};
 const a=await ok('/v1/reports','POST',t,v),b=await ok('/v1/reports','POST',t,v);assert.equal(a.reportId,b.reportId);
 await fail('/v1/reports','POST',t,{...v,explanation:'Changed'},409,'IDEMPOTENCY_CONFLICT');
 await fail('/v1/reports','POST',t,{...v,requestId:randomUUID(),versionId:randomUUID()},404,'REPORT_TARGET_NOT_PUBLIC');
 const f=await ok('/v1/reports','POST',t,{requestId:randomUUID(),flagId:flag,category:'rights',explanation:'Fixture flag report'});
 const row=await one('SELECT reporter_id,flag_id FROM erafield_private.content_reports WHERE report_id=$1',[f.reportId]);assert.equal(row.reporter_id,reader2);assert.equal(row.flag_id,flag);
 await fail('/v1/reports','POST',t,{requestId:randomUUID(),flagId:hiddenFlag,category:'rights',explanation:'Fixture'},404,'NOT_PUBLIC');
 await fail('/v1/reports','POST',t,{...v,flagId:flag},400,'INVALID_BODY');
});
test('verified profile and MFA policy enforced from synthetic server claims',async()=>{
 const v={scenarioId:scenario.scenario_id,stars:4};
 await fail('/v1/workshop/rating','PUT',await issue(reader,{emailVerified:false}),v,403,'EMAIL_VERIFICATION_REQUIRED');
 await fail('/v1/workshop/rating','PUT',await issue(reader,{profileComplete:false}),v,403,'PROFILE_REQUIRED');
 await fail('/v1/workshop/rating','PUT',await issue(mod),v,403,'STAFF_MFA_REQUIRED');
 await ok('/v1/workshop/rating','PUT',await issue(mod,{mfaSatisfied:true}),v);
});
test('revocation, expiration and governance change invalidate stale sessions',async()=>{
 const t=await issue(reader2);sessions.revoke(t);
 await fail('/v1/me/bookmarks','GET',t,undefined,401,'SESSION_INVALID');
 const u=await issue(reader2);now+=1001;
 await fail('/v1/me/bookmarks','GET',u,undefined,401,'SESSION_INVALID');
 const v=await issue(reader2);
 await q("UPDATE erafield_private.accounts SET publishing_restricted_until=clock_timestamp()+interval '1 hour' WHERE account_id=$1",[reader2]);
 await fail('/v1/me/bookmarks','GET',v,undefined,401,'SESSION_INVALID');
 const w=await issue(reader2);await ok('/v1/me/bookmarks','GET',w);
 await q("UPDATE erafield_private.accounts SET status='banned' WHERE account_id=$1",[reader2]);
 await fail('/v1/me/bookmarks','GET',w,undefined,401,'SESSION_INVALID');
 await fail('/v1/me/bookmarks','GET',await issue(reader2),undefined,403,'ACCOUNT_INACTIVE');
 await q("UPDATE erafield_private.accounts SET status='active',publishing_restricted_until=NULL WHERE account_id=$1",[reader2]); // disposable fixture only
 await fail('/v1/me/bookmarks','GET',w,undefined,401,'SESSION_INVALID');
});
test('strict bounded JSON and exact body schema; malformed requests cannot mutate',async()=>{
 const t=await issue(reader),id=scenario.scenario_id;
 for(const v of ['{"scenarioId":"'+id+'","stars":2,"stars":5}','{"scenarioId":"'+id+'","stars":2,"\\u0073tars":5}','{"scenarioId":"'+id+'","stars":NaN}','{"scenarioId":"'+id+'","stars":3,"__proto__":{}}','[]','null',JSON.stringify({scenarioId:id,stars:6})])
  await fail('/v1/workshop/rating','PUT',t,v,400,'INVALID_BODY');
 await fail('/v1/workshop/rating','PUT',t,'x'.repeat(16385),413,'BODY_LIMIT');
 await fail('/v1/workshop/rating','PUT',t,{scenarioId:id,stars:3},415,'UNSUPPORTED_MEDIA_TYPE',{'Content-Type':'text/plain'});
 await fail('/v1/workshop/rating?actorId='+alice,'PUT',t,{scenarioId:id,stars:3},400,'INVALID_QUERY');
});
test('unlisting hides bookmarks but removal still works; hidden content cannot be rated',async()=>{
 const t=await issue(reader2),v={scenarioId:second.scenario_id,enabled:true};
 await ok('/v1/workshop/bookmark','PUT',t,v);
 const r=await ok('/v1/reports','POST',t,{requestId:randomUUID(),scenarioId:second.scenario_id,versionId:second.version_id,category:'metadata',explanation:'Synthetic hiding'});
 await q("SELECT erafield_private.decide_content_report($1,$2,$3,'unlist','Synthetic decision')",[mod,randomUUID(),r.reportId]);
 assert.deepEqual((await ok('/v1/me/bookmarks','GET',t)).items,[]);
 await fail('/v1/workshop/rating','PUT',t,{scenarioId:second.scenario_id,stars:3},404,'NOT_PUBLIC');
 await ok('/v1/workshop/bookmark','PUT',t,{...v,enabled:false});
 assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.workshop_bookmarks WHERE account_id=$1 AND scenario_id=$2',[reader2,second.scenario_id])).n,0);
});
test('session capacity and server-only revoke-all',()=>{
 const s=createSyntheticSessions({clock:()=>now,maxSessions:1,ttlMs:10}),v={accountId:reader,governanceRevision:'0'};
 const t=s.issue(v);assert.throws(()=>s.issue(v),/QA_SESSION_LIMIT/);assert.equal(s.revokeAccount(reader),1);assert.equal(s.resolve(t),null);
 assert.throws(()=>s.issue({...v,governanceRevision:'01'}),/INVALID_QA_SESSION/);
});
test('generic DB error response does not leak internal exception details',async()=>{
 const h=createAuthenticatedCommunityService({readService:async()=>new Response(),repository:{withAccount:async()=>{throw Error('SECRET');}},sessions});
 const t=await issue(reader),r=await h(new Request('http://localhost/v1/me/bookmarks',{headers:{Authorization:'Bearer '+t}}));
 assert.equal(r.status,503);assert.deepEqual(await r.json(),{error:{code:'COMMUNITY_UNAVAILABLE'}});
});

test('own report replay remains stable after target unlisting; altered replay conflicts',async()=>{
 const token=await issue(reader2),v={requestId:randomUUID(),flagId:flag,category:'metadata',explanation:'Replay after hiding'};
 const r=await ok('/v1/reports','POST',token,v);
 await q("SELECT erafield_private.decide_content_report($1,$2,$3,'unlist','Synthetic decision')",[mod,randomUUID(),r.reportId]);
 assert.equal((await ok('/v1/reports','POST',token,v)).reportId,r.reportId);
 await fail('/v1/reports','POST',token,{...v,explanation:'Changed'},409,'IDEMPOTENCY_CONFLICT');
 await fail('/v1/reports','POST',await issue(reader),v,404,'NOT_PUBLIC');
});
test('revocation while awaiting account transaction denies operation',async()=>{
 const t=await issue(reader);
 const actual=createPostgresCommunityWriteRepository(db);
 const repo={withAccount:async(id,fn)=>{sessions.revoke(t);return actual.withAccount(id,fn);}};
 const h=createAuthenticatedCommunityService({readService:async()=>new Response(),repository:repo,sessions});
 const r=await h(new Request('http://localhost/v1/me/bookmarks',{headers:{Authorization:'Bearer '+t}}));
 assert.equal(r.status,401);
});

test('real loopback authenticated HTTP writes and owner-only read; socket closes',async()=>{
 const server=await startLocalAuthenticatedCommunityServer(handle),t=await issue(reader2);
 try{
  const path=server.baseUrl+'/v1/workshop/rating',headers={'Content-Type':'application/json',Authorization:'Bearer '+t},body=JSON.stringify({scenarioId:scenario.scenario_id,stars:3});
  const denied=await fetch(path,{method:'PUT',headers:{'Content-Type':'application/json'},body});assert.equal(denied.status,401);assert.equal(denied.headers.get('www-authenticate'),'Bearer');
  const r=await fetch(path,{method:'PUT',headers,body});assert.equal(r.status,200);assert.equal((await r.json()).stars,3);
  const mark=await fetch(server.baseUrl+'/v1/workshop/bookmark',{method:'PUT',headers,body:JSON.stringify({scenarioId:scenario.scenario_id,enabled:true})});assert.equal(mark.status,200);
  const list=await fetch(server.baseUrl+'/v1/me/bookmarks',{headers:{Authorization:'Bearer '+t}});assert.equal(list.status,200);assert.equal((await list.json()).items[0].scenarioId,scenario.scenario_id);
  const report=await fetch(server.baseUrl+'/v1/reports',{method:'POST',headers,body:JSON.stringify({requestId:randomUUID(),scenarioId:scenario.scenario_id,versionId:scenario.version_id,category:'metadata',explanation:'Loopback report'})});assert.equal(report.status,200);
  assert.equal((await fetch(path,{method:'PUT',headers:{...headers,Origin:'https://example.invalid'},body})).status,403);
  assert.equal((await fetch(path,{method:'PUT',headers:{...headers,Cookie:'ambient=1'},body})).status,400);
  assert.equal((await fetch(path,{method:'PUT',headers,body:'x'.repeat(16385)})).status,413);
  sessions.revoke(t);assert.equal((await fetch(server.baseUrl+'/v1/me/bookmarks',{headers:{Authorization:'Bearer '+t}})).status,401);
 }finally{await server.close();}
 await assert.rejects(fetch(server.baseUrl+'/v1/workshop'));
});
test('raw HTTP rejects duplicate authorization, cross-site, wrong Host and chunked body',async()=>{
 const server=await startLocalAuthenticatedCommunityServer(handle),t=await issue(reader);
 const raw=(headers,body=null)=>new Promise((resolve,reject)=>{
  const u=new URL(server.baseUrl),req=httpRequest({hostname:u.hostname,port:u.port,path:'/v1/workshop/rating',method:'PUT',headers,agent:false},res=>{res.resume();res.on('end',()=>resolve(res.statusCode));});
  req.on('error',reject);req.end(body);
 });
 try{
  assert.equal(await raw({'Host':'example.invalid'}),403);
  assert.equal(await raw({'Sec-Fetch-Site':'cross-site'}),403);
  assert.equal(await raw({'Authorization':['Bearer '+t,'Bearer '+t]}),400);
  assert.equal(await raw({'Transfer-Encoding':'chunked'},'{}'),400);
 }finally{await server.close();}
});

test('SQL report quota is enforced through authenticated API; exact replay costs no new report',async()=>{
 const actor=(await one("INSERT INTO erafield_private.accounts(username) VALUES('QA_Report_Rate') RETURNING account_id")).account_id,t=await issue(actor);
 const data={scenarioId:scenario.scenario_id,versionId:scenario.version_id,category:'metadata',explanation:'Rate-limit fixture'};
 let first,receipt;
 for(let i=0;i<10;i++){
  const v={...data,requestId:randomUUID()},r=await ok('/v1/reports','POST',t,v);
  if(i===0){first=v;receipt=r.reportId;}
 }
 await fail('/v1/reports','POST',t,{...data,requestId:randomUUID()},429,'REPORT_RATE_LIMIT');
 assert.equal((await ok('/v1/reports','POST',t,first)).reportId,receipt);
 assert.equal((await one('SELECT count(*)::int AS n FROM erafield_private.content_reports WHERE reporter_id=$1',[actor])).n,10);
});
