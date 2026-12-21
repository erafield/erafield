import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {createHash,randomUUID} from 'node:crypto';
import {readConnectedAdmission} from './erafieldConnectedDesktopEntry.mjs';
import {createConnectedRequestClassifier} from './erafieldConnectedMainGuard.mjs';
import {createOrdinaryWorkshopHost,serveOrdinaryWorkshop} from './erafieldOrdinaryWorkshopLane.mjs';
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
 assert.equal(call(list,'GET',auth),'community-content-read');
 assert.equal(call(item,'GET',{...auth,accept:'application/zip'}),'community-content-read');
 assert.equal(call(item,'PUT',upload),'community-content-write');
 assert.equal(call(list,'GET',auth,false),'deny');
 assert.equal(call(item,'PUT',upload,false),'deny');
 assert.equal(call(list,'GET',{accept:'application/json'}),'deny');
 assert.equal(call('/v1/me/cloud/saves','GET',auth),'deny');
 assert.equal(call(item,'PUT',{...upload,'content-length':'50000001'}),'deny');
});
