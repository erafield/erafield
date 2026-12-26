import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {createClient} from '@supabase/supabase-js';
import {createConnectedAuthTransport} from '../client/connectedAuthTransport.mjs';
import {createMfaSetupAdmission} from '../client/mfaSetupAdmission.mjs';
import {createMfaSetupFlow} from '../client/mfaSetupFlow.mjs';
const issuer='https://dojiwnpjggufhpimpzmz.supabase.co',key='sb_publishable_fixture',subject=randomUUID(),factor=randomUUID(),challenge=randomUUID(),accountId=randomUUID();
const jwt=aal=>[Buffer.from(JSON.stringify({alg:'HS256',typ:'JWT'})).toString('base64url'),Buffer.from(JSON.stringify({sub:subject,aal,exp:Math.floor(Date.now()/1000)+3600})).toString('base64url'),'fixture'].join('.');
const old=jwt('aal1'),up=jwt('aal2'),secret='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
async function fixture(opts={}){
 const admission=createMfaSetupAdmission(),calls=[],presentations=[];let factors=opts.existing?[{id:factor,factor_type:'totp',status:'verified'}]:[],exclusive=true,now=Math.floor(Date.now()/1000);
 const user=()=>({id:subject,aud:'authenticated',role:'authenticated',email:'fixture@example.invalid',app_metadata:{},user_metadata:{},created_at:'2026-01-01T00:00:00Z',factors});
 const authResponse=access=>({access_token:access,refresh_token:'fixture-refresh',token_type:'bearer',expires_in:3600,user:user()});
 const request=(u,o,cb)=>{const r=new EventEmitter();r.destroy=()=>{};r.end=b=>{
  const p=u.pathname,body=b.length?JSON.parse(b.toString()):null;calls.push({p,body,method:o.method,authorization:o.headers.authorization});let v,status=200;
  if(p==='/auth/v1/user')v=user();
  else if(p==='/auth/v1/factors'){factors=[{id:factor,factor_type:'totp',status:'unverified'}];v={id:factor,type:'totp',totp:{secret,qr_code:'<svg>fixture</svg>',uri:'fixture'}};if(opts.lost){r.emit('error',Error('lost'));return;}}
  else if(p.endsWith('/challenge'))v={id:challenge,type:'totp',expires_at:now+120};
  else if(p.endsWith('/verify')){factors=[{id:factor,factor_type:'totp',status:'verified'}];v=authResponse(up);}
  else assert.fail('unexpected wire route');
  const bytes=Buffer.from(JSON.stringify(v));setImmediate(()=>{const s=new PassThrough();s.statusCode=status;s.rawHeaders=['Content-Type','application/json','Content-Length',String(bytes.length)];s.complete=true;cb(s);if(!s.destroyed)s.end(bytes);});
 };return r;};
 const transport=createConnectedAuthTransport({publishableKey:key,lifecycleMode:'mfa-setup',authorizeLifecycle:admission.consume,request,lookup:(_h,_o,cb)=>cb(null,[{address:'8.8.8.8',family:4}])});
 const sdk=createClient(issuer,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},global:{fetch:async(input,init)=>{
  const r=new Request(input,{...init,credentials:'omit',cache:'no-store',redirect:'error'});if(r.url===issuer+'/auth/v1/token?grant_type=password')return Response.json(authResponse(old));return transport.request(r);
 }}});
 const login=await sdk.auth.signInWithPassword({email:'fixture@example.invalid',password:'Fixture1!'});assert.equal(login.error,null);
 const flow=createMfaSetupFlow({auth:sdk.auth,admission,assertExclusive:()=>exclusive,authorizeFreshPassword:async(a,s)=>({phase:'verified',accountId,freshPassword:!opts.stale&&a===old&&s===subject,mfaSatisfied:false}),verifyCanonical:async a=>({phase:'verified',account:{accountId:opts.wrongAccount?randomUUID():accountId,emailVerified:true,profileComplete:true,mfaSatisfied:a===up}}),presentSetupKey:k=>{presentations.push(k);return true;},clock:()=>now});
 return {flow,calls,presentations,advance(){now+=301;},invalidate(){exclusive=false;},dispose(){flow.dispose();transport.dispose();}};
}
test('real pinned SDK and exact setup transport enroll first TOTP, present only manual key, require canonical same-account AAL2',async()=>{
 const x=await fixture();try{const r=await x.flow.start();assert.equal(r.phase,'challenge_ready');assert.deepEqual(x.presentations,[secret]);assert.equal(JSON.stringify(r).includes(secret),false);assert.equal((await x.flow.verify('123456')).phase,'verified');assert.deepEqual(x.calls.map(v=>v.p),['/auth/v1/user','/auth/v1/factors','/auth/v1/user','/auth/v1/factors/'+factor+'/challenge','/auth/v1/factors/'+factor+'/verify','/auth/v1/user']);assert.equal((await x.flow.start()).phase,'unavailable');}finally{x.dispose();}
});
test('existing factor, stale password and ambiguous enrollment cannot initiate another mutation',async()=>{
 for(const opts of [{existing:true},{stale:true},{lost:true}]){const x=await fixture(opts);try{const r=await x.flow.start();assert.equal(r.phase,opts.existing?'existing_factor_requires_review':'setup_unconfirmed');assert.equal((await x.flow.start()).phase,'unavailable');assert.equal(x.calls.filter(v=>v.p==='/auth/v1/factors').length,opts.lost?1:0);assert.equal(x.presentations.length,0);}finally{x.dispose();}}
});
test('expiry, invalidated host and mismatched canonical identity fail closed',async()=>{
 for(const kind of ['expired','invalidated','wrongAccount']){const x=await fixture({wrongAccount:kind==='wrongAccount'});try{assert.equal((await x.flow.start()).phase,'challenge_ready');if(kind==='expired')x.advance();if(kind==='invalidated')x.invalidate();assert.equal((await x.flow.verify('123456')).phase,kind==='expired'?'challenge_expired':'verification_unconfirmed');assert.equal(x.calls.filter(v=>v.p.endsWith('/verify')).length,kind==='wrongAccount'?1:0);}finally{x.dispose();}}
});
test('single-use enrollment permit rejects extra fields and cannot be rearmed',()=>{
 const g=createMfaSetupAdmission(),authorization='Bearer '+old;g.arm('enroll',{authorization});assert.equal(g.consume({path:'/auth/v1/factors',method:'POST',authorization,body:{factor_type:'totp',friendly_name:'erafield',issuer:'erafield',extra:true}}),false);assert.throws(()=>g.arm('enroll',{authorization}));g.close();
});
