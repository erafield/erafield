import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,createHash,sign,randomUUID} from 'node:crypto';
import {createVerifiedAdmission,isVerifiedAdmission,admissionSubject} from '../api/verifiedAdmission.mjs';
const hash=v=>createHash('sha256').update(v).digest('hex');
const h='a'.repeat(64),now=1700000000;
const roles={'workshop-technical':['fullTechnicalValidationVerified','nativeImportVerified'],'workshop-policy':['creatorAttestationVerified','rightsVerified'],'cloud-technical':['nativeProjectionVerified','nativeImportVerified'],'cloud-privacy':['credentialExclusionVerified']};
function fixture(kind){
 const bytes=Buffer.from('isolated test bytes'),ownerId=randomUUID(),scenarioId=randomUUID(),requestId=randomUUID(),nativeSourceId=randomUUID();
 if(kind==='workshop'){
 const reservation={requestId,scenarioId,expectedVersionId:null,title:'Test',sha256:hash(bytes),bytes:bytes.length,categories:['historical'],tags:[],profileId:randomUUID(),localScenarioId:'test-scenario',nativeSourceId,reviewId:randomUUID(),localProjectionSha256:h,licenseDeclarationSha256:h,licenseNoticeSha256:h,submissionEvidenceSha256:h,ownerId,reservationId:randomUUID(),versionId:randomUUID(),kind:'new',finalized:false,live:true,cancelled:false,visibility:'draft',currentVersionId:null};
 return {bytes,reservation,binding:{ownerId,reservationId:reservation.reservationId,scenarioId,versionId:reservation.versionId,nativeSourceId,packageSha256:reservation.sha256,packageBytes:bytes.length,readinessSha256:h,planSha256:h}};
 }
 const reservation={requestId,campaignId:randomUUID(),baseRevisionId:null,saveSha256:hash(bytes),saveBytes:bytes.length,saveSchemaVersion:1,gameVersion:'1',dependencyKind:'workshop',scenarioId,scenarioVersionId:randomUUID(),ownerId,revisionId:randomUUID(),expiresAt:now+60,live:true,available:true,outcome:null};
 const technical={schema:'synthetic-technical-fixture',structure:{status:'partial'}};
 return {bytes,reservation,technical,binding:{ownerId,campaignId:reservation.campaignId,revisionId:reservation.revisionId,requestId,saveSha256:reservation.saveSha256,saveBytes:bytes.length,technicalSha256:hash(JSON.stringify(technical))}};
}
function setup(change=()=>{},clock=()=>now){
 const authorities={},keys={},calls=[];
 for(const role of Object.keys(roles)){
 const {publicKey,privateKey}=generateKeyPairSync('ed25519');
 authorities[role]={spkiPem:publicKey.export({type:'spki',format:'pem'}),sha256:hash(publicKey.export({type:'spki',format:'der'})),validatorSha256:hash(role)};keys[role]=privateKey;
 }
 const opts={runtimeProfile:{},paths:new Map(),policyProfile:{},expectedPolicyProfileSha256:h,permanentHoldProfile:{},authorities,clock,readEvidence:async input=>{
 const {role,subjectSha256}=input;calls.push(role);
 const evidence=Buffer.from('test evidence '+role);
 const s={schema:'erafield-independent-admission/1',role,subjectSha256,validatorSha256:authorities[role].validatorSha256,evidenceSha256:hash(evidence),issuedEpoch:now-1,expiresEpoch:now+10,predicates:Object.fromEntries(roles[role].map(k=>[k,true]))};
 const modified={s,evidence,key:keys[role],input};change(modified);
 const statement=Buffer.from(JSON.stringify(s)),signature=sign(null,statement,modified.key);
 return {statement,signature,evidence:modified.evidence,...modified.extra};
 }};
 return {opts,calls,admission:createVerifiedAdmission(opts)};
}
test('both independent workshop receipts bind the exact reservation and bytes',async()=>{
 const {admission,calls}=setup(),input=fixture('workshop'),r=await admission.assess(input);
 assert.equal(isVerifiedAdmission(admission),true);assert.equal(isVerifiedAdmission({...admission}),false);
 assert.deepEqual(calls,['workshop-technical','workshop-policy']);assert.equal(r.nativeImportVerified,true);assert.equal(r.rightsVerified,true);assert.equal(r.reservationId,input.reservation.reservationId);assert.match(r.validationEvidenceSha256,/^[a-f0-9]{64}$/);
});
test('cloud privacy and native verification are separately required',async()=>{
 const {admission,calls}=setup(),input=fixture('cloud'),r=await admission.assessCloud(input);
 assert.deepEqual(calls,['cloud-technical','cloud-privacy']);assert.equal(r.credentialExclusionVerified,true);assert.equal(r.nativeProjectionVerified,true);assert.equal(r.revisionId,input.reservation.revisionId);
});
for(const [name,mutate] of [
 ['wrong reservation',x=>{x.s.subjectSha256=h;}],['wrong closure',x=>{x.s.validatorSha256=h;}],['modified evidence',x=>{x.evidence=Buffer.from('other');}],['false predicate',x=>{x.s.predicates.nativeImportVerified=false;}],['expired',x=>{x.s.expiresEpoch=now;}],['excess TTL',x=>{x.s.expiresEpoch=now+301;}],['future issuance',x=>{x.s.issuedEpoch=now+1;}],['unexpected envelope field',x=>{x.extra={extra:true};}],['wrong signer',x=>{x.key=generateKeyPairSync('ed25519').privateKey;}],['oversized evidence',x=>{x.evidence=Buffer.alloc(1000001);}]]){
 test('reject '+name,async()=>assert.rejects(setup(mutate).admission.assess(fixture('workshop')),/ADMISSION_EVIDENCE_UNVERIFIED/));
}
test('receipt that expires while second lane runs is rejected',async()=>{
 let time=now;const {admission}=setup(x=>{if(x.input.role==='workshop-policy')time=now+11;},()=>time);
 await assert.rejects(admission.assess(fixture('workshop')),/ADMISSION_EVIDENCE_UNVERIFIED/);
});
test('role key reuse fails closed',()=>{
 const {opts}=setup();opts.authorities['cloud-privacy']=opts.authorities['cloud-technical'];assert.throws(()=>createVerifiedAdmission(opts),/ADMISSION_EVIDENCE_UNVERIFIED/);
});
test('changed bytes rejected before adapter invocation',async()=>{
 const {admission,calls}=setup(),input=fixture('cloud');input.bytes[0]^=1;await assert.rejects(admission.assessCloud(input),/ADMISSION_EVIDENCE_UNVERIFIED/);assert.deepEqual(calls,[]);
});
test('source metadata participates in the subject, not merely package hash',()=>{
 const input=fixture('workshop'),a=admissionSubject('workshop',input);input.reservation.title='Different';const b=admissionSubject('workshop',input);assert.notDeepEqual(a,b);
});

