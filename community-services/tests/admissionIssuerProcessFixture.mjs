// QA ONLY. Keys generated in disposable child process; synthetic predicates
// exercise signature/transport custody, never production authority.
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import {createIssuerWireServer} from '../api/admissionIssuerWire.mjs';
import {inspectAdmissionArchive} from '../admin/admissionArchiveDiagnostic.mjs';
const hash=v=>createHash('sha256').update(v).digest('hex');
const predicates={'workshop-technical':['fullTechnicalValidationVerified','nativeImportVerified'],'workshop-policy':['creatorAttestationVerified','rightsVerified'],'cloud-technical':['nativeProjectionVerified','nativeImportVerified'],'cloud-privacy':['credentialExclusionVerified']};
const [role,endpoint,mode]=process.argv.slice(2);
if(!process.send||!Object.hasOwn(predicates,role)||!['synthetic','diagnostic','hung','wrong-subject'].includes(mode))process.exit(2);
const {privateKey,publicKey}=generateKeyPairSync('ed25519'),validatorSha256=hash('disposable-fixture:'+role);
const server=createIssuerWireServer({role,timeoutMs:1000,issueReceipt:async input=>{
 process.send({kind:'received',pid:process.pid,role,subjectSha256:input.subjectSha256});
 if(mode==='hung'){await new Promise(r=>setTimeout(r,1600));return null;}
 if(mode==='diagnostic'){
  try{const diagnostic=await inspectAdmissionArchive(input);process.send({kind:'diagnostic',diagnostic});}catch{process.send({kind:'diagnostic-denied'});}
  return null;
 }
 const now=Math.floor(Date.now()/1000),evidence=Buffer.from('SYNTHETIC QA ONLY '+role);
 const statement=Buffer.from(JSON.stringify({schema:'erafield-independent-admission/1',role,subjectSha256:mode==='wrong-subject'?'f'.repeat(64):input.subjectSha256,validatorSha256,evidenceSha256:hash(evidence),issuedEpoch:now,expiresEpoch:now+60,predicates:Object.fromEntries(predicates[role].map(k=>[k,true]))}));
 return {statement,signature:sign(null,statement,privateKey),evidence};
}});
server.on('error',()=>process.exit(3));
server.listen(endpoint,()=>process.send({kind:'ready',pid:process.pid,authority:{role,spkiPem:publicKey.export({type:'spki',format:'pem'}),sha256:hash(publicKey.export({type:'spki',format:'der'})),validatorSha256}}));
process.on('disconnect',()=>server.close(()=>process.exit(0)));
