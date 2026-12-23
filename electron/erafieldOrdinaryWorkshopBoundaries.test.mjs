import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {createHash,randomUUID} from 'node:crypto';
import {readConnectedAdmission} from './erafieldConnectedDesktopEntry.mjs';
import {createConnectedRequestClassifier} from './erafieldConnectedMainGuard.mjs';
import {createOrdinaryWorkshopHost,serveOrdinaryWorkshop,validFlagSubmission} from './erafieldOrdinaryWorkshopLane.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex'),h='a'.repeat(64),epoch='b'.repeat(32),id=randomUUID(),version=randomUUID(),owner=randomUUID();
test('explicit ordinary desktop admission is independent of /10 and forbids cloud and staff',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ef-ordinary-admission-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file=path.join(dir,'admission.json'),r={schema:'erafield-connected-desktop-admission/11',status:'approved-connected-alpha',mode:'workshop-ordinary',origin:'https://api.erafield.net',publishableKey:'sb_publishable_fixture',reviewedBy:'Synthetic parser fixture',hostEvidenceSha256:h,geographyEvidenceSha256:h,runtimeReceiptSha256:h,runtimeInventorySha256:h,contentPolicySha256:null,catalogueReviewSha256:h,ordinaryWorkshopEvidenceSha256:h,accountLifecycle:{productionAccounts:true,recoveryEnabled:false,socialProviders:['google','discord'],challengeEvidenceSha256:h,providerEvidenceSha256:h,accountManagement:true,rememberedSession:true},communityLifecycle:{workshopLifecycle:true,staffModeration:false,evidenceSha256:h,savedScenarios:true,cloudEnabled:false}};
 const parse=x=>{const b=JSON.stringify(x);fs.writeFileSync(file,b);return readConnectedAdmission({file,expectedSha256:hash(b)});};
 assert.equal(parse(r).mode,'workshop-ordinary');
 for(const bad of [{...r,mode:'community-read'},{...r,schema:'erafield-connected-desktop-admission/10',mode:'community-read'},{...r,ordinaryWorkshopEvidenceSha256:null},{...r,contentPolicySha256:h},{...r,communityLifecycle:{...r.communityLifecycle,cloudEnabled:true}},{...r,communityLifecycle:{...r.communityLifecycle,staffModeration:true}}])assert.throws(()=>parse(bad));
 const {ordinaryWorkshopEvidenceSha256,...legacy}=r;assert.equal(parse({...legacy,schema:'erafield-connected-desktop-admission/10',mode:'community-read'}).mode,'community-read');
});
test('ordinary classifier permits exact guest JSON/ZIP, rejects credential/nonce/cloud and oversized upload',()=>{
 const p='/v1/workshop/'+id+'/versions/'+version+'/package',u='/v1/workshop/publications/'+id+'/package',cloud='/v1/me/cloud/saves';
 const classify=createConnectedRequestClassifier({mode:'workshop-ordinary',publishableKey:'sb_publishable_fixture',productionAccounts:true,accountManagement:true,lifecycleRoute:()=>null,contentReadRoute:x=>x===p?{workshop:true,binary:true,private:false,media:'application/zip'}:x===cloud?{private:true,binary:false}:null,contentWriteRoute:x=>x===u?{kind:'workshop',op:'upload',method:'PUT',limit:50000000,media:'application/zip'}:null});
 const opt=(method,headers)=>({method,agent:false,family:4,autoSelectFamily:false,servername:'api.erafield.net',rejectUnauthorized:true,minVersion:'TLSv1.2',maxHeaderSize:16384,lookup(){},signal:new AbortController().signal,headers:{'accept-encoding':'identity','cache-control':'no-store',...headers}});
 const call=(p,m,h)=>classify(new URL('https://api.erafield.net'+p),opt(m,h),true);
 for(const accept of ['application/json','application/zip'])assert.equal(call(p,'GET',{accept}),'community-content-read');
 for(const headers of [{authorization:'Bearer a.b.c'},{'x-erafield-workshop-nonce':h},{accept:'text/html'}])assert.equal(call(p,'GET',{accept:'application/json',...headers}),'deny');
 assert.equal(call(cloud,'GET',{accept:'application/json',authorization:'Bearer a.b.c'}),'deny');
 const headers={accept:'application/json',authorization:'Bearer a.b.c','content-type':'application/json','content-length':'10'};assert.equal(call(u,'PUT',headers),'community-content-write');assert.equal(call(u,'PUT',{...headers,'content-length':'50000001'}),'deny');
});
test('native transfer fences owner, hash, and concurrent operation',async t=>{
 const bytes=Buffer.from('fixture'),target={scenarioId:id,versionId:version,packageBytes:bytes.length,sha256:hash(bytes),mediaType:'application/json'},host=createOrdinaryWorkshopHost({ownerEpoch:epoch,assertCurrent:()=>true}),transfer=host.transfer();let release;const gate=new Promise(r=>release=r);
 const content={async stageWorkshop(){await gate;return {phase:'verified_archive',handle:1};},takeArchive:()=>({bytes,receipt:{sha256:hash(bytes)}}),listOperations:async()=>({phase:'available',operations:[]}),stageUpload:async()=>assert.fail(),reserve:async()=>assert.fail(),upload:async()=>assert.fail(),reconcile:async()=>assert.fail(),checkAttempt:async()=>assert.fail()};
 const worker=serveOrdinaryWorkshop({port:transfer.port,ownerEpoch:epoch,content,getAccountState:()=>({phase:'signed_out'}),assertCustody:()=>true,canWrite:()=>true});t.after(()=>{host.dispose();worker.dispose();});
 assert.equal((await host.list(owner,()=>true)).phase,'sign_in_required');assert.equal((await host.fetch({...target,path:'x'},()=>true)).phase,'invalid_input');
 const pending=host.fetch(target,()=>true);assert.equal((await host.fetch(target,()=>true)).phase,'busy');release();const result=await pending;assert.equal(result.phase,'verified_bytes');assert.deepEqual(result.bytes,bytes);
 assert.equal((await host.fetch({...target,sha256:h},()=>true)).phase,'selection_changed');
});

