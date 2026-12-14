import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,readdir,readFile,writeFile,link,access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash,randomUUID,randomBytes,generateKeyPairSync,sign} from 'node:crypto';
import {crc32} from 'node:zlib';
import {createEncryptedStorageSnapshot,verifyEncryptedStorageSnapshot,restoreEncryptedStorageSnapshot} from '../admin/encryptedStorageSnapshot.mjs';
import {createFilesystemObjectStore} from '../contracts/filesystemObjectStore.mjs';
import {createAdmissionEvidenceStore,admissionEvidenceRecord,admissionReceiptDigest} from '../contracts/admissionEvidenceStore.mjs';
import {captureAdmissionEvidenceInventory,verifyAdmissionEvidenceSnapshot} from '../admin/verifyAdmissionEvidenceSnapshot.mjs';
import {fixturePng,fixtureScenarioZip} from './publicContentFixture.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex'),id=randomUUID,lanes=['public','private','evidence'];
const linux=process.platform==='linux';
function zip(entries){
 const l=[],c=[];let offset=0,size=0;
 for(const [name,value] of entries){
  const n=Buffer.from(name),d=Buffer.from(JSON.stringify(value)),a=Buffer.alloc(30),b=Buffer.alloc(46),crc=crc32(d);
  a.writeUInt32LE(0x04034b50);a.writeUInt16LE(20,4);a.writeUInt32LE(crc,14);a.writeUInt32LE(d.length,18);a.writeUInt32LE(d.length,22);a.writeUInt16LE(n.length,26);
  b.writeUInt32LE(0x02014b50);b.writeUInt16LE(20,4);b.writeUInt16LE(20,6);b.writeUInt32LE(crc,16);b.writeUInt32LE(d.length,20);b.writeUInt32LE(d.length,24);b.writeUInt16LE(n.length,28);b.writeUInt32LE(offset,42);
  l.push(a,n,d);c.push(b,n);offset+=a.length+n.length+d.length;size+=b.length+n.length;
 }
 const e=Buffer.alloc(22);e.writeUInt32LE(0x06054b50);e.writeUInt16LE(entries.length,8);e.writeUInt16LE(entries.length,10);e.writeUInt32LE(size,12);e.writeUInt32LE(offset,16);return Buffer.concat([...l,...c,e]);
}
function save(s){
 const m={schema:'erafield-cloud-save/1',version:1,campaignId:id(),baseRevisionId:null,gameVersion:'qa-build',dependency:{kind:'workshop',scenarioId:s.scenarioId,scenarioVersionId:s.versionId}};
 const g={schema:'open-historia-game-bundle/1',exportedAt:'2026-12-13T00:00:00Z',game:{accentColor:'',createdAt:'',features:{},description:'',eyebrow:'',heroSubtitle:'',heroTitle:'',name:'Synthetic private campaign marker',subtitle:'',updatedAt:''},data:{actions:[],advisor:[],chat:[],events:[],game:{},prompts:{},world:{}},scenarioRef:{scenarioId:s.scenarioId,scenarioName:'Synthetic fixture'}};
 const b=zip([['cloud.json',m],['game.json',g]]);
 return {b,r:{ownerId:id(),campaignId:m.campaignId,revisionId:id(),baseRevisionId:null,saveSha256:hash(b),saveBytes:b.length,saveSchemaVersion:1,gameVersion:m.gameVersion,dependencyKind:'workshop',scenarioId:s.scenarioId,scenarioVersionId:s.versionId,expiresAt:Date.now()+60_000}};
}
function signed(){
 const {publicKey,privateKey}=generateKeyPairSync('ed25519'),keySpki=publicKey.export({type:'spki',format:'der'}),evidence=Buffer.from('synthetic evidence only'),role='cloud-privacy';
 const statement=Buffer.from(JSON.stringify({schema:'erafield-independent-admission/1',role,subjectSha256:'a'.repeat(64),validatorSha256:'b'.repeat(64),evidenceSha256:hash(evidence),issuedEpoch:1700000000,expiresEpoch:1700000300,predicates:{credentialExclusionVerified:true}}));
 const signature=sign(null,statement,privateKey),receiptSha256=admissionReceiptDigest({role,keySha256:hash(keySpki),statement,signature,evidenceSha256:hash(evidence)});
 return admissionEvidenceRecord({receiptSha256,keySpki,statement,signature,evidence});
}
async function fixture(t){
 const root=await mkdtemp(path.join(tmpdir(),'erafield-encrypted-recovery-qa-')),roots=Object.fromEntries(lanes.map(l=>[l,path.join(root,l)]));
 t.after(()=>rm(root,{recursive:true,force:true}));for(const p of Object.values(roots))await mkdir(p,{mode:0o700});
 const pub=await createFilesystemObjectStore({root:roots.public,kind:'public',requirePrivateRoot:linux}),priv=await createFilesystemObjectStore({root:roots.private,kind:'private',requirePrivateRoot:linux}),e=await createAdmissionEvidenceStore({root:roots.evidence});
 const z=fixtureScenarioZip('Synthetic Workshop recovery marker'),s={scenarioId:id(),versionId:id(),sha256:hash(z),bytes:z.length},png=fixturePng(),flag={sha256:hash(png),bytes:png.length,widthPx:2,heightPx:1,mediaType:'image/png'},cloud=save(s),record=signed();
 let evidence;
 try{await pub.stageScenario(s,z);await pub.stageFlag(flag,png);await priv.stageRevision(cloud.r,cloud.b);await e.retain(record);evidence=await captureAdmissionEvidenceInventory(e);}
 finally{await pub.close();await priv.close();await e.close();}
 const rows=[],original=new Map();
 for(const l of lanes)for(const name of (await readdir(roots[l])).sort()){
  const b=await readFile(path.join(roots[l],name));rows.push({lane:l,name,bytes:b.length,sha256:hash(b)});original.set(l+'/'+name,b);
 }
 const v={schema:'erafield-storage-snapshot-inventory/1',snapshotId:id(),databaseSnapshotSha256:hash(Buffer.from('synthetic external database checkpoint pin, not a real database dump')),rows},inventoryBytes=Buffer.from(JSON.stringify(v)),key=randomBytes(32),archive=path.join(root,'backup.snapshot');
 const opts={roots,archive,key,inventoryBytes,expectedInventorySha256:hash(inventoryBytes)};
 return {root,roots,original,v,key,archive,opts,s,z,png,flag,cloud,record,evidence,async unchanged(){for(const l of lanes){assert.deepEqual((await readdir(roots[l])).sort(),rows.filter(r=>r.lane===l).map(r=>r.name));for(const row of rows.filter(r=>r.lane===l))assert.deepEqual(await readFile(path.join(roots[l],row.name)),original.get(l+'/'+row.name));}}};
}
const verification=(x,r,patch={})=>({archive:x.archive,key:x.key,expectedInventorySha256:x.opts.expectedInventorySha256,expectedArchiveSha256:r.archiveSha256,...patch});
test('encrypted snapshot restores real immutable Workshop, flag, cloud and signed evidence stores in new quarantine',async t=>{
 const x=await fixture(t),r=await createEncryptedStorageSnapshot(x.opts);
 assert.equal(r.objects,4);assert.equal(r.exactInventoryVerified,true);assert.equal(r.sqlConsistencyVerified,false);assert.equal(r.productionRestoreAuthorized,false);
 const ciphertext=await readFile(x.archive);assert.equal(hash(ciphertext),r.archiveSha256);
 for(const value of [x.cloud.r.ownerId,x.cloud.r.revisionId,x.s.scenarioId,x.record.receiptSha256,'Synthetic private campaign marker','Synthetic Workshop recovery marker'])assert.equal(ciphertext.includes(Buffer.from(value)),false);
 assert.deepEqual(await verifyEncryptedStorageSnapshot(verification(x,r)),r);
 const restoreRoot=path.join(x.root,'restored'),rr=await restoreEncryptedStorageSnapshot({...verification(x,r),restoreRoot});
 assert.deepEqual(rr,{...r,restored:true});await x.unchanged();
 const pub=await createFilesystemObjectStore({root:path.join(restoreRoot,'public'),kind:'public',requirePrivateRoot:linux}),priv=await createFilesystemObjectStore({root:path.join(restoreRoot,'private'),kind:'private',requirePrivateRoot:linux}),e=await createAdmissionEvidenceStore({root:path.join(restoreRoot,'evidence')});
 try{assert.deepEqual((await pub.readScenario(x.s)).bytes,x.z);assert.deepEqual((await pub.readFlag(x.flag)).bytes,x.png);assert.deepEqual((await priv.readRevision(x.cloud.r)).bytes,x.cloud.b);assert.deepEqual(await e.read(x.record.receiptSha256),x.record);const v=await verifyAdmissionEvidenceSnapshot(e,x.evidence.bytes,x.evidence.sha256);assert.equal(v.exactInventoryVerified,true);assert.equal(v.sqlConsistencyVerified,false);}
 finally{await pub.close();await priv.close();await e.close();}
 await assert.rejects(restoreEncryptedStorageSnapshot({...verification(x,r),restoreRoot}));
 await assert.rejects(createEncryptedStorageSnapshot(x.opts));await x.unchanged();
});
test('wrong key, wrong pins, truncation, appended bytes and tampering reject before restore creation',async t=>{
 const x=await fixture(t),r=await createEncryptedStorageSnapshot(x.opts),original=await readFile(x.archive),restoreRoot=path.join(x.root,'must-not-exist');
 for(const patch of [{key:randomBytes(32)},{expectedInventorySha256:'0'.repeat(64)},{expectedArchiveSha256:'0'.repeat(64)}]){
  await assert.rejects(restoreEncryptedStorageSnapshot({...verification(x,r,patch),restoreRoot}));await assert.rejects(access(restoreRoot),{code:'ENOENT'});
 }
 const changed=Buffer.from(original);changed[changed.length-1]^=1;
 for(const [n,b] of [changed,original.subarray(0,-1),Buffer.concat([original,Buffer.from('extra')])].entries()){
  const archive=path.join(x.root,'tampered-'+n+'.snapshot');await writeFile(archive,b,{mode:0o600});
  await assert.rejects(restoreEncryptedStorageSnapshot({...verification(x,r,{archive,expectedArchiveSha256:hash(b)}),restoreRoot}));await assert.rejects(access(restoreRoot),{code:'ENOENT'});
 }
 await x.unchanged();
});
test('missing, extra, alias, forged expected hash and invalid manifest fail closed without published snapshot',async t=>{
 const x=await fixture(t),manifest=(v)=>{const inventoryBytes=Buffer.from(JSON.stringify(v));return {...x.opts,inventoryBytes,expectedInventorySha256:hash(inventoryBytes)};};
 for(const rows of [[...x.v.rows].reverse(),[...x.v.rows,x.v.rows.at(-1)],x.v.rows.map((r,i)=>i===0?{...r,name:'../escape'}:r),x.v.rows.map((r,i)=>i===0?{...r,sha256:'c'.repeat(64)}:r),x.v.rows.slice(1)]){
  await assert.rejects(createEncryptedStorageSnapshot(manifest({...x.v,rows})));await assert.rejects(access(x.archive),{code:'ENOENT'});
 }
 const extra=path.join(x.roots.private,'unknown.bin');await writeFile(extra,'unexpected',{mode:0o600});
 await assert.rejects(createEncryptedStorageSnapshot(x.opts));await rm(extra);
 const row=x.v.rows[0],source=path.join(x.roots[row.lane],row.name),alias=path.join(x.root,'alias');
 await link(source,alias);await assert.rejects(createEncryptedStorageSnapshot(x.opts));await rm(alias);
 await assert.rejects(createEncryptedStorageSnapshot({...x.opts,archive:path.join(x.roots.private,'backup.snapshot')}));
 await x.unchanged();await assert.rejects(access(x.archive),{code:'ENOENT'});
});
test('empty roots roundtrip, repeated captures are independently salted',async t=>{
 const x=await fixture(t);for(const r of x.v.rows)await rm(path.join(x.roots[r.lane],r.name));
 const inventoryBytes=Buffer.from(JSON.stringify({...x.v,rows:[]})),opts={...x.opts,inventoryBytes,expectedInventorySha256:hash(inventoryBytes)},a=await createEncryptedStorageSnapshot(opts),b=await createEncryptedStorageSnapshot({...opts,archive:path.join(x.root,'second.snapshot')});
 assert.equal(a.objects,0);assert.notEqual(a.archiveSha256,b.archiveSha256);
 const restored=path.join(x.root,'empty-restored');assert.equal((await restoreEncryptedStorageSnapshot({...verification({...x,opts},a),restoreRoot:restored})).restored,true);
 for(const l of lanes)assert.deepEqual(await readdir(path.join(restored,l)),[]);
});