import {createAdmissionEvidenceStore} from '../contracts/admissionEvidenceStore.mjs';
import {isDurableVerifiedAdmission} from '../api/verifiedAdmission.mjs';
import {mkdtemp,rm,readFile,writeFile,rename} from 'node:fs/promises';
import {workshopBindingMaterial,cloudBindingMaterial,inspectAdmissionBindingRecord} from '../api/admissionBinding.mjs';
import {tmpdir} from 'node:os';
import path from 'node:path';
test('exact verified receipt bytes retained before assessment, including both independent cloud lanes',async t=>{
 const root=await mkdtemp(path.join(tmpdir(),'erafield-admission-pair-'));
 const store=await createAdmissionEvidenceStore({root});
 t.after(async()=>{await store.close();await rm(root,{recursive:true,force:true});});
 const {opts,admission:fixtureOnly}=setup();
 assert.equal(isDurableVerifiedAdmission(fixtureOnly),false);
 const a=createVerifiedAdmission({...opts,evidenceStore:store});
 assert.equal(isDurableVerifiedAdmission(a,store),process.platform==='linux');
 assert.equal(isDurableVerifiedAdmission(a,{}),false);
 const workshop=fixture('workshop'),result=await a.assess(workshop);
 const first=await store.read(result.validationEvidenceSha256),second=await store.read(result.policyEvidenceSha256);
 assert.equal(JSON.parse(Buffer.from(first.statement,'base64')).role,'workshop-technical');
 assert.equal(JSON.parse(Buffer.from(second.statement,'base64')).role,'workshop-policy');
 const wm=workshopBindingMaterial(workshop.reservation,workshop.binding,result,h);
 for(const material of [wm.validation,wm.policy]){const digest=hash(JSON.stringify(material)),record=await store.read(digest);assert.equal(record.bindingSha256,digest);assert.deepEqual(JSON.parse(record.bindingJson),material);assert.equal(record.technicalReceiptSha256,result.validationEvidenceSha256);assert.equal(record.secondaryReceiptSha256,result.policyEvidenceSha256);}
 const cloud=fixture('cloud'),cloudProof=await a.assessCloud(cloud),cm=cloudBindingMaterial(cloud.reservation,cloud.technical,cloudProof),cd=hash(JSON.stringify(cm)),record=await store.read(cd);
 assert.deepEqual(JSON.parse(record.bindingJson),cm);assert.equal(hash(JSON.stringify({technical:record.technicalReceiptSha256,privacy:record.secondaryReceiptSha256})),cloudProof.validationEvidenceSha256);
 assert.equal(store.stats().records,7);
});
test('failed custody cannot return an admission, even after valid signatures',async t=>{
 const root=await mkdtemp(path.join(tmpdir(),'erafield-admission-capacity-'));
 const store=await createAdmissionEvidenceStore({root,maxRecords:1});
 t.after(async()=>{await store.close();await rm(root,{recursive:true,force:true});});
 const {opts}=setup(),a=createVerifiedAdmission({...opts,evidenceStore:store});
 await assert.rejects(a.assess(fixture('workshop')),/ADMISSION_EVIDENCE_CUSTODY_FAILED/);
 assert.equal(store.stats().records,1); // retained orphan is not admission
});
test('abort interrupts caller but keeps capacity fenced until the adapter actually settles',async()=>{
 const {opts}=setup();let finish,started,entered=new Promise(r=>started=r);
 const wait=new Promise(r=>finish=r),real=opts.readEvidence;
 let blocked=true;
 const a=createVerifiedAdmission({...opts,readEvidence:async x=>{if(blocked){started(x.signal);await wait;}return real(x);}});
 const controller=new AbortController(),input=fixture('workshop');
 const pending=a.assess({...input,signal:controller.signal});
 const signal=await entered;controller.abort();
 await assert.rejects(pending,/ADMISSION_EVIDENCE_UNVERIFIED/);assert.equal(signal.aborted,true);
 await assert.rejects(a.assess(input),/ADMISSION_EVIDENCE_UNVERIFIED/);
 blocked=false;finish();await new Promise(r=>setImmediate(r));
 assert.equal((await a.assess(input)).nativeImportVerified,true);
});
test('deadline fails closed when adapter ignores cancellation; no second lane issued',async()=>{
 const {opts,calls}=setup();let finish,signal;
 const wait=new Promise(r=>finish=r),real=opts.readEvidence;
 const a=createVerifiedAdmission({...opts,deadlineMs:10,readEvidence:async x=>{signal=x.signal;await wait;return real(x);}});
 const keep=setInterval(()=>{},100);
 try{await assert.rejects(a.assessCloud(fixture('cloud')),/ADMISSION_EVIDENCE_UNVERIFIED/);assert.equal(signal.aborted,true);assert.equal(calls.length,0);await assert.rejects(a.assessCloud(fixture('cloud')),/ADMISSION_EVIDENCE_UNVERIFIED/);}
 finally{clearInterval(keep);finish();await new Promise(r=>setImmediate(r));}
 assert.deepEqual(calls,['cloud-technical']);
});

