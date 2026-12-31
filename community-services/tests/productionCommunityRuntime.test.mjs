import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {Readable} from 'node:stream';
import {readFile,mkdtemp,mkdir,rm} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createAlphaNodeReadIngress} from '../api/alphaNodeReadIngress.mjs';
import {createProductionCommunityRuntime,productionRoles} from '../api/productionCommunityRuntime.mjs';
import {parseProductionDeployment} from '../deploy/productionDeploymentConfig.mjs';
const origin='https://api.erafield.net',issuer='https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1',token='fixture.signed.token';
const json=(v,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'no-store'}});
function exchange({url='/v1/me/profile',method='GET',headers=['Host','api.erafield.net','Authorization','Bearer '+token],body=[],ip='203.0.113.1'}={}){
 const req=Object.assign(Readable.from(body,{objectMode:false}),{url,method,rawHeaders:headers,socket:{encrypted:true,remoteAddress:ip},httpVersion:'1.1',complete:true});
 const res=Object.assign(new EventEmitter(),{destroyed:false,writableEnded:false,headersSent:false,writableFinished:false,
 writeHead(status,headers){this.status=status;this.headers=headers;this.headersSent=true;},
 end(body){this.body=body;this.writableEnded=true;this.writableFinished=true;this.emit('finish');}});
 return {req,res,async call(fn){await fn(req,res);return res;}};
}
test('production ingress preserves exact profile and social request methods, bearer and body; closed mode remains closed',async()=>{
 const seen=[];const handle=async r=>{seen.push({path:new URL(r.url).pathname,query:new URL(r.url).search,method:r.method,auth:r.headers.get('authorization'),body:r.body?await r.text():null});return json({schemaVersion:1,phase:'profile_required'});};
 const p=createAlphaNodeReadIngress({origin,handle,production:true});
 const b=Buffer.from(JSON.stringify({username:'New_Player'})),auth=['Host','api.erafield.net','Authorization','Bearer '+token];
 assert.equal((await exchange().call(p)).status,200);
 assert.equal((await exchange({method:'POST',headers:[...auth,'Content-Type','application/json','Content-Length',String(b.length)],body:[b]}).call(p)).status,200);
 assert.equal((await exchange({url:'/v1/me/bookmarks?limit=20'}).call(p)).status,200);
 assert.deepEqual(seen,[{path:'/v1/me/profile',query:'',method:'GET',auth:'Bearer '+token,body:null},{path:'/v1/me/profile',query:'',method:'POST',auth:'Bearer '+token,body:b.toString()},{path:'/v1/me/bookmarks',query:'?limit=20',method:'GET',auth:'Bearer '+token,body:null}]);
 for(const [opt,code] of [[{url:'/v1/me/profile?accountId=x'},400],[{method:'DELETE'},405],[{headers:['Host','api.erafield.net']},401],[{headers:[...auth,'X-Forwarded-For','1.2.3.4']},400],[{method:'POST',headers:[...auth,'Content-Type','application/json','Content-Length','4097']},413],[{method:'POST',headers:[...auth,'Content-Length','4']},415]])assert.equal((await exchange(opt).call(p)).status,code);
 assert.equal((await exchange({method:'POST',headers:[...auth,'Content-Type','application/json','Content-Length',String(b.length)],body:[b]}).call(createAlphaNodeReadIngress({origin,handle}))).status,400);
 assert.equal(seen.length,3);
});
test('bounded direct-IP admission refuses excess request and never trusts forwarded IPs',async()=>{
 let count=0;const p=createAlphaNodeReadIngress({origin,production:true,handle:()=>{count++;return json({});}});
 for(let i=0;i<40;i++)assert.equal((await exchange().call(p)).status,200);
 assert.equal((await exchange().call(p)).status,429);
 assert.equal(count,40);assert.equal((await exchange({ip:'203.0.113.2'}).call(p)).status,200);
});
const ca=await readFile(new URL('../qa-fixtures/alpha-postgres-ca.pem',import.meta.url),'utf8');
const subject=randomUUID(),sessionId=randomUUID(),accountId=randomUUID();
function fakePool(){
 const instances=[];let completed=false;
 class Pool{
  constructor(options){this.options=options;this.closed=false;instances.push(this);}
  on(name,listener){if(name==='error')this.idleError=listener;}
  async end(){this.closed=true;}
  async connect(){return {release(){},async query(sql,args=[]){
   if(sql.trimStart().startsWith('WITH r AS'))return {rows:[{ok:true}]};
   if(sql.startsWith('SELECT erafield_production_identity.profile')){assert.equal(args[1],subject);assert.equal(args[2],sessionId);if(args[5])completed=true;return {rows:[{result:completed?{schemaVersion:1,phase:'complete',username:'New_Player'}:{schemaVersion:1,phase:'profile_required'}}]};}
   if(sql.startsWith('SELECT * FROM erafield_session_bridge.read_current_binding'))return {rows:completed?[{issuer,subject,sessionId,accountId,governanceRevision:'0',sessionCurrent:true,emailVerified:true,profileComplete:true,mfaCurrent:false}]:[]};
   if(sql.startsWith('SELECT erafield_production_account.manage'))return {rows:[{result:{schemaVersion:1,accountId,username:'New_Player',nextRenameEpoch:null,linkedProviders:['email'],mfaSatisfied:false}}]};
   if(sql.startsWith('SELECT erafield_production_delivery.'))return {rows:[{result:null}]};
   if(sql.includes('search_distributable_workshop'))return {rows:[]};
   if(sql==='SELECT 1')return {rows:[{}]};
   if(/^BEGIN|^SET LOCAL|^SET TRANSACTION|^ROLLBACK|^COMMIT/.test(sql))return {rows:[],command:sql.split(' ')[0]};
   throw Error('UNEXPECTED_TEST_SQL');
  }};}
 }
 return {Pool,instances};
}
const createClient=()=>({auth:{async getClaims(t){assert.equal(t,token);const n=Math.floor(Date.now()/1000);return {data:{claims:{iss:issuer,aud:'authenticated',role:'authenticated',is_anonymous:false,sub:subject,session_id:sessionId,aal:'aal1',iat:n-1,exp:n+300}}};}}});
const issuerSettings={external:{email:true,google:false,discord:false,anonymous_users:false,phone:false},disable_signup:true,mailer_autoconfirm:false,phone_autoconfirm:false,saml_enabled:false,passkeys_enabled:false};
const issuerFetch=async r=>{assert.equal(r.url,'https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1/settings');return Response.json(issuerSettings);};
const config=(mode,storage=null)=>({mode,authProviders:['email'],passwords:Object.fromEntries(productionRoles(mode).map((k,i)=>[k,'fixture-'+String(i).repeat(40)])),ca,publishableKey:'sb_publishable_fixture',storage});
const req=(p,method='GET',v=null)=>{
 const body=v===null?null:JSON.stringify(v);
 return new Request(origin+p,{method,headers:{Authorization:'Bearer '+token,...(body===null?{}:{'Content-Type':'application/json','Content-Length':String(Buffer.byteLength(body))})},...(body===null?{}:{body})});
};
test('ordinary accounts runtime opens only 3 exact pools, canonical profile and session routes; closes all pools',async()=>{
 const f=fakePool(),r=await createProductionCommunityRuntime({config:config('accounts'),Pool:f.Pool,createClient,fetchImpl:issuerFetch});
 try{
  assert.equal(r.contentRead,false);assert.equal(r.contentWriter,null);
  assert.equal(f.instances.length,3);assert.ok(f.instances.every(p=>p.options.max===1&&p.options.ssl.rejectUnauthorized&&p.options.user.endsWith('.dojiwnpjggufhpimpzmz')));
  const client={};
  assert.ok(f.instances.every(p=>p.options.idleTimeoutMillis===30000));
  f.instances[0].idleError(Object.assign(Error('idle transport'),{client}),client);
  assert.equal((await r.handle(req('/v1/me/session'))).status,401);
  assert.deepEqual(await (await r.handle(req('/v1/me/profile'))).json(),{schemaVersion:1,phase:'profile_required'});
  assert.equal((await r.handle(req('/v1/me/profile','POST',{username:'New_Player'}))).status,200);
  assert.equal((await (await r.handle(req('/v1/me/session'))).json()).accountId,accountId);
  assert.equal((await r.handle(req('/v1/workshop'))).status,200);
  assert.equal((await r.handle(req('/v1/workshop/rating','PUT',{}))).status,404);
  f.instances[0].idleError(Error('unattributed failure'));
  assert.equal((await r.handle(req('/v1/workshop'))).status,503);
 }finally{await r.close();}
 assert.ok(f.instances.every(p=>p.closed));
 assert.equal((await r.handle(req('/v1/me/profile'))).status,503);
});
test('read mode composes real filesystem stores and scoped read routes, full startup cannot invent admission',async()=>{
 const root=await mkdtemp(join(tmpdir(),'erafield-prod-qa-')),publicRoot=join(root,'public'),privateRoot=join(root,'private');
 await mkdir(publicRoot);await mkdir(privateRoot);
 const storage={publicRoot,privateRoot,publicMaxBytes:1_000_000,privateMaxBytes:1_000_000,maxObjects:10},f=fakePool();
 try{
  await assert.rejects(createProductionCommunityRuntime({config:config('community-full',storage),Pool:f.Pool,createClient,fetchImpl:issuerFetch}),/INVALID_PRODUCTION_CONFIG/);
  assert.equal(f.instances.length,0);
  const r=await createProductionCommunityRuntime({config:config('community-read',storage),Pool:f.Pool,createClient,fetchImpl:issuerFetch});
  try{
   assert.equal(f.instances.length,6);assert.equal(r.contentRead,true);assert.equal(r.contentWriter,null);
   assert.equal((await r.handle(req('/v1/workshop/'+randomUUID()+'/versions/'+randomUUID()+'/package'))).status,404);
   assert.equal((await r.handle(req('/v1/me/cloud/saves'))).status,401);
  }finally{await r.close();}
  assert.ok(f.instances.every(p=>p.closed));
 }finally{await rm(root,{recursive:true,force:true});}
});
test('configuration is explicit, never accepts secrets, arbitrary origins or full mode without policy pin',()=>{
 const v={schema:'erafield-production-deployment/1',origin,mode:'accounts',publishableKey:'sb_publishable_fixture',storage:null,admission:null};
 assert.deepEqual(parseProductionDeployment(v).roles,['catalogue','session','profile']);
 for(const x of [{...v,origin:'https://other.invalid'},{...v,password:'secret'},{...v,mode:'community-full'},{...v,admission:{}}])assert.throws(()=>parseProductionDeployment(x));
});


