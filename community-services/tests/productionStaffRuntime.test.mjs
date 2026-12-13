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
const origin='https://api.erafield.net',issuer='https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1',route='/v1/staff/moderation',token='fixture.signed.token';
const page={operation:'page',kind:'review',afterId:null,limit:25};
function exchange(ingress,{url=route,method='POST',auth=true,body=JSON.stringify(page),length,media='application/json'}={}){
 const b=Buffer.from(body),headers=['Host','api.erafield.net',...(auth?['Authorization','Bearer '+token]:[]),'Content-Type',media,'Content-Length',String(length??b.length)];
 const req=Object.assign(Readable.from([b],{objectMode:false}),{url,method,rawHeaders:headers,socket:{encrypted:true,remoteAddress:'203.0.113.1'},httpVersion:'1.1',complete:true});
 const res=Object.assign(new EventEmitter(),{destroyed:false,writableEnded:false,headersSent:false,writableFinished:false,writeHead(status,headers){this.status=status;this.headers=headers;this.headersSent=true;},end(body){this.body=body;this.writableEnded=true;this.writableFinished=true;this.emit('finish');}});
 return ingress(req,res).then(()=>res);
}
test('staff ingress is default-off, explicit v4 route only, bounded bodies and nontrivial page response',async()=>{
 let calls=0;
 const handle=async r=>{calls++;assert.equal(new URL(r.url).pathname,route);assert.equal(r.headers.get('authorization'),'Bearer '+token);assert.deepEqual(await r.json(),page);return Response.json({items:['a'.repeat(10000)]},{headers:{'Cache-Control':'no-store'}});};
 const off=createAlphaNodeReadIngress({origin,handle,production:true,accountManagement:true,contentRead:true});
 assert.equal((await exchange(off)).status,404);assert.equal(calls,0);
 assert.throws(()=>createAlphaNodeReadIngress({origin,handle,production:true,staffModeration:true}),/INVALID_ALPHA_INGRESS/);
 const on=createAlphaNodeReadIngress({origin,handle,production:true,accountManagement:true,contentRead:true,staffModeration:true});
 assert.equal((await exchange(on)).status,200);assert.equal(calls,1);
 for(const [opt,code] of [[{auth:false},401],[{length:8193},413],[{media:'text/plain'},415],[{url:route+'?actorId=x'},400],[{method:'GET'},405]])assert.equal((await exchange(on,opt)).status,code);
 assert.equal(calls,1);
});
test('v4 selects one separate staff pool; legacy and accounts modes cannot activate it',async()=>{
 const root=await mkdtemp(join(tmpdir(),'erafield-staff-runtime-')),publicRoot=join(root,'public'),privateRoot=join(root,'private');
 await mkdir(publicRoot);await mkdir(privateRoot);
 const storage={publicRoot,privateRoot,publicMaxBytes:1_000_000,privateMaxBytes:1_000_000,maxObjects:10};
 const v={schema:'erafield-production-deployment/4',origin,mode:'community-read',publishableKey:'sb_publishable_fixture',storage,admission:null,authProviders:['email'],accountManagement:true,staffModeration:true};
 const parsed=parseProductionDeployment(v);assert.deepEqual(parsed.roles,['catalogue','session','profile','account','social','delivery','cloud','staff']);
 assert.throws(()=>parseProductionDeployment({...v,schema:'erafield-production-deployment/3'}));assert.throws(()=>parseProductionDeployment({...v,staffModeration:false}));assert.throws(()=>parseProductionDeployment({...v,mode:'accounts',storage:null}));
 assert.equal(productionRoles('community-read',true).includes('staff'),false);
 const ca=await readFile(new URL('../qa-fixtures/alpha-postgres-ca.pem',import.meta.url),'utf8'),subject=randomUUID(),sessionId=randomUUID(),accountId=randomUUID(),reportId=randomUUID(),scenarioId=randomUUID(),versionId=randomUUID(),revisionId=randomUUID();
 const pools=[];
 class Pool{
 constructor(options){this.options=options;pools.push(this);}
 on(){}async end(){this.closed=true;}
 async connect(){const self=this;return {release(){},async query(sql,args=[]){
 if(sql.trimStart().startsWith('WITH r AS')){if(self.options.user.startsWith('erafield_staff_login.'))assert.equal(args[2],'erafield_staff_bridge');return {rows:[{ok:true}]};}
 if(sql.startsWith('SELECT * FROM erafield_session_bridge.read_current_binding'))return {rows:[{issuer,subject,sessionId,accountId,governanceRevision:'1',sessionCurrent:true,emailVerified:true,profileComplete:true,mfaCurrent:true}]};
 if(sql.startsWith('SELECT erafield_staff_bridge.report_page')){assert.ok(self.options.user.startsWith('erafield_staff_login.'));assert.equal(args[3],accountId);assert.equal(args[4],'1');assert.equal(args[5],true);return {rows:[{result:[{reportId,scenarioId,versionId,revisionId,reviewBody:'fixture review',category:'content',explanation:'fixture report',createdAt:'2026-12-13T00:00:00Z'}]}]};}
 if(sql==='SELECT 1')return {rows:[{}]};
 if(/^BEGIN|^SET LOCAL|^SET TRANSACTION|^ROLLBACK|^COMMIT/.test(sql))return {rows:[],command:sql.split(' ')[0]};
 throw Error('UNEXPECTED_TEST_SQL');
 }};}
 }
 const createClient=()=>({auth:{async getClaims(){const n=Math.floor(Date.now()/1000);return {data:{claims:{iss:issuer,aud:'authenticated',role:'authenticated',is_anonymous:false,sub:subject,session_id:sessionId,aal:'aal2',iat:n-1,exp:n+300}}};}}});
 const fetchImpl=async r=>{assert.equal(r.url,issuer+'/settings');return Response.json({external:{email:true,google:false,discord:false,anonymous_users:false,phone:false},disable_signup:true,mailer_autoconfirm:false,phone_autoconfirm:false,saml_enabled:false,passkeys_enabled:false});};
 const config={mode:v.mode,authProviders:v.authProviders,accountManagement:true,staffModeration:true,storage,passwords:Object.fromEntries(parsed.roles.map((k,i)=>[k,'fixture-'+String(i).repeat(40)])),ca,publishableKey:v.publishableKey};
 let runtime;
 try{
 runtime=await createProductionCommunityRuntime({config,Pool,createClient,fetchImpl});
 assert.equal(runtime.staffModeration,true);assert.equal(runtime.contentWriter,null);assert.equal(pools.length,8);
 const body=JSON.stringify(page),r=await runtime.handle(new Request(origin+route,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','Content-Length':String(Buffer.byteLength(body))},body}));
 assert.equal(r.status,200);assert.equal((await r.json()).result.items[0].reportId,reportId);
 }finally{await runtime?.close();await rm(root,{recursive:true,force:true});}
 assert.ok(pools.every(p=>p.closed));
});
