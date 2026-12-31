import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {createRequire} from 'node:module';
import {PassThrough} from 'node:stream';
import {createConnectedRequestClassifier} from './erafieldConnectedMainGuard.mjs';
import {createConnectedAuthTransport} from '../community-services/client/connectedAuthTransport.mjs';
import {createAlphaPlayerSessionRuntime} from '../community-services/client/alphaPlayerSessionRuntime.mjs';

const {createClient}=createRequire(new URL('../community-services/package.json',import.meta.url))('@supabase/supabase-js');
const key='sb_publishable_fixture',origin='https://api.erafield.net';
const options={mode:'workshop-ordinary',productionAccounts:true,accountManagement:true,
  socialEnabled:true,recoveryEnabled:true,publishableKey:key,lifecycleRoute:()=>null,
  contentReadRoute:()=>null,contentWriteRoute:()=>null};
const host='dojiwnpjggufhpimpzmz.supabase.co',provider='https://'+host;
const factor=randomUUID(),subject=randomUUID(),challenge=randomUUID(),accountId=randomUUID();
const user={id:subject,aud:'authenticated',role:'authenticated',email:'fixture@example.invalid',
  app_metadata:{},user_metadata:{},created_at:'2026-01-01T00:00:00Z',factors:[{id:factor,factor_type:'totp',status:'verified'}]};
const expiry=Math.floor(Date.now()/1000)+3600;
const token=aal=>['fixture',Buffer.from(JSON.stringify({sub:subject,aal,exp:expiry})).toString('base64url'),'fixture'].join('.');
const session=aal=>({access_token:token(aal),refresh_token:'fixture-refresh',expires_in:3600,token_type:'bearer',user});

test('the desktop guard checks real SDK challenge requests before the signed-in account becomes visible',async()=>{
 for(const denied of [false,true]){
  const classify=createConnectedRequestClassifier({...options,passwordAuthenticatorActive:()=>true});
  const requests=[],checks=[],routes=[];
  // Mock only the network. The SDK, single-use permits, transport, guard and chosen sign-in are real.
  const request=(url,o,cb)=>{
   const kind=classify(url,o,true);
   requests.push([url.pathname,kind]);
   assert.equal(kind,'community-auth');
   routes.push({url,o});
   const req=new EventEmitter();
   req.destroy=()=>{};
   req.end=()=>{
    let value,status=200;
    if(url.pathname==='/auth/v1/user')value=user;
    else if(url.pathname==='/auth/v1/factors/'+factor+'/challenge')value={id:challenge,type:'totp',expires_at:Math.floor(Date.now()/1000)+120};
    else if(url.pathname==='/auth/v1/factors/'+factor+'/verify'){
     if(denied){status=400;value={code:'mfa_verification_failed',msg:'fixture denial'};}
     else value=session('aal2');
    }else assert.fail('Unexpected MFA request');
    const data=Buffer.from(JSON.stringify(value));
    setImmediate(()=>{
     const res=new PassThrough();
     res.statusCode=status;res.complete=true;
     res.rawHeaders=['Content-Type','application/json','Content-Length',String(data.length)];
     cb(res);if(!res.destroyed)res.end(data);
    });
   };
   return req;
  };
  const old=session('aal1'),up=session('aal2');
  const rt=createAlphaPlayerSessionRuntime({origin,productionAccounts:true,accountManagement:true,publishableKey:key,createClient,
   sessionVault:{async take(){return null;},async clear(){return true;},async replace(){assert.fail('Session only');}},
   mfaTransportFactory:o=>createConnectedAuthTransport({...o,request}),
   fetchImpl:async r=>{
    if(r.url===provider+'/auth/v1/token?grant_type=password')return Response.json(old);
    if(r.url===provider+'/auth/v1/logout?scope=local')return new Response(null,{status:204});
    checks.push(r.headers.get('authorization'));
    const headers={'Cache-Control':'no-store'};
    if(r.url===origin+'/v1/me/session')return Response.json({schemaVersion:1,accountId,emailVerified:true,profileComplete:true,mfaSatisfied:true},{headers});
    if(r.url===origin+'/v1/me/profile')return Response.json({schemaVersion:1,phase:'complete',username:'Fixture_Player'},{headers});
    assert.fail('Unexpected account request');
   }
  });
  try{
   await rt.initializePersistence({rememberOnFutureSignIn:false});
   const result=await rt.signInChosen(user.email,'Fixture1!','fixture',false,'012345');
   const expected=['/auth/v1/user','/auth/v1/factors/'+factor+'/challenge','/auth/v1/factors/'+factor+'/verify'];
   if(!denied)expected.push('/auth/v1/user');
   assert.deepEqual(requests,expected.map(p=>[p,'community-auth']));
   assert.equal(result.phase,denied?'sign_in_denied':'signed_in_unverified');
   assert.equal(rt.getLifecycleSnapshot().phase,denied?'signed_out':'verified');
   assert.equal(checks.length===0,denied);
   assert.ok(checks.every(b=>b==='Bearer '+up.access_token));
   checkBoundaries(routes);
  }finally{rt.dispose();}
 }
});

function checkBoundaries(routes){
 let active=false;
 const gated=createConnectedRequestClassifier({...options,passwordAuthenticatorActive:()=>active});
 const standard=createConnectedRequestClassifier(options);
 for(const {url,o} of routes){
  active=false;
  assert.equal(standard(url,o,true),'deny');
  assert.equal(gated(url,o,true),'deny');
  active=true;
  assert.equal(gated(url,o,true),'community-auth');
  assert.equal(gated(url,o,false),'deny');
  for(const path of [url.pathname+'?next=1',url.pathname+'#extra',url.pathname+'/','/auth/v1/factors','/auth/v1/factors/'+factor,
    '/auth/v1/factors/bad/verify','/auth/v1/factors/00000000-0000-0000-0000-000000000000/challenge','/auth/v1/admin/users']){
   assert.equal(gated(new URL(provider+path),o,true),'deny');
  }
  for(const patch of [{method:'DELETE'},{method:o.method==='GET'?'POST':'GET'},{rejectUnauthorized:false},{signal:AbortSignal.abort()},
    ...[{authorization:'Bearer '+key},{apikey:'sb_publishable_other'},{cookie:'unexpected'},{'Content-Length':o.method==='GET'?'1':'0'},
    {'Content-Length':'16385'},{'Content-Type':'text/plain'},{'X-Client-Info':'other'},{'X-Supabase-Api-Version':'other'}].map(h=>({headers:{...o.headers,...h}}))]){
   assert.equal(gated(url,{...o,...patch},true),'deny');
  }
 }
 assert.throws(()=>createConnectedRequestClassifier({...options,mode:'production-full',passwordAuthenticatorActive:()=>true}));
 assert.throws(()=>createConnectedRequestClassifier({...options,passwordAuthenticatorActive:true}));
}