test('issuer startup drift denies before opening pools; v1 email-only and v2 explicit policy',async()=>{
 const f=fakePool();await assert.rejects(createProductionCommunityRuntime({config:config('accounts'),Pool:f.Pool,createClient,fetchImpl:async()=>Response.json({...issuerSettings,external:{...issuerSettings.external,google:true}})}),/AUTH_ISSUER_POLICY_UNAVAILABLE/);assert.equal(f.instances.length,0);
 const v={schema:'erafield-production-deployment/1',origin,mode:'accounts',publishableKey:'sb_publishable_fixture',storage:null,admission:null};assert.deepEqual(parseProductionDeployment(v).authProviders,['email']);assert.throws(()=>parseProductionDeployment({...v,authProviders:['email']}));const two={...v,schema:'erafield-production-deployment/2',authProviders:['email','google','discord']};assert.throws(()=>parseProductionDeployment(two));assert.throws(()=>parseProductionDeployment({...two,authProviders:['email','github']}));
});

test('opt-in account management v3 adds one exact guarded pool and ingress route; legacy configuration stays closed',async()=>{
 const f=fakePool(),v={schema:'erafield-production-deployment/3',origin,mode:'accounts',publishableKey:'sb_publishable_fixture',storage:null,admission:null,authProviders:['email'],accountManagement:true};
 assert.deepEqual(parseProductionDeployment(v).roles,['catalogue','session','profile','account']);
 const cfg={...config('accounts'),accountManagement:true,passwords:Object.fromEntries(productionRoles('accounts',true).map((k,i)=>[k,'fixture-'+String(i).repeat(40)]))};
 const r=await createProductionCommunityRuntime({config:cfg,Pool:f.Pool,createClient,fetchImpl:issuerFetch});
 try{assert.equal(r.accountManagement,true);assert.equal(f.instances.length,4);assert.ok(f.instances.some(p=>p.options.user.startsWith('erafield_account_login.')));assert.equal((await r.handle(req('/v1/me/account'))).status,401);await r.handle(req('/v1/me/profile','POST',{username:'New_Player'}));assert.equal((await r.handle(req('/v1/me/account'))).status,200);}finally{await r.close();}
 const p=createAlphaNodeReadIngress({origin,handle:async r=>json({path:new URL(r.url).pathname,body:r.body?await r.text():null}),production:true,accountManagement:true});
 const auth=['Host','api.erafield.net','Authorization','Bearer '+token],b=Buffer.from(JSON.stringify({expectedUsername:'New_Player',username:'Other_Player'}));
 assert.equal((await exchange({url:'/v1/me/account'}).call(p)).status,200);
 assert.equal((await exchange({url:'/v1/me/account',method:'POST',headers:[...auth,'Content-Type','application/json','Content-Length',String(b.length)],body:[b]}).call(p)).status,200);
 assert.equal((await exchange({url:'/v1/me/account?x=1'}).call(p)).status,400);
 assert.equal((await exchange({url:'/v1/me/account',headers:['Host','api.erafield.net']}).call(p)).status,401);
 assert.equal((await exchange({url:'/v1/me/account'}).call(createAlphaNodeReadIngress({origin,handle:()=>assert.fail(),production:true}))).status,404);
 assert.throws(()=>parseProductionDeployment({...v,authProviders:['email','discord']}));
 const g={...v,authProviders:['email','google']};assert.deepEqual(parseProductionDeployment(g).authProviders,['email','google']);
 const ff=fakePool(),gg={...cfg,authProviders:['email','google']};await assert.rejects(createProductionCommunityRuntime({config:gg,Pool:ff.Pool,createClient,fetchImpl:async()=>Response.json({...issuerSettings,disable_signup:false,external:{...issuerSettings.external,google:true}})}),/AUTH_ISSUER_POLICY_UNAVAILABLE/);assert.equal(ff.instances.length,0);
});