test('audit binding survives reopen, cannot substitute receipt lane or subject, missing receipt blocks startup',async t=>{
 const root=await mkdtemp(path.join(tmpdir(),'erafield-admission-index-'));let store=await createAdmissionEvidenceStore({root});
 t.after(async()=>{await store?.close().catch(()=>{});await rm(root,{recursive:true,force:true});});
 const {opts}=setup(),a=createVerifiedAdmission({...opts,evidenceStore:store}),input=fixture('cloud'),p=await a.assessCloud(input);
 const material=cloudBindingMaterial(input.reservation,input.technical,p),id=hash(JSON.stringify(material)),r=await store.read(id);
 assert.equal(inspectAdmissionBindingRecord(r).subjectSha256,hash(r.subjectJson));
 await assert.rejects(async()=>store.retainBinding({...r,secondaryReceiptSha256:r.technicalReceiptSha256}));
 await assert.rejects(async()=>store.retainBinding({...r,subjectJson:r.subjectJson.replace(input.reservation.ownerId,randomUUID())}));
 const altered={...material,proof:{...material.proof,credentialExclusionVerified:false}},bindingJson=JSON.stringify(altered);
 await assert.rejects(async()=>store.retainBinding({...r,bindingJson,bindingSha256:hash(bindingJson)}));
 // Reopen exact records and verify both independent signatures again.
 await store.close();store=await createAdmissionEvidenceStore({root});assert.deepEqual(await store.read(id),r);
 const receiptFile=path.join(root,r.secondaryReceiptSha256+'.json'),saved=await readFile(receiptFile);
 await store.close();await rename(receiptFile,receiptFile+'.missing');
 await assert.rejects(createAdmissionEvidenceStore({root}));await rename(receiptFile+'.missing',receiptFile);
 await writeFile(receiptFile,Buffer.from('{"schema":"tampered"}'));await assert.rejects(createAdmissionEvidenceStore({root}));
 await writeFile(receiptFile,saved);store=await createAdmissionEvidenceStore({root});assert.deepEqual(await store.read(id),r);
});
test('admission must retain exact SQL digest index, not just signatures, and bind actual technical preimage',async t=>{
 const root=await mkdtemp(path.join(tmpdir(),'erafield-admission-index-capacity-')),store=await createAdmissionEvidenceStore({root,maxRecords:2});
 t.after(async()=>{await store.close();await rm(root,{recursive:true,force:true});});
 const {opts,calls}=setup(),a=createVerifiedAdmission({...opts,evidenceStore:store}),input=fixture('cloud');
 await assert.rejects(a.assessCloud({...input,technical:{changed:true}}),/ADMISSION_EVIDENCE_UNVERIFIED/);assert.equal(calls.length,0);
 await assert.rejects(a.assessCloud(input),/ADMISSION_EVIDENCE_CUSTODY_FAILED/);assert.equal(store.stats().records,2);
});
