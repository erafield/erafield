// Ordinary production service; activated only on the owner-approved host.
// No implicit deployment, credentials lookup, fixture identity or test runner.
import {open,lstat,realpath} from 'node:fs/promises';
import {X509Certificate} from 'node:crypto';
import path from 'node:path';
import pg from 'pg';
import {createClient} from '@supabase/supabase-js';
import {strictJson} from '../validation/scenarioManifest.mjs';
import {parseProductionDeployment} from './productionDeploymentConfig.mjs';
import {inspectProductionCredentialDirectory,verifyProductionCredentialFile} from './productionCredentialCustody.mjs';
import {createProductionCommunityRuntime,createProductionContactPool,origin} from '../api/productionCommunityRuntime.mjs';
import {createContactPreferencesHandler,createContactResendMailer} from '../contact/preferences.mjs';
import {createAlphaNodeReadServer} from '../api/alphaNodeReadIngress.mjs';
import {createVerifiedAdmission,isProductionVerifiedAdmission} from '../api/verifiedAdmission.mjs';
import {parseWorkshopDistributionPolicy} from '../api/workshopDistributionAdmission.mjs';
import {openActivatedWorkshopEvidenceBroker} from './externalWorkshopEvidenceTransport.mjs';
import {createExternalWorkshopDistributionTransport} from './externalWorkshopDistributionTransport.mjs';
import {parseAdmissionAuthorityPolicy} from '../api/admissionAuthorityPolicy.mjs';
import {createExternalAdmissionTransport} from './externalAdmissionTransport.mjs';
import {parseAdmissionProfiles} from './admissionProfileConfig.mjs';
import {createAdmissionEvidenceStore} from '../contracts/admissionEvidenceStore.mjs';