test('read-only discovery produces exact review candidate, never certifies SQL or silently ignores invalid files',async t=>{
 const x=await fixture(t),{inspectStorageSnapshotRoots}=await import('../admin/encryptedStorageSnapshot.mjs');
 const o={roots:x.roots,snapshotId:x.v.snapshotId,databaseSnapshotSha256:x.v.databaseSnapshotSha256};
 const candidate=await inspectStorageSnapshotRoots(o);assert.deepEqual(candidate.inventoryBytes,x.opts.inventoryBytes);assert.equal(candidate.inventorySha256,x.opts.expectedInventorySha256);assert.equal(candidate.objects,4);assert.equal(candidate.requiresIndependentReview,true);assert.equal(candidate.sqlConsistencyVerified,false);
 const r=await createEncryptedStorageSnapshot({...x.opts,inventoryBytes:candidate.inventoryBytes,expectedInventorySha256:candidate.inventorySha256});assert.equal(r.objects,4);
 const extra=path.join(x.roots.public,'unknown.bin');await writeFile(extra,'unexpected',{mode:0o600});await assert.rejects(inspectStorageSnapshotRoots(o));await rm(extra);
 const name='flag-'+x.flag.sha256+'.png',file=path.join(x.roots.public,name),original=await readFile(file);await writeFile(file,Buffer.alloc(original.length));await assert.rejects(inspectStorageSnapshotRoots(o));await writeFile(file,original);
 await x.unchanged();
});

