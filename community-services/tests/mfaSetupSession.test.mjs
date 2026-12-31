import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {createClient} from '@supabase/supabase-js';
import https from 'node:https';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createConnectedContentRuntime} from '../client/connectedContentRuntime.mjs';

const origin='https://api.erafield.net',issuer='https://dojiwnpjggufhpimpzmz.supabase.co';
const publishableKey='sb_publishable_fixture',subject=randomUUID(),accountId=randomUUID();
const factor=randomUUID(),challenge=randomUUID(),secret='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const login=['fixture@example.invalid','Fixture1!','fixture'];
const b64=obj=>Buffer.from(JSON.stringify(obj)).toString('base64url');

async function fixture(t,opts={}){
 const calls=[],checks=[],keys=[],events=[];
 let factors=opts.existing?[{id:factor,factor_type:'totp',status:opts.existing}]:[];
 let writes=0,clears=0;
 const now=Math.floor(Date.now()/1000);
 const jwt=aal=>[b64({alg:'HS256',typ:'JWT'}),b64({sub:subject,iss:issuer+'/auth/v1',aal,exp:now+3600,
  amr:[{method:opts.social?'oauth':'password',timestamp:opts.stale?now-400:now}]}),'fixture'].join('.');
 const low=jwt('aal1'),high=jwt('aal2');
 const user=()=>({id:subject,aud:'authenticated',role:'authenticated',email:login[0],
  app_metadata:{},user_metadata:{},created_at:'2026-01-01T00:00:00Z',factors});
 const auth=access=>({access_token:access,refresh_token:'fixture-refresh',token_type:'bearer',expires_in:3600,user:user()});
 const request=(u,o,cb)=>{
  const req=new EventEmitter();req.destroy=()=>{};
  req.end=()=>{
   const p=u.pathname+u.search;calls.push(p);
   let reply,status=200;
   if(u.origin===issuer&&p==='/auth/v1/token?grant_type=password'){
    if(opts.badLogin){reply={error_code:'invalid_credentials',msg:'denied'};status=400;}
    else reply=auth(low);
   }else if(u.origin===issuer&&p==='/auth/v1/logout?scope=local'){
    if(opts.logoutDenied){reply={msg:'denied'};status=403;}
    else{status=204;reply=null;}
   }else if(u.origin===origin&&p==='/v1/me/session'){
    const bearer=o.headers.authorization,upgraded=bearer==='Bearer '+high;
    assert.ok(upgraded||bearer==='Bearer '+low);
    checks.push(upgraded?'high':'low');
    reply={schemaVersion:1,accountId:upgraded&&opts.swapped?randomUUID():accountId,
     emailVerified:!opts.unverified,profileComplete:!opts.profile,mfaSatisfied:upgraded&&!opts.noUpgrade};
   }else if(u.origin===origin&&p==='/v1/me/profile'&&o.method==='GET'){
    reply={schemaVersion:1,phase:'complete',username:'Fixture_Player'};
   }else if(u.origin!==issuer)assert.fail('Unexpected origin');
   else if(p==='/auth/v1/user')reply=user();
   else if(p==='/auth/v1/factors'){
    factors=[{id:factor,factor_type:'totp',status:'unverified'}];
    reply={id:factor,type:'totp',totp:{secret,qr_code:'<svg>'+'x'.repeat(opts.bytes??360000)+'</svg>',uri:'never-render'}};
   }else if(p==='/auth/v1/factors/'+factor+'/challenge')reply={id:challenge,type:'totp',expires_at:now+120};
   else if(p==='/auth/v1/factors/'+factor+'/verify'){
    if(opts.denied){reply={code:'mfa_verification_failed',msg:'denied'};status=400;}
    else{factors[0].status='verified';reply=auth(high);}
   }else assert.fail('Unexpected factor request');
   const bytes=Buffer.from(status===204?'':JSON.stringify(reply));
   setImmediate(async()=>{
    if(opts.wait&&p==='/auth/v1/token?grant_type=password')await opts.wait;
    const res=new PassThrough();res.statusCode=status;res.complete=true;
    res.rawHeaders=['Content-Type','application/json','Cache-Control','no-store','X-Supabase-Api-Version','2024-01-01',...(opts.chunked?[]:['Content-Length',String(bytes.length)])];
    cb(res);if(!res.destroyed)res.end(bytes);
   });
  };
  return req;
 };
 // Keep all production SDK/transport code intact. The only network is this
 // local stand-in at the final HTTP boundary, scoped to this test.
 t.mock.method(https,'request',request);
 const journalRoot=await mkdtemp(join(tmpdir(),'erafield-pairing-qa-'));
 const config={publishableKey,createClient,journalRoot,restrictedAuth:true,productionAccounts:true,
  accountManagement:true,workshopLifecycle:true,workshopOnly:true,ordinaryWorkshop:!opts.otherMode,
  portableSaves:!opts.otherMode,passwordAuthenticator:!opts.otherMode,assertCustody:()=>true,
  socialProviders:['google','discord'],openBrowser(){assert.fail('Unexpected browser');},recoveryEnabled:true,
  sessionVault:{async take(){return null;},async replace(){writes++;return true;},async clear(){clears++;return !opts.failClear||clears===1;}}
 };
 let app;
 t.after(async()=>{await app?.dispose();await rm(journalRoot,{recursive:true,force:true});});
 if(opts.otherMode)await assert.rejects(createConnectedContentRuntime({...config,passwordAuthenticator:true}));
 app=await createConnectedContentRuntime(config);
 const rt=app.accountRuntime;
 await rt.initializePersistence({rememberOnFutureSignIn:false});
 rt.subscribeLifecycleChange(()=>events.push(rt.getLifecycleSnapshot()));
 return {rt,calls,checks,keys,events,writes:()=>writes,begin:()=>rt.beginAuthenticatorSetup(...login,key=>{keys.push(key);return true;})};
}