import {contentReadRoute} from '../community-services/api/contentReadRoutes.mjs';
import {contentWriteRoute} from '../community-services/api/contentWriteRoutes.mjs';
test('only the portable desktop may reach the exact account backup routes',()=>{
 const opt=(method,headers)=>({method,agent:false,family:4,autoSelectFamily:false,servername:'api.erafield.net',rejectUnauthorized:true,minVersion:'TLSv1.2',maxHeaderSize:16384,lookup(){},signal:new AbortController().signal,headers:{'accept-encoding':'identity','cache-control':'no-store',...headers}});
 const classify=portableSaves=>createConnectedRequestClassifier({mode:'workshop-ordinary',publishableKey:'sb_publishable_fixture',
  productionAccounts:true,accountManagement:true,lifecycleRoute:()=>null,portableSaves,contentReadRoute,contentWriteRoute});
 const list='/v1/me/cloud/portable',item=list+'/'+id;
 const auth={authorization:'Bearer a.b.c',accept:'application/json'},upload={...auth,'content-length':'100','content-type':'application/zip'};
 const call=(path,method,headers,enabled=true)=>classify(enabled)(new URL('https://api.erafield.net'+path),opt(method,headers),true);
 const flag='/v1/flags/publish',json={...upload,'content-type':'application/json'};
 const activity='/v1/flags/activity';
 assert.equal(call(activity,'POST',json),'community-content-write');
 assert.equal(call(activity,'GET',auth),'deny');
 assert.equal(call(activity,'POST',json,false),'deny');
 assert.equal(call(activity,'POST',{...json,'content-length':'513'}),'deny');
 assert.equal(call(activity+'/extra','POST',json),'deny');
 const rate={flagId:randomUUID(),action:'rate',rating:5};
 assert.ok(validFlagSubmission(rate));
 const pack={action:'publish-pack',packId:randomUUID(),title:'Baltic flags',flagIds:[rate.flagId]};
 for(const op of [pack,{action:'withdraw',flagId:rate.flagId},{action:'withdraw-pack',packId:pack.packId}]){
  assert.ok(validFlagSubmission(op));
  assert.equal(validFlagSubmission({...op,ownerId:randomUUID()}),false);
 }
 for(const flagIds of [[],[rate.flagId,rate.flagId],['bad'],Array.from({length:129},()=>randomUUID())]){
  assert.equal(validFlagSubmission({...pack,flagIds}),false);
 }
 assert.ok(validFlagSubmission({...rate,action:'save',rating:null}));
 for(const patch of [{rating:6},{rating:1.2},{action:'save'},{rating:null},{flagId:'other'},{ownerId:randomUUID()}]){
  assert.equal(validFlagSubmission({...rate,...patch}),false);
 }
 assert.equal(call(flag,'POST',json),'community-content-write');
 assert.equal(call(flag,'POST',json,false),'deny');
 assert.equal(call(flag,'POST',upload),'deny');
 assert.equal(call(flag,'POST',{...json,'content-length':'2690001'}),'deny');
 assert.equal(call(flag,'GET',auth),'deny');
 assert.equal(call(list,'GET',auth),'community-content-read');
 assert.equal(call(item,'GET',{...auth,accept:'application/zip'}),'community-content-read');
 assert.equal(call(item,'PUT',upload),'community-content-write');
 assert.equal(call(list,'GET',auth,false),'deny');
 assert.equal(call(item,'PUT',upload,false),'deny');
 assert.equal(call(list,'GET',{accept:'application/json'}),'deny');
 assert.equal(call('/v1/me/cloud/saves','GET',auth),'deny');
 assert.equal(call(item,'PUT',{...upload,'content-length':'50000001'}),'deny');
});

