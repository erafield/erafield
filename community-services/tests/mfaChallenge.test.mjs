import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {createClient} from '@supabase/supabase-js';
import {createAlphaPlayerSessionRuntime} from '../client/alphaPlayerSessionRuntime.mjs';
import {createConnectedAuthTransport} from '../client/connectedAuthTransport.mjs';
import {createMfaChallengeAdmission} from '../client/mfaChallengeAdmission.mjs';
const origin='https://api.erafield.net',issuer='https://dojiwnpjggufhpimpzmz.supabase.co',key='sb_publishable_fixture',subject=randomUUID(),factor=randomUUID(),challenge=randomUUID(),accountId=randomUUID();
const jwt=aal=>[Buffer.from(JSON.stringify({alg:'HS256',typ:'JWT'})).toString('base64url'),Buffer.from(JSON.stringify({sub:subject,aal,exp:Math.floor(Date.now()/1000)+3600})).toString('base64url'),'fixture'].join('.');
const old=jwt('aal1'),up=jwt('aal2'),user={id:subject,aud:'authenticated',role:'authenticated',email:'fixture@example.invalid',app_metadata:{},user_metadata:{},created_at:'2026-01-01T00:00:00Z',factors:[{id:factor,factor_type:'totp',status:'verified'}]};
const authResponse=(access,u=user)=>({access_token:access,refresh_token:'fixture-refresh',token_type:'bearer',expires_in:3600,user:u});
function fixture(config={}){
 const calls=[],checks=[],diagnostics=[];
 const request=(u,o,cb)=>{const r=new EventEmitter();r.destroy=()=>{};r.end=b=>{
  const path=u.pathname,body=b.length?JSON.parse(b.toString()):null,authorization=o.headers.authorization;
  calls.push({path,body,method:o.method,authorization});
  let response,status=200;
  if(path==='/auth/v1/user')response=config.user??user;
  else if(path.endsWith('/challenge'))response={id:challenge,type:'totp',expires_at:Math.floor(Date.now()/1000)+(config.expired?-1:120)};
  else if(path.endsWith('/verify')){if(config.denied){response={code:'mfa_verification_failed',msg:'fixture denial'};status=400;}else response=authResponse(up,config.wrongUser?{...user,id:randomUUID()}:user);}
  else assert.fail('unexpected provider route');
  const bytes=Buffer.from(JSON.stringify(response));setImmediate(()=>{const s=new PassThrough();s.statusCode=status;s.rawHeaders=['Content-Type','application/json','Content-Length',String(bytes.length),'Set-Cookie','fixture=discard'];s.complete=true;cb(s);if(!s.destroyed)s.end(bytes);});
 };return r;};
 const rt=createAlphaPlayerSessionRuntime({origin,publishableKey:key,productionAccounts:true,accountManagement:true,sessionVault:config.sessionVault??null,createClient,mfaTransportFactory:o=>createConnectedAuthTransport({...o,request,lookup:(_h,_o,cb)=>cb(null,[{address:'8.8.8.8',family:4}])}),diagnosticSink:(...d)=>diagnostics.push(d),fetchImpl:async r=>{
  if(r.url===issuer+'/auth/v1/token?grant_type=password')return Response.json(authResponse(old));
  if(r.url===issuer+'/auth/v1/logout?scope=local')return new Response(null,{status:204});
  if(r.url===origin+'/v1/me/session'){const b=r.headers.get('authorization');checks.push(b);return Response.json(b==='Bearer '+up&&!config.canonicalDenied?{schemaVersion:1,accountId,emailVerified:true,profileComplete:true,mfaSatisfied:true}:{error:'fixture denial'},{status:b==='Bearer '+up&&!config.canonicalDenied?200:401,headers:{'Cache-Control':'no-store'}});}
  if(config.sessionVault&&r.url===origin+'/v1/me/profile'&&r.method==='GET'){
   checks.push(r.headers.get('authorization'));
   return Response.json({schemaVersion:1,phase:'complete',username:'Fixture_Player'},{headers:{'Cache-Control':'no-store'}});
  }
  assert.fail('unexpected ordinary route '+r.url);
 }});
 return {rt,calls,checks,diagnostics};
}
async function discover(x){assert.equal((await x.rt.signIn('fixture@example.invalid','Fixture1!','fixture')).phase,'signed_in_unverified');return x.rt.discoverMfa();}
test('actual pinned Supabase SDK and hardened transport perform existing TOTP challenge and require canonical AAL2',async()=>{
 const x=fixture();try{
  const d=await discover(x);assert.equal(d.phase,'factor_required',JSON.stringify(x.diagnostics));assert.equal(d.factors.length,1);assert.notEqual(d.factors[0].handle,factor);
  assert.equal((await x.rt.sessionClient.verify()).phase,'unavailable');
  assert.equal((await x.rt.startMfaChallenge(factor)).phase,'invalid_input');
  assert.equal((await x.rt.startMfaChallenge(d.factors[0].handle)).phase,'challenge_ready');
  assert.equal((await x.rt.verifyMfaChallenge('123456\n')).phase,'invalid_input');
  assert.equal((await x.rt.verifyMfaChallenge('123456')).phase,'verified',JSON.stringify(x.diagnostics));
  assert.deepEqual(x.calls.map(c=>[c.method,c.path,c.body,c.authorization]),[
   ['GET','/auth/v1/user',null,'Bearer '+old],['POST','/auth/v1/factors/'+factor+'/challenge',{factorId:factor},'Bearer '+old],
   ['POST','/auth/v1/factors/'+factor+'/verify',{challenge_id:challenge,code:'123456'},'Bearer '+old],['GET','/auth/v1/user',null,'Bearer '+up]]);
  assert.deepEqual(x.checks,['Bearer '+up]);assert.equal((await x.rt.verifyMfaChallenge('123456')).phase,'unavailable');
 }finally{x.rt.dispose();}
});
test('provider denial, wrong upgraded subject and canonical denial fence ordinary session and never replay verify',async()=>{
 for(const config of [{denied:true},{wrongUser:true},{canonicalDenied:true}]){
  const x=fixture(config);try{const d=await discover(x);assert.equal(d.phase,'factor_required');assert.equal((await x.rt.startMfaChallenge(d.factors[0].handle)).phase,'challenge_ready');assert.equal((await x.rt.verifyMfaChallenge('123456')).phase,'verification_unconfirmed');assert.equal((await x.rt.verifyMfaChallenge('123456')).phase,'unavailable');assert.equal((await x.rt.sessionClient.verify()).phase,'unavailable');assert.equal(x.calls.filter(c=>c.path.endsWith('/verify')).length,1);}finally{x.rt.dispose();}
 }
});
test('no verified TOTP and expired challenge fail closed without verification mutation',async()=>{
 for(const config of [{user:{...user,factors:[]}},{user:{...user,factors:[{id:factor,status:'verified',factor_type:'phone'}]}},{expired:true}]){
  const x=fixture(config);try{const d=await discover(x);if(config.expired){assert.equal(d.phase,'factor_required');assert.equal((await x.rt.startMfaChallenge(d.factors[0].handle)).phase,'challenge_unconfirmed');}else assert.equal(d.phase,config.user.factors.length?'unsupported_factor':'not_required');assert.equal((await x.rt.verifyMfaChallenge('123456')).phase,'unavailable');assert.equal(x.calls.filter(c=>c.path.endsWith('/verify')).length,0);}finally{x.rt.dispose();}
 }
});
test('MFA transport permit denies wrong token, factor, challenge, extra fields, and replay',()=>{
 const g=createMfaChallengeAdmission(),authorization='Bearer '+old,path='/auth/v1/factors/'+factor+'/verify',body={challenge_id:challenge,code:'123456'};
 for(const v of [{path:path.replace(factor,randomUUID()),body,authorization},{path,body:{...body,extra:1},authorization},{path,body,authorization:'Bearer '+up},{path,body:{...body,challenge_id:randomUUID()},authorization}]){
  g.arm('verify',{authorization,factorId:factor,challengeId:challenge,code:'123456'});assert.equal(g.consume({...v,method:'POST'}),false);assert.equal(g.consume({path,body,authorization,method:'POST'}),false);
 }
 g.arm('verify',{authorization,factorId:factor,challengeId:challenge,code:'123456'});assert.equal(g.consume({path,body,authorization,method:'POST'}),true);assert.equal(g.consume({path,body,authorization,method:'POST'}),false);
});

