// Ordinary production service; activated only on the owner-approved host.
// No implicit deployment, credentials lookup, fixture identity or test runner.
import {open,lstat,realpath} from 'node:fs/promises';
import {createHash,X509Certificate} from 'node:crypto';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import pg from 'pg';
import {createClient} from '@supabase/supabase-js';
import {strictJson} from '../validation/scenarioManifest.mjs';
import {parseProductionDeployment} from './productionDeploymentConfig.mjs';
import {inspectProductionCredentialDirectory,verifyProductionCredentialFile} from './productionCredentialCustody.mjs';
import {createProductionCommunityRuntime,origin} from '../api/productionCommunityRuntime.mjs';
import {createAlphaNodeReadServer} from '../api/alphaNodeReadIngress.mjs';
import {isDurableVerifiedAdmission} from '../api/verifiedAdmission.mjs';
import {createAdmissionEvidenceStore} from '../contracts/admissionEvidenceStore.mjs';
const fail=()=>Error('PRODUCTION_START_FAILED');
const check=v=>{if(!v)throw fail();};
async function material(file,max,{custody=null,immutable=false}={}){
 check(path.isAbsolute(file)&&path.normalize(file)===file);
 const before=await lstat(file);check(before.isFile()&&!before.isSymbolicLink()&&before.size>0&&before.size<=max&&await realpath(file)===file);
 if(custody)await verifyProductionCredentialFile(file,before,custody);
 if(immutable)check(before.uid===0&&(before.mode&0o022)===0);
 const h=await open(file,'r');
 try{
  const stat=await h.stat();check(stat.dev===before.dev&&stat.ino===before.ino&&stat.size===before.size&&stat.mode===before.mode&&stat.uid===before.uid&&stat.gid===before.gid&&stat.ctimeMs===before.ctimeMs);
  const bytes=Buffer.alloc(stat.size+1);let at=0;
  while(at<bytes.length){const {bytesRead}=await h.read(bytes,at,bytes.length-at,at);if(!bytesRead)break;at+=bytesRead;}
  const after=await h.stat();check(at===stat.size&&after.size===stat.size&&after.mtimeMs===stat.mtimeMs&&after.ctimeMs===stat.ctimeMs);
  return bytes.subarray(0,at);
 }finally{await h.close();}
}
let runtime,server,evidenceStore,closing=false,stopPromise;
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
 closing=true;stopPromise=(async()=>{
  if(server?.listening){
   await new Promise(resolve=>{server.close(()=>resolve());for(const s of sockets)s.destroy();server.closeAllConnections();});
  }
  await Promise.allSettled([...pending]);try{await runtime?.close();}finally{await evidenceStore?.close();}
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
 let admission=null;
 if(cfg.admission){
  // Prevent a non-root service account from replacing the reviewed module
  // through a writable ancestor after the byte pin check.
  for(let parent=path.dirname(cfg.admission.module);;parent=path.dirname(parent)){
   const s=await lstat(parent);check(s.isDirectory()&&!s.isSymbolicLink()&&s.uid===0&&(s.mode&0o022)===0);
   if(path.dirname(parent)===parent)break;
  }
  const b=await material(cfg.admission.module,1_000_000,{immutable:true});
  check(createHash('sha256').update(b).digest('hex')===cfg.admission.sha256);
  // Only an independently reviewed, root-owned immutable policy module and
  // its reviewed dependency closure can be supplied. No fallback or fixture.
  const mod=await import(pathToFileURL(cfg.admission.module).href);
  check(typeof mod.createProductionAdmission==='function');
  evidenceStore=await createAdmissionEvidenceStore({root:cfg.admission.evidenceRoot,maxBytes:cfg.admission.evidenceMaxBytes,maxRecords:cfg.admission.evidenceMaxRecords,requirePrivateRoot:true});
  admission=await mod.createProductionAdmission(Object.freeze({evidenceStore}));
  check(isDurableVerifiedAdmission(admission,evidenceStore));
 }
 runtime=await createProductionCommunityRuntime({config:{mode:cfg.mode,passwords,ca:ca.toString('utf8'),publishableKey:cfg.publishableKey,authProviders:cfg.authProviders,...(cfg.accountManagement?{accountManagement:true}:{}),...(cfg.staffModeration?{staffModeration:true}:{}),...(cfg.savedScenarios?{savedScenarios:true}:{}),storage:cfg.storage},Pool:pg.Pool,createClient,admission});
 server=createAlphaNodeReadServer({origin,tls:{key,cert},production:true,accountManagement:runtime.accountManagement,staffModeration:runtime.staffModeration,handle:track(runtime.handle),contentRead:runtime.contentRead,contentWriter:track(runtime.contentWriter)});
 server.on('connection',socket=>{sockets.add(socket);socket.once('close',()=>sockets.delete(socket));if(closing)socket.destroy();});
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen({host:'0.0.0.0',port:443,exclusive:true},resolve);});
 server.on('error',()=>{process.exitCode=1;void stop().catch(()=>{process.exitCode=1;});});
 for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>{void stop().catch(()=>{process.exitCode=1;});});
 console.log('ERAFIELD_PRODUCTION_LISTENING');
}catch{console.error('ERAFIELD_PRODUCTION_START_FAILED');process.exitCode=1;await stop().catch(()=>{});}