const fail=()=>Error('PRODUCTION_START_FAILED');
const check=v=>{if(!v)throw fail();};
async function material(file,max,{custody=null,immutable=false}={}){
 check(path.isAbsolute(file)&&path.normalize(file)===file);
 const before=await lstat(file);check(before.isFile()&&!before.isSymbolicLink()&&before.size>0&&before.size<=max&&await realpath(file)===file);
 if(custody)await verifyProductionCredentialFile(file,before,custody);
 if(immutable){check(before.uid===0&&(before.mode&0o022)===0&&before.nlink===1);for(let parent=path.dirname(file);;parent=path.dirname(parent)){const s=await lstat(parent);check(s.isDirectory()&&!s.isSymbolicLink()&&s.uid===0&&(s.mode&0o022)===0&&await realpath(parent)===parent);if(path.dirname(parent)===parent)break;}}
 const h=await open(file,'r');
 try{
  const stat=await h.stat();check(stat.dev===before.dev&&stat.ino===before.ino&&stat.size===before.size&&stat.mode===before.mode&&stat.uid===before.uid&&stat.gid===before.gid&&stat.ctimeMs===before.ctimeMs);
  const bytes=Buffer.alloc(stat.size+1);let at=0;
  while(at<bytes.length){const {bytesRead}=await h.read(bytes,at,bytes.length-at,at);if(!bytesRead)break;at+=bytesRead;}
  const after=await h.stat();check(at===stat.size&&after.size===stat.size&&after.mtimeMs===stat.mtimeMs&&after.ctimeMs===stat.ctimeMs);
  return bytes.subarray(0,at);
 }finally{await h.close();}
}
let runtime,server,evidenceStore,evidenceBroker,contactPool,telemetryTimer,closing=false,stopPromise;
const pending=new Set(),sockets=new Set();
function track(fn){
 if(fn===null)return null;
 return r=>{
  if(closing)return Response.json({error:{code:'COMMUNITY_UNAVAILABLE'}},{status:503,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
  const p=Promise.resolve().then(()=>fn(r));pending.add(p);return p.finally(()=>pending.delete(p));
 };
}
async function stop(){
 if(stopPromise)return stopPromise;
 closing=true;clearInterval(telemetryTimer);stopPromise=(async()=>{
  if(server?.listening){
   await new Promise(resolve=>{server.close(()=>resolve());for(const s of sockets)s.destroy();server.closeAllConnections();});
  }
  await Promise.allSettled([...pending]);try{await contactPool?.end();}finally{try{await evidenceBroker?.close();}finally{try{await runtime?.close();}finally{await evidenceStore?.close();}}}
 })();return stopPromise;
}
try{
 check(process.platform==='linux'&&process.getuid()!==0&&process.argv.length===3&&process.env.NODE_TLS_REJECT_UNAUTHORIZED!=='0');
 const cfg=parseProductionDeployment(strictJson(await material(process.argv[2],16384,{immutable:true}),16384,'CONFIG_LIMIT'));
 const dir=process.env.CREDENTIALS_DIRECTORY,custody=await inspectProductionCredentialDirectory(dir);
 const credential=async name=>material(path.join(dir,name),65536,{custody});
 const passwords=Object.fromEntries(await Promise.all(cfg.roles.map(async role=>[role,(await credential('db-'+role)).toString('utf8').trimEnd()])));
 const [key,cert,ca]=await Promise.all([credential('tls-key'),credential('tls-cert'),material(path.resolve(new URL('../qa-fixtures/alpha-postgres-ca.pem',import.meta.url).pathname),32768)]);
 const x509=new X509Certificate(cert);check(x509.checkHost('api.erafield.net',{wildcards:false})==='api.erafield.net'&&Date.parse(x509.validFrom)<=Date.now()&&Date.parse(x509.validTo)>Date.now());
 let admission=null,workshopDistribution=null;
 if(cfg.admission){
  // No dynamic executable module: separately pinned declarative profiles
  // and public authority history. No signing key or injected adapter.
  const profile=parseAdmissionProfiles(await material(cfg.admission.profileFile,4_000_000,{immutable:true}),cfg.admission.profileSha256,{excludedRoots:[cfg.storage.publicRoot,cfg.storage.privateRoot,cfg.admission.evidenceRoot,dir,cfg.admission.profileFile,cfg.admission.issuerPolicyFile,process.argv[2],...(cfg.distribution?[cfg.distribution.policyFile]:[])]});
  const authorityPolicy=parseAdmissionAuthorityPolicy(await material(cfg.admission.issuerPolicyFile,131072,{immutable:true}),cfg.admission.issuerPolicySha256);
  const readEvidence=await createExternalAdmissionTransport(authorityPolicy,{workshopOnly:Boolean(cfg.distribution)});
  evidenceStore=await createAdmissionEvidenceStore({root:cfg.admission.evidenceRoot,maxBytes:cfg.admission.evidenceMaxBytes,maxRecords:cfg.admission.evidenceMaxRecords,requirePrivateRoot:true,authorityPolicy});
  admission=createVerifiedAdmission({...profile,authorities:authorityPolicy.activeAuthorities(Math.floor(Date.now()/1000)),readEvidence,evidenceStore,authorityPolicy});
  check(isProductionVerifiedAdmission(admission,evidenceStore));
  check(Boolean(cfg.distribution)===(profile.policyProfile.schema==='erafield-publication-policy-profile/2'));
  if(cfg.distribution){const policy=parseWorkshopDistributionPolicy(await material(cfg.distribution.policyFile,16384,{immutable:true}),cfg.distribution.policySha256);const requestReceipt=await createExternalWorkshopDistributionTransport(policy);workshopDistribution=admission.createDistributionProofProvider({policy,requestReceipt});}
 }
 runtime=await createProductionCommunityRuntime({config:{mode:cfg.mode,...(cfg.portableSaves?{portableSaves:true}:{}),...(cfg.ordinaryWorkshop?{ordinaryWorkshop:true}:{}),passwords,ca:ca.toString('utf8'),publishableKey:cfg.publishableKey,authProviders:cfg.authProviders,...(cfg.socialOnboarding?{socialOnboarding:true}:{}),...(cfg.accountManagement?{accountManagement:true}:{}),...(cfg.staffModeration?{staffModeration:true}:{}),...(cfg.savedScenarios?{savedScenarios:true}:{}),...(cfg.sessionControl?{sessionControl:true}:{}),...(cfg.sessionRecovery?{sessionRecovery:true}:{}),...(cfg.accountPrivacy?{accountPrivacy:true}:{}),storage:cfg.storage},Pool:pg.Pool,createClient,admission,workshopDistribution});
 if(cfg.distribution){check(typeof runtime.workshopEvidence==='function');evidenceBroker=await openActivatedWorkshopEvidenceBroker(runtime.workshopEvidence);}
 let contactPreferences=null;
 if(cfg.contactPreferences){
  const [dbPassword,mailKey]=await Promise.all([credential('db-contact-preferences'),credential('contact-resend-key')]);
  const password=dbPassword.toString('utf8').trimEnd();
  check(!Object.values(passwords).includes(password));
  contactPool=createProductionContactPool(pg.Pool,{password,ca:ca.toString('utf8')});
  contactPool.on('error',()=>console.error('ERAFIELD_CONTACT_DATABASE_UNAVAILABLE'));
  const {rows}=await contactPool.query(`SELECT
    has_function_privilege(current_user, 'erafield_contact.request_change(text,text,boolean,boolean,text)', 'EXECUTE')
    AND has_function_privilege(current_user, 'erafield_contact.confirm_change(text)', 'EXECUTE')
    AND NOT has_any_column_privilege(current_user, 'erafield_contact.preferences', 'SELECT')
    AND NOT has_table_privilege(current_user, 'erafield_contact.pending', 'SELECT,INSERT,UPDATE,DELETE') AS scoped`);
  check(rows[0]?.scoped===true);
  const sendConfirmation=createContactResendMailer({sender:'contact@erafield.net',apiKey:mailKey.toString('utf8').trimEnd()});
  contactPreferences=track(createContactPreferencesHandler({origin,database:contactPool,sendConfirmation}));
 }
 server=createAlphaNodeReadServer({origin,tls:{key,cert},production:true,ordinaryWorkshop:cfg.ordinaryWorkshop===true,accountManagement:runtime.accountManagement,sessionControl:runtime.sessionControl,accountPrivacy:runtime.accountPrivacy,staffModeration:runtime.staffModeration,handle:track(runtime.handle),completedTransfer:track(runtime.completedTransfer),contentRead:runtime.contentRead,contentWriter:track(runtime.contentWriter),contactPreferences});

 server.on('connection',socket=>{sockets.add(socket);socket.once('close',()=>sockets.delete(socket));if(closing)socket.destroy();});
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen({host:'0.0.0.0',port:443,exclusive:true},resolve);});
 server.on('error',()=>{process.exitCode=1;void stop().catch(()=>{process.exitCode=1;});});
 for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>{void stop().catch(()=>{process.exitCode=1;});});
 console.log('ERAFIELD_PRODUCTION_LISTENING');
}catch{console.error('ERAFIELD_PRODUCTION_START_FAILED');process.exitCode=1;await stop().catch(()=>{});}
