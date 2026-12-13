import test from 'node:test';
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {createHash,createPublicKey,generateKeyPairSync,sign,randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseAdmissionAuthorityPolicy,admissionRoles} from '../api/admissionAuthorityPolicy.mjs';
import {encodeIssuerRequest,decodeIssuerRequest,decodeIssuerResponse,requestIssuerReceipt} from '../api/admissionIssuerWire.mjs';
import {createExternalAdmissionTransport,isExternalAdmissionTransport} from '../deploy/externalAdmissionTransport.mjs';
import {createVerifiedAdmission,isProductionVerifiedAdmission,admissionSubject} from '../api/verifiedAdmission.mjs';
import {createAdmissionEvidenceStore,admissionEvidenceRecord,admissionReceiptDigest} from '../contracts/admissionEvidenceStore.mjs';
import {cloudBindingMaterial,workshopBindingMaterial} from '../api/admissionBinding.mjs';
import {inspectScenarioPackagePublicationDependencies} from '../validation/zipEnvelope.mjs';
import {fixtureScenarioZip} from './publicContentFixture.mjs';
const hash=v=>createHash('sha256').update(v).digest('hex'),h='a'.repeat(64),now=()=>Math.floor(Date.now()/1000);
const signal=()=>new AbortController().signal;
function key(role){const {publicKey,privateKey}=generateKeyPairSync('ed25519');return {privateKey,authority:{role,spkiPem:publicKey.export({type:'spki',format:'pem'}),sha256:hash(publicKey.export({type:'spki',format:'der'})),validatorSha256:hash(role)}};}
function policyData(rows,time=now()){
 return {schema:'erafield-admission-authority-policy/1',authorities:rows.map(x=>({...x,notBefore:time-120,notAfter:time+3600,revokedAt:null})),active:Object.fromEntries(rows.map(x=>[x.role,x.sha256])),endpoints:Object.fromEntries(admissionRoles.map(role=>[role,'/run/erafield-issuers/'+role+'.sock']))};
}
const parse=v=>{const b=Buffer.from(JSON.stringify(v));return parseAdmissionAuthorityPolicy(b,hash(b));};
function fixture(kind,bytes=Buffer.from('synthetic archive identity'),license=null){
 const ownerId=randomUUID(),scenarioId=randomUUID(),requestId=randomUUID(),nativeSourceId=randomUUID();
 if(kind==='workshop'){
 const reservation={requestId,scenarioId,expectedVersionId:null,title:'Fixture',sha256:hash(bytes),bytes:bytes.length,categories:['historical'],tags:[],profileId:randomUUID(),localScenarioId:'fixture',nativeSourceId,reviewId:randomUUID(),localProjectionSha256:h,licenseDeclarationSha256:license?.declarationSha256??h,licenseNoticeSha256:license?.noticeSha256??h,submissionEvidenceSha256:h,ownerId,reservationId:randomUUID(),versionId:randomUUID(),kind:'new',finalized:false,live:true,cancelled:false,visibility:'draft',currentVersionId:null};
 return {bytes,reservation,binding:{ownerId,reservationId:reservation.reservationId,scenarioId,versionId:reservation.versionId,nativeSourceId,packageSha256:reservation.sha256,packageBytes:bytes.length,readinessSha256:h,planSha256:h}};
 }
 const reservation={requestId,campaignId:randomUUID(),baseRevisionId:null,saveSha256:hash(bytes),saveBytes:bytes.length,saveSchemaVersion:1,gameVersion:'1',dependencyKind:'workshop',scenarioId,scenarioVersionId:randomUUID(),ownerId,revisionId:randomUUID(),expiresAt:Date.now()+60000,live:true,available:true,outcome:null};
 const technical={schema:'synthetic-technical-fixture',structure:{status:'partial'}};
 return {bytes,reservation,technical,binding:{ownerId,campaignId:reservation.campaignId,revisionId:reservation.revisionId,requestId,saveSha256:reservation.saveSha256,saveBytes:bytes.length,technicalSha256:hash(JSON.stringify(technical))}};
}
function wire(role,input,abort=signal()){const subject=admissionSubject(role.startsWith('workshop')?'workshop':'cloud',input);return {role,subject,subjectSha256:hash(JSON.stringify(subject)),bytes:input.bytes,signal:abort};}
async function proc(t,role,mode='synthetic'){
 const dir=await mkdtemp(path.join(tmpdir(),'erafield-issuer-qa-'));
 const endpoint=process.platform==='win32'?'\\\\.\\pipe\\erafield-issuer-qa-'+randomUUID():path.join(dir,'issuer.sock');
 const env=Object.fromEntries(['SystemRoot','WINDIR','TEMP','TMP'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
 const child=fork(fileURLToPath(new URL('./admissionIssuerProcessFixture.mjs',import.meta.url)),[role,endpoint,mode],{execArgv:[],env,stdio:['ignore','ignore','pipe','ipc']});
 const messages=[];child.on('message',m=>messages.push(m));child.stderr.resume();
 const exited=once(child,'exit');exited.catch(()=>{});
 t.after(async()=>{if(child.exitCode===null&&child.signalCode===null){child.kill();await exited;}await rm(dir,{recursive:true,force:true});});
 async function find(predicate){const until=Date.now()+5000;while(Date.now()<until){const m=messages.find(predicate);if(m)return m;if(child.exitCode!==null)throw Error('fixture child exited '+child.exitCode);await new Promise(r=>setTimeout(r,10));}throw Error('fixture child timeout');}
 const ready=await find(m=>m.kind==='ready');assert.notEqual(ready.pid,process.pid);
 return {endpoint,authority:ready.authority,find,messages,child,pid:ready.pid};
}
const options=(policy,store,readEvidence,clock=now)=>({runtimeProfile:{},paths:new Map(),policyProfile:{},expectedPolicyProfileSha256:h,permanentHoldProfile:{},authorities:policy.activeAuthorities(clock()),authorityPolicy:policy,evidenceStore:store,readEvidence,clock});
test('policy pins exact bytes, independent key identities, role/closure and validity intervals',()=>{
 const rows=admissionRoles.map(r=>key(r).authority),time=now(),v=policyData(rows,time),b=Buffer.from(JSON.stringify(v)),p=parse(v);
 assert.throws(()=>parseAdmissionAuthorityPolicy(b,h));
 const claim={role:rows[0].role,keySha256:rows[0].sha256,validatorSha256:rows[0].validatorSha256,issuedEpoch:time,expiresEpoch:time+60};
 p.assertCurrent(claim,time);assert.equal(p.historicalStatus(claim,time+61).current,false);
 for(const patch of [{keySha256:rows[1].sha256},{validatorSha256:h},{issuedEpoch:time-121},{expiresEpoch:time+301},{expiresEpoch:time}])assert.throws(()=>p.assertCurrent({...claim,...patch},time));
 for(const changed of [{...v,authorities:[...v.authorities,v.authorities[0]]},{...v,active:{...v.active,[rows[0].role]:rows[1].sha256}},{...v,endpoints:{...v.endpoints,[rows[0].role]:v.endpoints[rows[1].role]}},{...v,endpoints:{...v.endpoints,[rows[0].role]:'/tmp/unreviewed.sock'}}])assert.throws(()=>parse(changed));
 const revoked=structuredClone(v);revoked.authorities[0].revokedAt=time+10;const r=parse(revoked);assert.throws(()=>r.assertCurrent(claim,time));assert.equal(r.historicalStatus(claim,time+11).revoked,true);assert.throws(()=>r.activeAuthorities(time+11));assert.throws(()=>r.historicalStatus({...claim,issuedEpoch:time+11},time+12));
});
test('wire rejects changed bytes, cross-role, trailing bytes, noncanonical header and malformed response',()=>{
 const x=wire('workshop-technical',fixture('workshop')),b=encodeIssuerRequest(x);
 assert.deepEqual(decodeIssuerRequest(b,x.role).bytes,x.bytes);
 assert.throws(()=>decodeIssuerRequest(b,'workshop-policy'));assert.throws(()=>decodeIssuerRequest(Buffer.concat([b,Buffer.from([1])]),x.role));
 const altered=Buffer.from(b);altered[altered.length-1]^=1;assert.throws(()=>decodeIssuerRequest(altered,x.role));
 assert.throws(()=>encodeIssuerRequest({...x,subjectSha256:h}));
 for(const b of [Buffer.from('{"schema":"erafield-issuer-response/1","status":"denied"}'),Buffer.from('{"schema":"erafield-issuer-response/1","status":"receipt","statement":"YQ==","signature":"YQ==","evidence":"YQ=="}'),Buffer.from('{}{}')])assert.throws(()=>decodeIssuerResponse(b));
});
test('four independent disposable processes issue exact synthetic receipts; retained authority and commit-time freshness checked',async t=>{
 const workers=[];for(const role of admissionRoles)workers.push(await proc(t,role));
 assert.equal(new Set(workers.map(w=>w.pid)).size,4);
 const data=policyData(workers.map(w=>w.authority)),policy=parse(data);
 const root=await mkdtemp(path.join(tmpdir(),'erafield-authority-qa-'));let store=await createAdmissionEvidenceStore({root,authorityPolicy:policy});
 t.after(async()=>{await store?.close().catch(()=>{});await rm(root,{recursive:true,force:true});});
 let offset=0;const adapter=input=>requestIssuerReceipt(workers.find(w=>w.authority.role===input.role).endpoint,input);
 const a=createVerifiedAdmission(options(policy,store,adapter,()=>now()+offset));
 assert.equal(isProductionVerifiedAdmission(a),false);assert.equal(isExternalAdmissionTransport(adapter,policy),false);
 const w=fixture('workshop'),wp=await a.assess(w),wm=workshopBindingMaterial(w.reservation,w.binding,wp,h),wid=hash(JSON.stringify(wm.validation));
 assert.equal(await a.assertCurrentBinding(wid),true);
 const c=fixture('cloud'),cp=await a.assessCloud(c),cm=cloudBindingMaterial(c.reservation,c.technical,cp),cid=hash(JSON.stringify(cm));
 assert.equal(await a.assertCurrentBinding(cid),true);assert.equal(store.stats().records,7);
 assert.ok(workers.every(w=>w.messages.some(m=>m.kind==='received'&&m.role===w.authority.role)));
 const index=await store.read(cid),status=await store.authorityStatus(index.technicalReceiptSha256);assert.equal(status.historicallyAuthorized,true);assert.equal(status.current,true);
 await store.close();store=await createAdmissionEvidenceStore({root,authorityPolicy:policy});assert.deepEqual(await store.read(cid),index);
 offset+=120;const expired=createVerifiedAdmission(options(policy,store,adapter,()=>now()+offset));await assert.rejects(expired.assertCurrentBinding(cid));
 // A separately pinned successor retains the old key as historical and
 // disables it for new work. Do not lose the old evidence on key rotation.
 await store.close();const rotated=structuredClone(data),old=rotated.authorities.find(x=>x.role==='cloud-technical'),replacement=key(old.role).authority;old.revokedAt=now()+1;
 rotated.authorities.push({...replacement,notBefore:now()-1,notAfter:now()+3600,revokedAt:null});rotated.active[old.role]=replacement.sha256;
 const successor=parse(rotated);store=await createAdmissionEvidenceStore({root,authorityPolicy:successor});
 assert.equal((await store.authorityStatus(index.technicalReceiptSha256)).current,false);
 assert.equal((await store.authorityStatus(index.technicalReceiptSha256)).historicallyAuthorized,true);
 const next=createVerifiedAdmission(options(successor,store,adapter));await assert.rejects(next.assertCurrentBinding(cid));
 await store.close();rotated.authorities=rotated.authorities.filter(x=>x.sha256!==old.sha256);
 await assert.rejects(createAdmissionEvidenceStore({root,authorityPolicy:parse(rotated)}));
 store=null;
});
test('independent process runs actual archive validation but partial evidence never becomes a positive receipt',async t=>{
 const worker=await proc(t,'workshop-technical','diagnostic'),zip=fixtureScenarioZip(),actual=await inspectScenarioPackagePublicationDependencies(zip),input=fixture('workshop',zip,actual.publicationInventory.license);
 await assert.rejects(requestIssuerReceipt(worker.endpoint,wire('workshop-technical',input)));
 const r=(await worker.find(m=>m.kind==='diagnostic')).diagnostic;
 assert.equal(r.archiveSha256,hash(zip));assert.equal(r.technicalSha256,hash(JSON.stringify(actual)));assert.equal(r.status,'partial');assert.equal(r.admissionAllowed,false);assert.equal(r.nativeImportVerified,false);assert.equal(r.rightsVerified,false);
 const badWorker=await proc(t,'workshop-technical','diagnostic'),broken=fixture('workshop',Buffer.from('not a zip'));await assert.rejects(requestIssuerReceipt(badWorker.endpoint,wire('workshop-technical',broken)));
 await badWorker.find(m=>m.kind==='diagnostic-denied');
});
test('hung child is cancelled at transport deadline and stays occupied until its evaluation settles',async t=>{
 const w=await proc(t,'cloud-privacy','hung'),x=wire('cloud-privacy',fixture('cloud'));
 await assert.rejects(requestIssuerReceipt(w.endpoint,x,{timeoutMs:100}));await w.find(m=>m.kind==='received');
 await assert.rejects(requestIssuerReceipt(w.endpoint,x,{timeoutMs:100}));
 assert.equal(w.messages.filter(m=>m.kind==='received').length,1);
});
test('production transport cannot be fabricated from a fixture connector or an unavailable reviewed socket',async()=>{
 const p=parse(policyData(admissionRoles.map(r=>key(r).authority)));
 assert.equal(isExternalAdmissionTransport(()=>{},p),false);
 if(process.platform!=='linux'||process.getuid()===0)await assert.rejects(createExternalAdmissionTransport(p));
});

test('wrong-subject receipt from independent process never reaches custody or the second lane',async t=>{
 const w=await proc(t,'cloud-technical','wrong-subject'),rows=admissionRoles.map(role=>role===w.authority.role?w.authority:key(role).authority),p=parse(policyData(rows));
 const root=await mkdtemp(path.join(tmpdir(),'erafield-issuer-wrong-qa-')),store=await createAdmissionEvidenceStore({root,authorityPolicy:p});
 t.after(async()=>{await store.close();await rm(root,{recursive:true,force:true});});
 let calls=0;const a=createVerifiedAdmission(options(p,store,input=>{calls++;assert.equal(input.role,w.authority.role);return requestIssuerReceipt(w.endpoint,input);}));
 await assert.rejects(a.assessCloud(fixture('cloud')),/ADMISSION_EVIDENCE_UNVERIFIED/);assert.equal(calls,1);assert.equal(store.stats().records,0);
});
test('offline evidence inventory verifies exact separately restored bytes and detects complete loss',async t=>{
 const {captureAdmissionEvidenceInventory,verifyAdmissionEvidenceSnapshot}=await import('../admin/verifyAdmissionEvidenceSnapshot.mjs');
 const {mkdir,readdir,copyFile,unlink,writeFile}=await import('node:fs/promises');
 const root=await mkdtemp(path.join(tmpdir(),'erafield-evidence-backup-qa-')),source=path.join(root,'source'),restore=path.join(root,'restore'),empty=path.join(root,'empty');
 for(const d of [source,restore,empty])await mkdir(d,{mode:0o700});
 let store,copy;
 t.after(async()=>{await copy?.close().catch(()=>{});await store?.close().catch(()=>{});await rm(root,{recursive:true,force:true});});
 const keys=Object.fromEntries(admissionRoles.map(role=>[role,key(role)])),data=policyData(Object.values(keys).map(k=>k.authority)),policy=parse(data);
 store=await createAdmissionEvidenceStore({root:source,authorityPolicy:policy});
 const role='cloud-technical',k=keys[role],issued=now(),evidence=Buffer.from('synthetic orphan evidence'),statement=Buffer.from(JSON.stringify({schema:'erafield-independent-admission/1',role,subjectSha256:h,validatorSha256:k.authority.validatorSha256,evidenceSha256:hash(evidence),issuedEpoch:issued,expiresEpoch:issued+60,predicates:{nativeProjectionVerified:true,nativeImportVerified:true}})),signature=sign(null,statement,k.privateKey);
 const id=admissionReceiptDigest({role,keySha256:k.authority.sha256,statement,signature,evidenceSha256:hash(evidence)});
 await store.retain(admissionEvidenceRecord({receiptSha256:id,keySpki:createPublicKey(k.authority.spkiPem).export({type:'spki',format:'der'}),statement,signature,evidence}));
 const inventory=await captureAdmissionEvidenceInventory(store);assert.equal(inventory.records,1);
 await store.close();store=null;
 for(const f of await readdir(source))await copyFile(path.join(source,f),path.join(restore,f));
 copy=await createAdmissionEvidenceStore({root:restore,authorityPolicy:policy});
 const result=await verifyAdmissionEvidenceSnapshot(copy,inventory.bytes,inventory.sha256);
 assert.equal(result.exactInventoryVerified,true);assert.equal(result.sqlConsistencyVerified,false);assert.equal(result.productionRestoreAuthorized,false);
 const modified=Buffer.from(inventory.bytes);modified[0]^=1;await assert.rejects(verifyAdmissionEvidenceSnapshot(copy,modified,inventory.sha256));
 await writeFile(path.join(restore,'unexpected.json'),'{}');await assert.rejects(captureAdmissionEvidenceInventory(copy));await unlink(path.join(restore,'unexpected.json'));
 await copy.close();copy=await createAdmissionEvidenceStore({root:empty,authorityPolicy:policy});
 await assert.rejects(verifyAdmissionEvidenceSnapshot(copy,inventory.bytes,inventory.sha256));
});

test('declarative reviewed profiles reject executable adapter, unpinned policy and credential paths',async()=>{
 const {parseAdmissionProfiles}=await import('../deploy/admissionProfileConfig.mjs');
 const {normalizePublicationPolicyProfile}=await import('../contracts/scenarioPublicationPolicyReadiness.mjs');
 const {readFile}=await import('node:fs/promises');
 const runtimeProfile=JSON.parse(await readFile(new URL('../qa-fixtures/cp33-runtime-profile.json',import.meta.url))),permanentHoldProfile=JSON.parse(await readFile(new URL('../qa-fixtures/cp46-publication-policy-blocked.json',import.meta.url)));
 const root=path.join(tmpdir(),'erafield-profile-fixture'),excluded=path.join(root,'credentials'),file=path.join(root,'assets','map.pmtiles');
 const v={schema:'erafield-admission-profiles/1',runtimeProfile,policyProfile:permanentHoldProfile,expectedPolicyProfileSha256:normalizePublicationPolicyProfile(permanentHoldProfile).policyProfileSha256,permanentHoldProfile,paths:[{sha256:h,path:file}]};
 const parseV=x=>{const b=Buffer.from(JSON.stringify(x));return parseAdmissionProfiles(b,hash(b),{excludedRoots:[excluded]});};
 assert.deepEqual([...parseV(v).paths],[[h,file]]);
 assert.throws(()=>parseAdmissionProfiles(Buffer.from(JSON.stringify(v)),h));
 for(const x of [{...v,readEvidence:'unreviewed'}, {...v,expectedPolicyProfileSha256:h},{...v,permanentHoldProfile:{...permanentHoldProfile,assetHolds:[]}},{...v,paths:[{sha256:h,path:path.join(excluded,'db-writer')}]},{...v,paths:[{sha256:h,path:'relative.pmtiles'}]},{...v,paths:[...v.paths,...v.paths]}])assert.throws(()=>parseV(x));
});