test('password and optional authenticator sign-in keeps the first factor fenced and requires canonical verification',async()=>{
 for(const config of [{},{denied:true},{canonicalDenied:true},{wrongUser:true},{expired:true},{user:{...user,factors:[]}}]){
  const x=fixture(config);
  try{
   assert.equal((await x.rt.signIn('fixture@example.invalid','Fixture1!','fixture','123456\n')).phase,'invalid_input');
   const result=await x.rt.signIn('fixture@example.invalid','Fixture1!','fixture','123456');
   assert.equal(result.phase,Object.keys(config).length?'sign_in_denied':'signed_in_unverified',JSON.stringify(config));
   assert.ok(x.calls.filter(c=>c.path.endsWith('/verify')).length<=1);
   assert.ok(x.checks.every(v=>v==='Bearer '+up));
   assert.equal((await x.rt.sessionClient.verify()).phase,Object.keys(config).length?'signed_out':'verified');
  }finally{x.rt.dispose();}
 }
});

test('desktop sign-in choice only publishes a verified upgraded session and respects no persistence',async()=>{
 for(const denied of [false,true]){
  let writes=0;
  const sessionVault={async take(){return null;},async clear(){return true;},async replace(){writes++;return true;}};
  const x=fixture({denied,sessionVault});
  try{
   await x.rt.initializePersistence({rememberOnFutureSignIn:false});
   const result=await x.rt.signInChosen('fixture@example.invalid','Fixture1!','fixture',false,'012345');
   assert.equal(result.phase,denied?'sign_in_denied':'signed_in_unverified');
   assert.equal(x.rt.getLifecycleSnapshot().phase,denied?'signed_out':'verified');
   assert.equal(writes,0);
   assert.equal(x.calls.filter(c=>c.path.endsWith('/verify')).length,1);
   assert.ok(x.checks.every(v=>v==='Bearer '+up));
   if(!denied)assert.ok(x.checks.length>0);
  }finally{x.rt.dispose();}
 }
});