import {installOrdinaryWorkshopBridge,ordinaryChannels} from './erafieldOrdinaryWorkshopBridge.mjs';
import {EventEmitter} from 'node:events';
import {fixturePng} from '../community-services/tests/publicContentFixture.mjs';
test('only confirmed original flags from the verified main frame reach the matching worker',async t=>{
 const host=createOrdinaryWorkshopHost({ownerEpoch:epoch,assertCurrent:()=>true});
 let state={phase:'verified',account:{accountId:owner,emailVerified:true,profileComplete:true}},answer=0,calls=0;
 const getState=()=>state,unexpected=()=>assert.fail();
 const content={stageWorkshop:unexpected,takeArchive:unexpected,stageUpload:unexpected,listOperations:unexpected,
  reserve:unexpected,upload:unexpected,reconcile:unexpected,checkAttempt:unexpected,async publishFlag({ownerId,submission}){
   assert.equal(ownerId,owner);assert.deepEqual(submission,expected);calls++;return {phase:'committed'};
  }};
 const worker=serveOrdinaryWorkshop({port:host.transfer().port,ownerEpoch:epoch,content,getAccountState:getState,assertCustody:()=>true,canWrite:()=>true});
 const handlers=new Map(),wc=Object.assign(new EventEmitter(),{mainFrame:{url:'http://127.0.0.1:4180/'},isDestroyed:()=>false});
 const bridge=installOrdinaryWorkshopBridge({ipcMain:{handle:(k,v)=>handlers.set(k,v),removeHandler:k=>handlers.delete(k)},webContents:wc,
  dialog:{showMessageBox:async()=>({response:answer})},accountRuntime:{sessionClient:{getState},subscribeSessionChange:()=>()=>{}},
  workshop:{...host,capture:unexpected,install:unexpected},readFile:unexpected,decodeFile:unexpected,normalizeMetadata:unexpected});
 t.after(()=>{bridge.dispose();host.dispose();worker.dispose();});
 const payload={requestId:id,subjectId:version,title:'Test',classification:'fictional',flagType:'other',context:{usage:'other',description:'Fixture',countries:[{key:'iso-lv',name:'Latvia'}],aliases:[],ideologies:[]},governmentKey:null,
  validFromYear:null,validToYear:null,tags:['test','blue','star'],attribution:'QA',sourceReference:'Original work',
  licenseReference:'CC BY 4.0',imageBase64:fixturePng().toString('base64'),rightsAcknowledged:true};
 let expected=payload;
 const send=(extra={},frame=wc.mainFrame)=>handlers.get(ordinaryChannels.flag)({sender:wc,senderFrame:frame},{...payload,...extra});
 assert.equal((await send({},{})).phase,'unavailable');
 assert.equal((await send({ownerId:owner})).phase,'invalid_input');
 assert.equal((await send({rightsAcknowledged:false})).phase,'invalid_input');
 assert.equal((await send()).phase,'cancelled');
 assert.equal(calls,0);
 answer=1;
 assert.equal((await send()).phase,'committed');
 assert.equal((await send({replaces:'bad'})).phase,'invalid_input');
 expected={...payload,replaces:randomUUID()};
 assert.equal((await send({replaces:expected.replaces})).phase,'committed');
 expected={action:'withdraw',flagId:expected.replaces};
 assert.equal((await handlers.get(ordinaryChannels.flag)({sender:wc,senderFrame:wc.mainFrame},expected)).phase,'committed');
 state={phase:'signed_out'};
 assert.equal((await send()).phase,'sign_in_required');
 assert.equal(calls,3);
});