test('community-full requires explicit private evidence custody, disjoint roots and actual durable admission brand',async()=>{
 const root=await mkdtemp(join(tmpdir(),'erafield-evidence-config-'));
 try{
 const storage={publicRoot:join(root,'public'),privateRoot:join(root,'private'),publicMaxBytes:1_000_000,privateMaxBytes:1_000_000,maxObjects:10};
 const a={profileFile:join(root,'reviewed','profiles.json'),profileSha256:'a'.repeat(64),evidenceRoot:join(root,'evidence'),evidenceMaxBytes:1_000_000,evidenceMaxRecords:10,issuerPolicyFile:join(root,'reviewed','issuers.json'),issuerPolicySha256:'b'.repeat(64)};
 const v={schema:'erafield-production-deployment/3',origin,mode:'community-full',publishableKey:'sb_publishable_fixture',storage,admission:a,authProviders:['email'],accountManagement:true};
 assert.deepEqual(parseProductionDeployment(v).admission,a);
 for(const admission of [{module:join(root,'reviewed','admission.mjs'),sha256:a.profileSha256},{...a,evidenceRoot:storage.privateRoot},{...a,evidenceRoot:join(storage.publicRoot,'nested')},{...a,evidenceRoot:root},{...a,evidenceRoot:join(root,'reviewed')},{...a,evidenceMaxRecords:0},{...a,evidenceMaxBytes:10_000_000_001},{...a,issuerPolicyFile:join(storage.privateRoot,'issuers.json')},{...a,issuerPolicySha256:'bad'},Object.fromEntries(Object.entries(a).filter(([k])=>k!=='issuerPolicyFile'&&k!=='issuerPolicySha256'))])assert.throws(()=>parseProductionDeployment({...v,admission}));
 const f=fakePool();
 await assert.rejects(createProductionCommunityRuntime({config:config('community-full',storage),Pool:f.Pool,createClient,fetchImpl:issuerFetch,admission:{assess:()=>{},assessCloud:()=>{}}}),/INVALID_PRODUCTION_CONFIG/);
 assert.equal(f.instances.length,0);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('saved collection v5 explicitly enables exact capability, preserves v4 and accounts boundaries',async()=>{
 const root=await mkdtemp(join(tmpdir(),'erafield-saved-config-')),publicRoot=join(root,'public'),privateRoot=join(root,'private');
 await mkdir(publicRoot);await mkdir(privateRoot);
 try{
 const storage={publicRoot,privateRoot,publicMaxBytes:1_000_000,privateMaxBytes:1_000_000,maxObjects:10};
 const v4={schema:'erafield-production-deployment/4',origin,mode:'community-read',publishableKey:'sb_publishable_fixture',storage,admission:null,authProviders:['email'],accountManagement:true,staffModeration:true};
 assert.equal(parseProductionDeployment(v4).savedScenarios,undefined);
 assert.throws(()=>parseProductionDeployment({...v4,savedScenarios:true}));
 const v5={...v4,schema:'erafield-production-deployment/5',savedScenarios:true,staffModeration:false};
 const cfg=parseProductionDeployment(v5);assert.equal(cfg.savedScenarios,true);assert.equal(cfg.staffModeration,undefined);assert.deepEqual(cfg.roles,productionRoles('community-read',true,false));
 assert.equal(parseProductionDeployment({...v5,staffModeration:true}).staffModeration,true);
 for(const patch of [{savedScenarios:false},{savedScenarios:'true'},{accountManagement:false},{mode:'accounts',storage:null},{staffModeration:null}])assert.throws(()=>parseProductionDeployment({...v5,...patch}));
 const f=fakePool(),bad={...config('accounts'),savedScenarios:true};
 await assert.rejects(createProductionCommunityRuntime({config:bad,Pool:f.Pool,createClient,fetchImpl:issuerFetch}),/INVALID_PRODUCTION_CONFIG/);
 assert.equal(f.instances.length,0);
 const runtime=await createProductionCommunityRuntime({config:{...config('community-read',storage),accountManagement:true,savedScenarios:true,passwords:Object.fromEntries(cfg.roles.map((k,i)=>[k,'fixture-'+String(i).repeat(40)]))},Pool:f.Pool,createClient,fetchImpl:issuerFetch});
 try{assert.equal(runtime.savedScenarios,true);assert.equal(runtime.staffModeration,false);assert.equal(runtime.contentWriter,null);assert.equal((await runtime.handle(req('/v1/workshop/actions','POST',{operation:'savedScenarios',afterId:null,limit:1}))).status,401);}finally{await runtime.close();}
 }finally{await rm(root,{recursive:true,force:true});}
});

test('session-control deployment v6 is explicit, adds isolated pool and admits only exact POST route',async()=>{
 const v3={schema:'erafield-production-deployment/3',origin,mode:'accounts',publishableKey:'sb_publishable_fixture',storage:null,admission:null,authProviders:['email'],accountManagement:true};
 assert.equal(parseProductionDeployment(v3).sessionControl,undefined);
 assert.throws(()=>parseProductionDeployment({...v3,sessionControl:true}));
 const v6={...v3,schema:'erafield-production-deployment/6',staffModeration:false,savedScenarios:false,sessionControl:true};
 const cfg=parseProductionDeployment(v6);assert.deepEqual(cfg.roles,['catalogue','session','profile','account','sessionControl']);
 for(const patch of [{accountManagement:false},{sessionControl:false},{staffModeration:true},{savedScenarios:true},{sessionControl:'true'}])assert.throws(()=>parseProductionDeployment({...v6,...patch}));
 const f=fakePool(),r=await createProductionCommunityRuntime({config:{...config('accounts'),accountManagement:true,sessionControl:true,passwords:Object.fromEntries(cfg.roles.map((k,i)=>[k,'fixture-'+String(i).repeat(40)]))},Pool:f.Pool,createClient,fetchImpl:issuerFetch});
 try{assert.equal(r.sessionControl,true);assert.ok(f.instances.some(p=>p.options.user.startsWith('erafield_session_control_login.')));assert.equal((await r.handle(req('/v1/me/sessions','POST',{operation:'list',afterId:null,limit:1}))).status,401);}finally{await r.close();}
 const args={origin,handle:async r=>json({path:new URL(r.url).pathname,body:r.body?await r.text():null}),production:true,accountManagement:true},old=createAlphaNodeReadIngress(args),p=createAlphaNodeReadIngress({...args,sessionControl:true});
 const b=Buffer.from(JSON.stringify({operation:'list',afterId:null,limit:1})),headers=['Host','api.erafield.net','Authorization','Bearer '+token,'Content-Type','application/json','Content-Length',String(b.length)];
 assert.equal((await exchange({url:'/v1/me/sessions',method:'POST',headers,body:[b]}).call(old)).status,404);
 assert.equal((await exchange({url:'/v1/me/sessions',method:'POST',headers,body:[b]}).call(p)).status,200);
 assert.equal((await exchange({url:'/v1/me/sessions?x=1',method:'POST',headers,body:[b]}).call(p)).status,400);
 assert.equal((await exchange({url:'/v1/me/sessions'}).call(p)).status,405);
});

test('session recovery requires explicit deployment schema v7; existing schemas cannot opt into settlement',async()=>{
 const v6={schema:'erafield-production-deployment/6',origin,mode:'accounts',publishableKey:'sb_publishable_fixture',storage:null,admission:null,authProviders:['email'],accountManagement:true,sessionControl:true,staffModeration:false,savedScenarios:false};
 assert.equal(parseProductionDeployment(v6).sessionRecovery,undefined);
 assert.throws(()=>parseProductionDeployment({...v6,sessionRecovery:true}));
 const v7={...v6,schema:'erafield-production-deployment/7',sessionRecovery:true},cfg=parseProductionDeployment(v7);
 assert.deepEqual(cfg.roles,parseProductionDeployment(v6).roles);assert.equal(cfg.sessionRecovery,true);
 for(const patch of [{sessionControl:false},{sessionRecovery:false},{sessionRecovery:'true'},{accountManagement:false},{staffModeration:true}])assert.throws(()=>parseProductionDeployment({...v7,...patch}));
 const f=fakePool(),r=await createProductionCommunityRuntime({config:{...config('accounts'),accountManagement:true,sessionControl:true,sessionRecovery:true,passwords:Object.fromEntries(cfg.roles.map((k,i)=>[k,'fixture-'+String(i).repeat(40)]))},Pool:f.Pool,createClient,fetchImpl:issuerFetch});
 try{assert.equal(r.sessionRecovery,true);assert.equal((await r.handle(req('/v1/me/sessions','POST',{operation:'settle',requestId:'00000000-0000-0000-0000-000000000001'}))).status,401);}finally{await r.close();}
});

test('privacy export is explicit /8 only with its isolated role and exact bounded ingress',async()=>{
 const v7={schema:'erafield-production-deployment/7',origin,mode:'accounts',publishableKey:'sb_publishable_fixture',storage:null,admission:null,authProviders:['email'],accountManagement:true,sessionControl:true,sessionRecovery:true,staffModeration:false,savedScenarios:false};
 assert.equal(parseProductionDeployment(v7).accountPrivacy,undefined);
 assert.throws(()=>parseProductionDeployment({...v7,accountPrivacy:true}));
 const v8={...v7,schema:'erafield-production-deployment/8',accountPrivacy:true},cfg=parseProductionDeployment(v8);
 assert.deepEqual(cfg.roles,[...parseProductionDeployment(v7).roles,'privacy']);assert.equal(cfg.accountPrivacy,true);
 for(const patch of [{accountPrivacy:false},{sessionRecovery:false},{sessionControl:false},{accountManagement:false},{staffModeration:true}])assert.throws(()=>parseProductionDeployment({...v8,...patch}));
 const f=fakePool(),r=await createProductionCommunityRuntime({config:{...config('accounts'),accountManagement:true,sessionControl:true,sessionRecovery:true,accountPrivacy:true,passwords:Object.fromEntries(cfg.roles.map((k,i)=>[k,'fixture-'+String(i).repeat(40)]))},Pool:f.Pool,createClient,fetchImpl:issuerFetch});
 try{assert.equal(r.accountPrivacy,true);assert.ok(f.instances.some(p=>p.options.user.startsWith('erafield_privacy_login.')));assert.equal((await r.handle(req('/v1/me/privacy','POST',{section:'profile',afterId:null,limit:1}))).status,401);}finally{await r.close();}
 const args={origin,handle:async r=>json({path:new URL(r.url).pathname,body:r.body?await r.text():null}),production:true,accountManagement:true,sessionControl:true},old=createAlphaNodeReadIngress(args),p=createAlphaNodeReadIngress({...args,accountPrivacy:true});
 const b=Buffer.from(JSON.stringify({section:'profile',afterId:null,limit:1})),headers=['Host','api.erafield.net','Authorization','Bearer '+token,'Content-Type','application/json','Content-Length',String(b.length)];
 assert.equal((await exchange({url:'/v1/me/privacy',method:'POST',headers,body:[b]}).call(old)).status,404);
 assert.equal((await exchange({url:'/v1/me/privacy',method:'POST',headers,body:[b]}).call(p)).status,200);
 assert.equal((await exchange({url:'/v1/me/privacy?x=1',method:'POST',headers,body:[b]}).call(p)).status,400);
 assert.equal((await exchange({url:'/v1/me/privacy'}).call(p)).status,405);
});

test('Beta managed provider config accepts both only when the exact observed issuer policy matches and signup is closed',async()=>{
 const v={schema:'erafield-production-deployment/3',origin,mode:'accounts',publishableKey:'sb_publishable_fixture',storage:null,admission:null,authProviders:['email','google','discord'],accountManagement:true};
 const parsed=parseProductionDeployment(v);assert.deepEqual(parsed.authProviders,v.authProviders);
 assert.throws(()=>parseProductionDeployment({...v,schema:'erafield-production-deployment/2',accountManagement:undefined}));
 assert.throws(()=>parseProductionDeployment({...v,authProviders:['email','discord']}));
 const cfg={...config('accounts'),accountManagement:true,authProviders:v.authProviders,passwords:Object.fromEntries(parsed.roles.map((k,i)=>[k,'fixture-'+String(i).repeat(40)]))},settings={...issuerSettings,external:{...issuerSettings.external,google:true,discord:true}};
 for(const bad of [{...settings,disable_signup:false},{...settings,external:{...settings.external,discord:false}}]){
  const f=fakePool();await assert.rejects(createProductionCommunityRuntime({config:cfg,Pool:f.Pool,createClient,fetchImpl:async()=>Response.json(bad)}),/AUTH_ISSUER_POLICY_UNAVAILABLE/);assert.equal(f.instances.length,0);
 }
 const f=fakePool(),r=await createProductionCommunityRuntime({config:cfg,Pool:f.Pool,createClient,fetchImpl:async()=>Response.json(settings)});try{assert.equal(r.accountManagement,true);assert.equal(f.instances.length,4);}finally{await r.close();}
});

test('Beta onboarding configuration is explicit, both providers only and excludes deferred scopes',()=>{
 const root=join(tmpdir(),'erafield-beta-config-fixture');
 const v={schema:'erafield-production-deployment/5',origin,mode:'community-read',publishableKey:'sb_publishable_fixture',storage:{publicRoot:join(root,'public'),privateRoot:join(root,'private'),publicMaxBytes:1000,privateMaxBytes:1000,maxObjects:10},admission:null,authProviders:['email','google','discord'],accountManagement:true,staffModeration:false,savedScenarios:true,socialOnboarding:true};
 assert.equal(parseProductionDeployment(v).socialOnboarding,true);
 for(const patch of [{socialOnboarding:false},{authProviders:['email','google']},{staffModeration:true},{schema:'erafield-production-deployment/6',sessionControl:true}])assert.throws(()=>parseProductionDeployment({...v,...patch}));
});

test('controlled Beta onboarding mounts Workshop read and account routes but never deferred cloud HTTP routes',async()=>{
 const root=await mkdtemp(join(tmpdir(),'erafield-prod-beta-qa-')),publicRoot=join(root,'public'),privateRoot=join(root,'private');
 await mkdir(publicRoot);await mkdir(privateRoot);const storage={publicRoot,privateRoot,publicMaxBytes:1_000_000,privateMaxBytes:1_000_000,maxObjects:10},f=fakePool();
 try{
 const cfg={...config('community-read',storage),accountManagement:true,savedScenarios:true,socialOnboarding:true,authProviders:['email','google','discord'],passwords:Object.fromEntries(productionRoles('community-read',true,false).map((k,i)=>[k,'fixture-'+String(i).repeat(40)]))};
 const r=await createProductionCommunityRuntime({config:cfg,Pool:f.Pool,createClient,fetchImpl:async()=>Response.json({...issuerSettings,disable_signup:false,external:{...issuerSettings.external,google:true,discord:true}})});
 try{assert.equal((await r.handle(req('/v1/me/cloud/saves'))).status,404);assert.equal((await r.handle(req('/v1/me/cloud/revisions/'+randomUUID()+'/package'))).status,404);assert.equal((await r.handle(req('/v1/me/profile'))).status,200);}finally{await r.close();}
 }finally{await rm(root,{recursive:true,force:true});}
});
test('ordinary Workshop production composition mounts writer without a review authority or dependency pool',async()=>{
 const root=await mkdtemp(join(tmpdir(),'erafield-ordinary-runtime-')),publicRoot=join(root,'public'),privateRoot=join(root,'private');
 await mkdir(publicRoot,{mode:0o700});await mkdir(privateRoot,{mode:0o700});
 const storage={publicRoot,privateRoot,publicMaxBytes:1_000_000,privateMaxBytes:1_000_000,maxObjects:10},f=fakePool();
 const cfg={...config('community-full',storage),accountManagement:true,savedScenarios:true,socialOnboarding:true,ordinaryWorkshop:true,authProviders:['email','google','discord'],passwords:Object.fromEntries(productionRoles('community-full',true,false,false,false,true).map((k,i)=>[k,'fixture-'+String(i).repeat(40)]))};
 try{
  const r=await createProductionCommunityRuntime({config:cfg,Pool:f.Pool,createClient,fetchImpl:async()=>Response.json({...issuerSettings,disable_signup:false,external:{...issuerSettings.external,google:true,discord:true}})});
  try{
   assert.equal(typeof r.contentWriter,'function');assert.equal(r.workshopEvidence,null);assert.equal(r.workshopPublicStats,null);
   assert.equal(f.instances.length,8);assert.ok(f.instances.some(p=>p.options.application_name==='erafield_production_writer'));assert.ok(!f.instances.some(p=>p.options.application_name==='erafield_production_dependency'));
   assert.equal((await r.handle(req('/v1/workshop'))).status,200);
   assert.equal((await r.contentWriter(new Request(origin+'/v1/workshop/publications/reserve',{method:'POST'}))).status,401);
   assert.equal((await r.handle(req('/v1/me/cloud/saves'))).status,404);
  }finally{await r.close();}
  assert.ok(f.instances.every(p=>p.closed));
 }finally{await rm(root,{recursive:true,force:true});}
});