test('desktop first factor uses an isolated SDK, strips a large SVG, verifies the same account and signs out',async t=>{
 const x=await fixture(t),{rt}=x;
 const result=await x.begin();
 assert.deepEqual(Object.keys(result).sort(),['expiresEpoch','phase']);
 assert.equal(result.phase,'challenge_ready');
 assert.deepEqual(x.keys,[secret]);
 assert.deepEqual(x.checks,['low']);
 assert.equal((await rt.sessionClient.verify()).phase,'unavailable');
 assert.equal((await rt.signInChosen(...login,true)).phase,'busy');
 assert.equal((await x.begin()).phase,'busy');
 assert.equal((await rt.verifyAuthenticatorSetup('bad')).phase,'invalid_input');
 const verify=rt.verifyAuthenticatorSetup('123456');
 assert.equal((await rt.verifyAuthenticatorSetup('123456')).phase,'busy');
 assert.deepEqual(await verify,{phase:'verified'});
 assert.deepEqual(x.checks,['low','high']);
 assert.equal(x.calls.at(-1),'/auth/v1/logout?scope=local');
 assert.equal(x.calls.filter(p=>p.endsWith('/verify')).length,1);
 assert.equal(rt.getLifecycleSnapshot().phase,'signed_out');
 assert.ok(x.events.every(e=>e.account===null&&e.username===null));
 assert.equal(x.writes(),0);
 assert.equal((await rt.sessionClient.verify()).phase,'signed_out');
 assert.equal((await x.begin()).phase,'existing_factor_requires_review');
 assert.equal(x.calls.filter(p=>p==='/auth/v1/factors').length,1);
});
test('enrollment requires the admitted desktop, fresh password, cleared vault and complete account',async t=>{
 const disabled=await fixture(t,{otherMode:true});
 assert.equal(disabled.rt.beginAuthenticatorSetup,undefined);
 for(const [opts,expected] of [
  [{badLogin:true},'sign_in_denied'],[{failClear:true},'storage_unavailable'],[{stale:true},'setup_unconfirmed'],
  [{social:true},'setup_unconfirmed'],[{unverified:true},'email_verification_required'],[{profile:true},'profile_required'],
  [{existing:'unverified'},'existing_factor_requires_review'],[{existing:'verified'},'existing_factor_requires_review']
 ]){
  const x=await fixture(t,opts);
  assert.equal((await x.begin()).phase,expected);
  assert.ok(!x.calls.includes('/auth/v1/factors'));
  assert.equal(x.keys.length,0);
  assert.equal(x.writes(),0);
  if(opts.failClear)assert.equal(x.calls.length,0);
 }
});
test('cancel drains active password sign-in without issuing an enrollment and permits no later verification',async t=>{
 let release;const wait=new Promise(resolve=>{release=resolve;});
 const x=await fixture(t,{wait});
 const begin=x.begin();
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(x.calls,['/auth/v1/token?grant_type=password']);
 const cancel=x.rt.cancelAuthenticatorSetup();release();
 assert.equal((await begin).phase,'cancelled');
 assert.equal((await cancel).phase,'cancelled');
 assert.deepEqual(x.calls,['/auth/v1/token?grant_type=password','/auth/v1/logout?scope=local']);
 assert.equal((await x.rt.verifyAuthenticatorSetup('123456')).phase,'unavailable');
 assert.equal(x.rt.getLifecycleSnapshot().phase,'signed_out');
});
test('closing a QR signs out without deleting or replacing any factor',async t=>{
 const x=await fixture(t);
 assert.equal((await x.begin()).phase,'challenge_ready');
 assert.equal((await x.rt.cancelAuthenticatorSetup()).phase,'cancelled');
 assert.equal((await x.begin()).phase,'existing_factor_requires_review');
 assert.equal(x.calls.filter(p=>p==='/auth/v1/factors').length,1);
 assert.equal(x.calls.filter(p=>p.endsWith('/verify')).length,0);
 assert.equal(x.calls.filter(p=>p.endsWith('scope=local')).length,2);
});
test('ambiguous verification, changed identity or failed logout never grants a session',async t=>{
 for(const opts of [{denied:true},{swapped:true},{noUpgrade:true},{logoutDenied:true}]){
  const x=await fixture(t,opts);
  assert.equal((await x.begin()).phase,'challenge_ready');
  assert.equal((await x.rt.verifyAuthenticatorSetup('123456')).phase,opts.logoutDenied?'revocation_unconfirmed':'verification_unconfirmed');
  assert.equal(x.rt.getLifecycleSnapshot().phase,opts.logoutDenied?'unavailable':'signed_out');
  assert.equal(x.calls.at(-1),'/auth/v1/logout?scope=local');
  assert.equal(x.writes(),0);
 }
});
test('large enrollment response budget is bounded for declared and streamed replies',async t=>{
 for(const chunked of [true,false]){
  const x=await fixture(t,{bytes:2097153,chunked});
  assert.equal((await x.begin()).phase,'setup_unconfirmed');
  assert.equal(x.keys.length,0);
  assert.equal(x.calls.at(-1),'/auth/v1/logout?scope=local');
 }
});
test('setup cannot interrupt an active sign-in or replace an existing session',async t=>{
 const x=await fixture(t);
 assert.equal((await x.rt.beginAuthenticatorSetup(...login,null)).phase,'invalid_input');
 assert.equal(x.calls.length,0);
 const loginResult=await x.rt.signInChosen(...login,false);
 assert.equal(loginResult.phase,'signed_in_unverified');
 const before=x.calls.length;
 assert.equal((await x.begin()).phase,'sign_out_required');
 assert.equal(x.calls.length,before);
 assert.equal(x.rt.getLifecycleSnapshot().phase,'verified');
});
test('idle challenge expiry releases the login and signs out exactly once',async t=>{
 const x=await fixture(t);
 t.mock.timers.enable({apis:['setTimeout']});
 assert.equal((await x.begin()).phase,'challenge_ready');
 t.mock.timers.tick(130000);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(x.calls.filter(p=>p.endsWith('scope=local')).length,1);
 // Join the expiry-triggered logout, which may still be awaiting its wire acknowledgement.
 assert.equal((await x.rt.cancelAuthenticatorSetup()).phase,'cancelled');
 assert.equal((await x.rt.verifyAuthenticatorSetup('123456')).phase,'unavailable');
 assert.equal(x.writes(),0);
 assert.equal(x.calls.filter(p=>p.endsWith('scope=local')).length,1);
 assert.equal(x.rt.getLifecycleSnapshot().phase,'signed_out');
});