import {PGlite} from '@electric-sql/pglite';
import {parseAdmissionAuthorityPolicy} from '../api/admissionAuthorityPolicy.mjs';
import {createVerifiedAdmission} from '../api/verifiedAdmission.mjs';
import {workshopBindingMaterial,cloudBindingMaterial} from '../api/admissionBinding.mjs';
import {workshopKeys,cloudKeys} from '../api/contentWriterContracts.mjs';
import {verifyDatabaseStorageRecovery} from '../admin/verifyDatabaseStorageRecovery.mjs';
import {inspectStorageSnapshotRoots} from '../admin/encryptedStorageSnapshot.mjs';
const jsonHash=v=>hash(JSON.stringify(v)),pick=(v,ks)=>Object.fromEntries(ks.map(k=>[k,v[k]]));
test('actual migrated database dump and encrypted object snapshot restore together; SQL references and historical evidence reconcile',async t=>{
 const root=await mkdtemp(path.join(tmpdir(),'erafield-db-recovery-qa-')),roots=Object.fromEntries(lanes.map(l=>[l,path.join(root,l)]));
 t.after(()=>rm(root,{recursive:true,force:true}));for(const p of Object.values(roots))await mkdir(p,{mode:0o700});
 let db=new PGlite(),restoredDb=null,pub=null,priv=null,e=null;
 t.after(async()=>{await e?.close().catch(()=>{});await pub?.close().catch(()=>{});await priv?.close().catch(()=>{});await restoredDb?.close().catch(()=>{});await db?.close().catch(()=>{});});
 await db.exec('CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;');
 const dir=new URL('../database/',import.meta.url);
 for(const f of (await readdir(dir)).filter(n=>/^\d{3}_.*\.sql$/.test(n)).sort())await db.exec(await readFile(new URL(f,dir),'utf8'));
 const one=async(s,p=[])=>(await db.query(s,p)).rows[0];
 const ownerId=(await one("INSERT INTO erafield_private.accounts(username) VALUES('Recovery_Fixture') RETURNING account_id")).account_id;
 const scenarioId=(await one('INSERT INTO erafield_private.scenarios(owner_id) VALUES($1) RETURNING scenario_id',[ownerId])).scenario_id,z=fixtureScenarioZip();
 const versionId=(await one("INSERT INTO erafield_private.scenario_versions(scenario_id,ordinal,title,package_sha256,package_bytes) VALUES($1,1,'Recovery fixture',$2,$3) RETURNING version_id",[scenarioId,hash(z),z.length])).version_id;
 await db.query("SELECT erafield_private.stage_workshop_classification($1,$2,$3,ARRAY['historical'],ARRAY['fixture'])",[ownerId,scenarioId,versionId]);
 const requestId=id(),reservationId=(await one('SELECT erafield_private.reserve_publication($1,$2,$3,$4,NULL) AS id',[ownerId,requestId,scenarioId,versionId])).id;
 const predicates={'workshop-technical':['fullTechnicalValidationVerified','nativeImportVerified'],'workshop-policy':['creatorAttestationVerified','rightsVerified'],'cloud-technical':['nativeProjectionVerified','nativeImportVerified'],'cloud-privacy':['credentialExclusionVerified']},keys={},authorities={},roles=Object.keys(predicates);
 for(const role of roles){const {publicKey,privateKey}=generateKeyPairSync('ed25519');keys[role]=privateKey;authorities[role]={spkiPem:publicKey.export({type:'spki',format:'pem'}),sha256:hash(publicKey.export({type:'spki',format:'der'})),validatorSha256:hash(role)};}
 const now=Math.floor(Date.now()/1000),policyBytes=Buffer.from(JSON.stringify({schema:'erafield-admission-authority-policy/1',authorities:roles.map(role=>({role,...authorities[role],notBefore:now-60,notAfter:now+3600,revokedAt:null})),active:Object.fromEntries(roles.map(role=>[role,authorities[role].sha256])),endpoints:Object.fromEntries(roles.map(role=>[role,'/run/erafield-issuers/'+role+'.sock']))})),authorityPolicy=parseAdmissionAuthorityPolicy(policyBytes,hash(policyBytes));
 e=await createAdmissionEvidenceStore({root:roots.evidence,authorityPolicy});
 pub=await createFilesystemObjectStore({root:roots.public,kind:'public'});priv=await createFilesystemObjectStore({root:roots.private,kind:'private'});
 const h='a'.repeat(64),admission=createVerifiedAdmission({authorityPolicy,authorities,evidenceStore:e,runtimeProfile:{},paths:new Map(),policyProfile:{},expectedPolicyProfileSha256:h,permanentHoldProfile:{},readEvidence:async({role,subjectSha256})=>{const evidence=Buffer.from('synthetic '+role),statement=Buffer.from(JSON.stringify({schema:'erafield-independent-admission/1',role,subjectSha256,validatorSha256:authorities[role].validatorSha256,evidenceSha256:hash(evidence),issuedEpoch:now,expiresEpoch:now+300,predicates:Object.fromEntries(predicates[role].map(k=>[k,true]))}));return {statement,signature:sign(null,statement,keys[role]),evidence};}});
 const w={requestId,scenarioId,expectedVersionId:null,title:'Recovery fixture',sha256:hash(z),bytes:z.length,categories:['historical'],tags:['fixture'],profileId:id(),localScenarioId:'fixture',nativeSourceId:id(),reviewId:id(),localProjectionSha256:h,licenseDeclarationSha256:h,licenseNoticeSha256:h,submissionEvidenceSha256:h,ownerId,reservationId,versionId,kind:'new',finalized:false,live:true,cancelled:false,visibility:'draft',currentVersionId:null};
 const wb={ownerId,reservationId,scenarioId,versionId,nativeSourceId:w.nativeSourceId,packageSha256:w.sha256,packageBytes:w.bytes,readinessSha256:h,planSha256:h};
 const wp=await admission.assess({reservation:w,binding:wb,bytes:z}),wm=workshopBindingMaterial(w,wb,wp,h),wr=(await pub.stageScenario(w,z)).receipt,ws=jsonHash({schema:'erafield-workshop-storage-binding/1',binding:pick(w,[...workshopKeys,'ownerId','reservationId','versionId','kind']),receipt:wr});
 await db.query('INSERT INTO erafield_private.scenario_admissions(scenario_id,version_id,validation_receipt_sha256,policy_receipt_sha256,storage_receipt_sha256) VALUES($1,$2,$3,$4,$5)',[scenarioId,versionId,jsonHash(wm.validation),jsonHash(wm.policy),ws]);
 await db.query('SELECT erafield_private.finalize_publication($1,$2)',[ownerId,reservationId]);
 const f=save({scenarioId,versionId}),c={...f.r,ownerId,requestId:id(),live:true,available:true,outcome:null};
 c.revisionId=(await one('SELECT erafield_private.reserve_cloud_revision($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) AS id',[ownerId,c.campaignId,c.requestId,c.baseRevisionId,c.saveSha256,c.saveBytes,c.saveSchemaVersion,c.gameVersion,c.dependencyKind,c.scenarioId,c.scenarioVersionId])).id;
 c.expiresAt=Number((await one('SELECT floor(extract(epoch FROM expires_at)*1000)::text AS n FROM erafield_private.cloud_revisions WHERE revision_id=$1',[c.revisionId])).n);
 const technical={schema:'synthetic-fixture-only'},cb={ownerId,campaignId:c.campaignId,revisionId:c.revisionId,requestId:c.requestId,saveSha256:c.saveSha256,saveBytes:c.saveBytes,technicalSha256:jsonHash(technical)};
 const cp=await admission.assessCloud({reservation:c,binding:cb,bytes:f.b,technical}),cm=cloudBindingMaterial(c,technical,cp),cr=(await priv.stageRevision(c,f.b)).receipt,cs=jsonHash({schema:'erafield-cloud-storage-binding/1',binding:pick(c,[...cloudKeys,'ownerId','revisionId','expiresAt']),receipt:cr});
 await db.query('SELECT erafield_private.finalize_cloud_revision($1,$2,$3,$4,$5,$6)',[ownerId,c.revisionId,c.saveSha256,c.saveBytes,jsonHash(cm),cs]);
 await pub.close();pub=null;await priv.close();priv=null;await e.close();e=null;
 const dump=await db.dumpDataDir(),databaseSnapshotSha256=hash(Buffer.from(await dump.arrayBuffer())),snapshotId=id(),key=randomBytes(32),archive=path.join(root,'backup.snapshot');
 const inv=await inspectStorageSnapshotRoots({roots,snapshotId,databaseSnapshotSha256});
 const receipt=await createEncryptedStorageSnapshot({roots,archive,key,inventoryBytes:inv.inventoryBytes,expectedInventorySha256:inv.inventorySha256});
 const restoreRoot=path.join(root,'restored');await restoreEncryptedStorageSnapshot({archive,key,expectedInventorySha256:inv.inventorySha256,expectedArchiveSha256:receipt.archiveSha256,restoreRoot});
 const restoredRoots=Object.fromEntries(lanes.map(l=>[l,path.join(restoreRoot,l)]));restoredDb=new PGlite({loadDataDir:dump});await restoredDb.waitReady;
 e=await createAdmissionEvidenceStore({root:restoredRoots.evidence,authorityPolicy});
 const opts={db:restoredDb,roots:restoredRoots,inventoryBytes:inv.inventoryBytes,expectedInventorySha256:inv.inventorySha256,expectedDatabaseSnapshotSha256:databaseSnapshotSha256,evidenceStore:e,authorityPolicy};
 const v=await verifyDatabaseStorageRecovery(opts);assert.equal(v.workshop,1);assert.equal(v.cloud,1);assert.equal(v.referencedEvidence,7);assert.equal(v.objectReferencesVerified,true);assert.equal(v.fullDatabaseSnapshotIdentityVerified,false);assert.equal(v.productionRestoreAuthorized,false);
 const clone=await restoredDb.query('SELECT head_revision_id FROM erafield_private.cloud_campaigns WHERE owner_id=$1',[ownerId]);assert.equal(clone.rows[0].head_revision_id,c.revisionId);
 await assert.rejects(verifyDatabaseStorageRecovery({...opts,expectedDatabaseSnapshotSha256:'0'.repeat(64)}));
 const saveFile=path.join(restoredRoots.private,cr.objectName),original=await readFile(saveFile);await rm(saveFile);
 const missing=await inspectStorageSnapshotRoots({roots:restoredRoots,snapshotId,databaseSnapshotSha256});
 await assert.rejects(verifyDatabaseStorageRecovery({...opts,inventoryBytes:missing.inventoryBytes,expectedInventorySha256:missing.inventorySha256}));
 await writeFile(saveFile,original,{mode:0o600});
 const unknown=path.join(restoredRoots.private,'save-'+id()+'-'+id()+'-'+id()+'.zip');await writeFile(unknown,original,{mode:0o600});
 const extra=await inspectStorageSnapshotRoots({roots:restoredRoots,snapshotId,databaseSnapshotSha256});await assert.rejects(verifyDatabaseStorageRecovery({...opts,inventoryBytes:extra.inventoryBytes,expectedInventorySha256:extra.inventorySha256}));await rm(unknown);
 assert.deepEqual(await verifyDatabaseStorageRecovery(opts),v);
});
